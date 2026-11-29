// Live cases 6; required groups ["1.", "2.", "3.", "4.", "5.", "6."]
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { createServer, type Socket } from "node:net";
import { Database } from "bun:sqlite";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import * as v from "valibot";
import {
  acceptFirstInput,
  DatabaseHeaderSchema,
  MigrationIdSchema,
  openStore,
  openWriter,
  UpgradeCoordinator,
} from "@kraka/environment";
import {
  CommandIdSchema as ProtocolCommandIdSchema,
  CommandReceiptSchema,
  HostInstanceIdSchema,
  type CommandReceipt,
} from "@kraka/protocol";
import { connectDevice, commandId } from "./fixtures/paired-project";
import { seed } from "./fixtures/service-client";
import { sampleRequest, terminate, within } from "./fixtures/replay-process";
import { Journal } from "./fixtures/route-network";
import { manifest, down, windowsFixture, specFor } from "./service-fixture";
import { nativeService } from "../packages/daemon/src/service/host";
import daemonPackage from "../packages/daemon/package.json";
import {
  activateRelease,
  readActiveRelease,
} from "../packages/client-runtime/hosts/installed-release";
import { startUpgradeReleasePeer } from "./fixtures/upgrade-release-peer";
import { openDeviceCredentials } from "../packages/cli-client/src";
import { openAccessHost } from "../packages/daemon/src/access";
import { waitForServiceReady } from "./fixtures/service-ready";

const directory = process.env.CASE_DIR;
if (!directory) console.info("Upgrade recovery cases unselected (CASE_DIR absent)");

type CrashPoint =
  | "backupVerified"
  | "pointerSelected"
  | "beforeStepCommit"
  | "afterStepCommit"
  | "finalHeaderCommitted";

let fixture: Awaited<ReturnType<typeof manifest>>;
let service: Awaited<ReturnType<typeof seed>>;
let manager: ReturnType<typeof nativeService> | undefined;
let peer: Awaited<ReturnType<typeof startUpgradeReleasePeer>> | undefined;
let signed: Awaited<ReturnType<typeof connectDevice>> | undefined;
let controller: UpgradeController | undefined;
let selectedToken = "";

type UpgradeController = {
  endpoint: { pipePath: string } | { port: number };
  server: ReturnType<typeof createServer>;
  hit: Promise<{ point: CrashPoint; commandId: string; pid: number; step?: string }>;
  held: (point: CrashPoint) => boolean;
  close(): Promise<void>;
};

async function startController(
  stateDirectory: string,
  target: CrashPoint | null,
  token: string,
): Promise<UpgradeController> {
  // POSIX keeps the controller socket inside the private state directory. On Windows the service
  // runs under another account that cannot write to this process's pipe, so the controller takes
  // a loopback port and relies on the token in the private fixture file.
  const pipePath =
    process.platform === "win32" ? null : join(stateDirectory, "upgrade", "controller.sock");
  await mkdir(join(stateDirectory, "upgrade"), { recursive: true });
  const hit = Promise.withResolvers<{
    point: CrashPoint;
    commandId: string;
    pid: number;
    step?: string;
  }>();
  let hasHeld = false;
  const sockets = new Set<Socket>();
  const server = createServer((socket: Socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    let buffer = "";
    socket.on("data", (chunk) => {
      buffer += chunk.toString();
      const newline = buffer.indexOf("\n");
      if (newline < 0) return;
      const message = v.parse(
        v.strictObject({
          token: v.string(),
          stateDirectory: v.string(),
          point: v.picklist([
            "startupBeforeDatabase",
            "backupVerified",
            "pointerSelected",
            "beforeStepCommit",
            "afterStepCommit",
            "finalHeaderCommitted",
          ]),
          commandId: v.string(),
          pid: v.number(),
          step: v.optional(v.string()),
        }),
        JSON.parse(buffer.slice(0, newline)),
      );
      if (message.token !== token || message.stateDirectory !== stateDirectory) {
        socket.destroy(Error("Invalid upgrade fixture barrier"));
        return;
      }
      if (!hasHeld && target === message.point) {
        hasHeld = true;
        hit.resolve({
          point: message.point,
          commandId: message.commandId,
          pid: message.pid,
          ...(message.step && { step: message.step }),
        });
      } else socket.write("release\n");
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    if (pipePath) server.listen(pipePath, resolve);
    else server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  const endpoint = pipePath
    ? { pipePath }
    : address && typeof address !== "string"
      ? { port: address.port }
      : null;
  if (!endpoint) throw Error("Upgrade fixture controller has no loopback port");
  return {
    endpoint,
    server,
    hit: hit.promise,
    held: (point) => hasHeld && target === point,
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
      if (pipePath) await rm(pipePath, { force: true });
    },
  };
}

function cli(...args: string[]) {
  const processHandle = Bun.spawn([fixture.executable, ...args], {
    env: { ...process.env, KRAKA_CLIENT_DIR: service.site.client },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  return (async () => {
    const [code, output, error] = await Promise.all([
      processHandle.exited,
      new Response(processHandle.stdout).text(),
      new Response(processHandle.stderr).text(),
    ]);
    if (code !== 0) throw Error(`Installed service CLI failed: ${error} ${output}`);
    return JSON.parse(output);
  })();
}

const readServiceStatus = () =>
  cli("service", "status", "--state-dir", service.site.state, "--json");

function waitForRelease(priorInstance: string | undefined, version: string) {
  return waitForServiceReady({
    stateDirectory: service.site.state,
    clientDirectory: service.site.client,
    identity: service.identity,
    principal: service.principal,
    expectedVersion: version,
    ...(priorInstance ? { replacedInstanceId: priorInstance } : {}),
    deadlineMs: 90000,
  });
}

// Release A opens the state directory itself, so it runs as the account that owns it: the test's
// own account on POSIX and the service account on Windows.
async function startBaseRelease() {
  if (process.platform === "win32")
    return v.parse(
      v.object({ code: v.number(), stderr: v.nullable(v.string()) }),
      JSON.parse(windowsFixture("refuse", fixture.root, fixture.id, baseExecutable())),
    );
  const old = Bun.spawn([baseExecutable(), "start", "--state-dir", service.site.state], {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [code, stderr] = await Promise.all([old.exited, new Response(old.stderr).text()]);
  return { code, stderr };
}

async function killWriter(pid: number) {
  if (process.platform === "win32") {
    const result = Bun.spawnSync(["taskkill.exe", "/F", "/T", "/PID", String(pid)]);
    if (result.exitCode !== 0) throw Error("Could not terminate the upgrade fixture writer");
    return;
  }
  process.kill(pid, "SIGKILL");
}

const scmEvents = () =>
  readFile(join(service.site.state, "scm-events.jsonl"), "utf8").catch(() => "");

// The Windows service stops when its writer ends under an unchanged selection. The stop is
// observed as the exit of the process that SCM started, on a handle taken before the kill, and
// SCM accepts the next start only after that exit.
async function observeDispatcherExit() {
  const record = await manager?.inspect();
  if (record?.kind !== "owned" || !record.managerPid)
    throw Error("Missing Windows service process at the upgrade barrier");
  const exited = (await import("./fixtures/terminal-exit")).observeExit(record.managerPid, 30000);
  return async () => {
    try {
      exited();
    } catch (error) {
      throw Error(`Windows service process did not stop: ${String(error)} ${await scmEvents()}`);
    }
  };
}

// Start-Service waits for the running state, and the starting writer waits at its barriers for
// the controller in this process. The start request therefore must not block this event loop:
// sc.exe returns once SCM has launched the service process.
async function startWindowsService() {
  const child = Bun.spawn(["sc.exe", "start", "Kraka"], {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [code, output] = await Promise.all([child.exited, new Response(child.stdout).text()]);
  if (code !== 0)
    throw Error(`Windows service start was refused (${code}): ${output} ${await scmEvents()}`);
}

// Terminal requests belong to the thread client, so they go through the installed CLI.
async function terminalReceipt(kind: "open" | "list", ...args: string[]) {
  return v.parse(
    CommandReceiptSchema,
    await cli(
      "terminal",
      kind,
      "--state-dir",
      service.site.state,
      "--thread",
      service.threadId,
      ...args,
    ),
  );
}

async function openTerminal() {
  const receipt = await terminalReceipt("open", "--cols", "80", "--rows", "24");
  if (receipt.kind !== "accepted" || receipt.result.kind !== "terminalSession")
    throw Error("Terminal did not open " + JSON.stringify(receipt));
  return receipt.result.session;
}

async function beginUpgrade(crashPoint: CrashPoint | null, healthFailure = false) {
  const status = await readServiceStatus();
  if (!status.instanceId) throw Error("Service did not publish its writer");
  const current = status.instanceId;
  const previousVersion = (await readActiveRelease(fixture.spec.root)).version;
  const port = await startUpgradeReleasePeer({
    archive: fixture.upgradeArtifact.archive,
    version: fixture.upgradeArtifact.version,
    executableName: fixture.upgradeArtifact.executableName,
    executableBytes: fixture.upgradeArtifact.executableBytes,
  });
  peer = port;
  controller = await startController(service.site.state, crashPoint, selectedToken);
  await writeFile(
    join(service.site.state, "upgrade", "repository.json"),
    JSON.stringify({ baseUrl: port.baseUrl, publicKey: port.publicKey }),
    { mode: 0o600 },
  );
  await writeFile(
    join(service.site.state, "upgrade", "fixture.json"),
    JSON.stringify({ ...controller.endpoint, token: selectedToken, healthFailure }),
    { mode: 0o600 },
  );
  const pub = await import("@kraka/environment").then(({ readInstancePublication }) =>
    readInstancePublication(service.site.state),
  );
  if (!pub) throw Error("Missing service publication");
  const device = await openDeviceCredentials(join(service.site.client, "device.sqlite"));
  const connection = await connectDevice(
    new URL(pub.endpoint.replace(/^ws:/, "http:")).origin,
    service.identity,
    device,
    service.principal,
  );
  signed = {
    ...connection,
    close() {
      connection.close();
      device.close();
    },
  };
  const terminal = await openTerminal();
  const command = v.parse(ProtocolCommandIdSchema, crypto.randomUUID());
  const upgradeReceipt = await connection.request({
    method: "environment.upgrade",
    commandId: command,
    payload: { targetVersion: fixture.upgradeArtifact.version },
  });
  if (upgradeReceipt.kind !== "accepted" || upgradeReceipt.result.kind !== "actionAccepted")
    throw Error("Environment upgrade request was not accepted " + JSON.stringify(upgradeReceipt));
  return { current, previousVersion, command, terminal, upgradeReceipt };
}

async function finishAfterCrash(
  started: Awaited<ReturnType<typeof beginUpgrade>>,
  crashPoint: CrashPoint,
) {
  const barrier = await within(
    controller?.hit ?? Promise.reject(Error("Missing controller")),
    30000,
    "Upgrade crash barrier",
  );
  if (barrier.point !== crashPoint) throw Error("Reached the wrong upgrade crash barrier");
  // The paused process is the old writer before the pointer changes and the unpublished target
  // after it, so the barrier itself names the process to terminate.
  const publication = await import("@kraka/environment").then(({ readInstancePublication }) =>
    readInstancePublication(service.site.state),
  );
  // launchd and systemd start the service again by themselves. The Windows dispatcher starts the
  // selected release only when the ended writer ran a different one; otherwise the service stops
  // and the test starts it, as an administrator would.
  const handsOver =
    publication && publication.version !== (await readActiveRelease(fixture.spec.root)).version;
  const dispatcherExited =
    process.platform === "win32" && !handsOver ? await observeDispatcherExit() : null;
  await killWriter(barrier.pid);
  if (dispatcherExited) {
    await dispatcherExited();
    await startWindowsService();
  }
  await waitForRelease(publication?.instanceId, fixture.upgradeArtifact.version);
  const nextStatus = await readServiceStatus();
  expect(nextStatus).toMatchObject({
    state: "running",
    executableVersion: fixture.upgradeArtifact.version,
  });
  await assertCommittedState(started);
}

async function assertCommittedState(started: Awaited<ReturnType<typeof beginUpgrade>>) {
  const activeRelease = await readActiveRelease(fixture.spec.root);
  expect(activeRelease.version).toBe(fixture.upgradeArtifact.version);
  expect(await Bun.file(activeRelease.executable).exists()).toBe(true);
  const db = new Database(join(service.site.state, "environment.sqlite"), {
    readonly: true,
    strict: true,
  });
  try {
    const headerRow = db.query<{ data: string }, []>("SELECT data FROM header WHERE id=1").get();
    if (!headerRow) throw Error("Missing durable database header");
    const header = v.parse(DatabaseHeaderSchema, JSON.parse(headerRow.data));
    expect(header.format).toBe(4);
    expect(header.ledger.map((step) => step.id)).toEqual([
      v.parse(MigrationIdSchema, "input-attempts"),
      v.parse(MigrationIdSchema, "upgrade-fixture-first"),
      v.parse(MigrationIdSchema, "upgrade-fixture-second"),
    ]);
    expect(db.query("SELECT id,value FROM upgrade_fixture_rows ORDER BY id").all()).toEqual([
      { id: "first", value: "B" },
      { id: "second", value: "B" },
    ]);
    expect(db.query("SELECT count(*) AS count FROM threads").get()).toMatchObject({ count: 1000 });
    const receipt = db
      .query<{ data: string }, [string, string]>(
        "SELECT data FROM receipts WHERE actor=? AND command=?",
      )
      .get(service.principal.id, started.command);
    const parsedReceipt = receipt ? (JSON.parse(receipt.data) as CommandReceipt) : null;
    expect(parsedReceipt).toMatchObject({ kind: "accepted", commandId: started.command });
  } finally {
    db.close(true);
  }
  const status = await readServiceStatus();
  expect(status.bootReport).toMatchObject({
    activeReleaseVersion: fixture.upgradeArtifact.version,
    databaseFormat: 4,
    serviceOwner: "service",
    writerStatus: "ready",
  });
  const report = await terminalReceipt("list");
  if (report.kind !== "accepted" || report.result.kind !== "terminalList")
    throw Error("Recovered terminal history is unavailable " + JSON.stringify(report));
  const old = report.result.sessions.find(
    (session) =>
      session.terminalId === started.terminal.terminalId &&
      session.generation === started.terminal.generation,
  );
  const next = report.result.sessions.find(
    (session) =>
      session.terminalId === started.terminal.terminalId &&
      BigInt(session.generation) > BigInt(started.terminal.generation),
  );
  expect(old).toMatchObject({ kind: "exited", reason: "environmentStopped" });
  if (old?.kind !== "exited" || next?.kind !== "running")
    throw Error("Terminal generation recovery incomplete " + JSON.stringify(report.result));
  expect(next).toMatchObject({
    generation: String(BigInt(old.generation) + 1n),
    previous: { generation: old.generation, head: old.head, reason: "environmentRestart" },
  });
  expect(next.process).not.toEqual(old.process);
  // Each generation counts its own bytes from zero, and the head of the new one moves as soon as
  // its shell prints a prompt. The origin is therefore read from an attach at zero: a generation
  // that began anywhere else would answer with a gap or a later snapshot.
  expect(await firstTerminalBlock(next)).toMatchObject({
    kind: "terminal.snapshot",
    retainedFrom: "0",
    from: "0",
  });
}

async function firstTerminalBlock(session: { terminalId: string; generation: string }) {
  const env = { ...process.env, KRAKA_CLIENT_DIR: service.site.client };
  const child = Bun.spawn(
    [
      fixture.executable,
      "terminal",
      "attach",
      "--state-dir",
      service.site.state,
      "--thread",
      service.threadId,
      "--terminal",
      session.terminalId,
      "--generation",
      session.generation,
      "--after",
      "0",
    ],
    { env, stdin: "ignore", stdout: "pipe", stderr: "pipe" },
  );
  const stderr = new Response(child.stderr).text();
  const seen = new Journal<unknown>();
  const reader = createInterface({ input: Readable.fromWeb(child.stdout) });
  reader.on("line", (line) => seen.push(JSON.parse(line)));
  const bound = v.object({
    kind: v.literal("accepted"),
    result: v.object({ kind: v.literal("subscriptionOpened"), subscriptionId: v.string() }),
  });
  const block = v.object({ kind: v.picklist(["terminal.snapshot", "terminal.gap"]) });
  try {
    const observed = (async () => {
      const { subscriptionId } = v.parse(
        bound,
        await seen.until((record) => v.is(bound, record), 0, 15000),
      ).result;
      const first = await seen.until((record) => v.is(block, record), 0, 15000);
      return { subscriptionId, first };
    })();
    const { subscriptionId, first } = await Promise.race([
      observed,
      child.exited.then(async (code) => {
        throw Error(`Terminal attach ended (${code}) before its first block: ${await stderr}`);
      }),
    ]);
    const detach = Bun.spawn(
      [fixture.executable, "terminal", "detach", "--subscription", subscriptionId],
      {
        env,
        stdin: "ignore",
        stdout: "ignore",
        stderr: "pipe",
      },
    );
    const [code, error] = await Promise.all([detach.exited, new Response(detach.stderr).text()]);
    if (code !== 0) throw Error("Terminal detach failed: " + error);
    await within(child.exited, 5000, "Owning terminal attach exit");
    return first;
  } finally {
    reader.close();
    await terminate(child);
  }
}

async function doUpgrade(point: CrashPoint) {
  const started = await beginUpgrade(point);
  await finishAfterCrash(started, point);
  await assertCommittedState(started);
}

beforeAll(async () => {
  if (!directory) return;
  fixture = await manifest(directory);
}, 60000);

afterEach(async () => {
  signed?.close();
  signed?.device.close();
  signed = undefined;
  if (controller) await controller.close();
  controller = undefined;
  if (peer) await peer.close();
  peer = undefined;
  if (manager) {
    await manager.remove().catch(() => {});
    if (process.platform === "win32") console.info("Windows SCM evidence", await scmEvents());
    await rm(join(fixture.root, "service-1"), { recursive: true, force: true });
  }
  manager = undefined;
}, 60000);

afterAll(async () => {
  if (fixture) await down(fixture.root);
}, 60000);

// `fixture.executable` is the launcher, which follows the active release on POSIX. Release A's own
// program stays at its versioned path.
const baseVersion = daemonPackage.version;
const releasePath = (version: string) => join(fixture.spec.root, "releases", version);
const baseExecutable = () => join(releasePath(baseVersion), fixture.upgradeArtifact.executableName);

// The cases share one install root. An earlier case leaves release B selected and B's manifest,
// signed by that case's ephemeral key, published; each case starts again from release A alone.
async function selectBaseRelease() {
  await activateRelease(fixture.spec.root, {
    version: baseVersion,
    digest: createHash("sha256")
      .update(await readFile(baseExecutable()))
      .digest("hex"),
  });
  await rm(releasePath(fixture.upgradeArtifact.version), { recursive: true, force: true });
}

async function prepareService() {
  if (!directory) throw Error("Native service fixture is not selected");
  fixture = await manifest(directory);
  await selectBaseRelease();
  selectedToken = crypto.randomUUID();
  await writeFile(join(fixture.root, "case"), "1");
  service = await seed(join(fixture.root, "service-1"), fixture.executable);
  const fixtureDevice = await openDeviceCredentials(join(service.site.client, "device.sqlite"));
  const accessHost = await openAccessHost(service.site.state, {
    present: async () => true,
    approve: async () => true,
  });
  try {
    const ownerGrant = await accessHost.trusted.grantOwnerUpgrade({
      environmentId: service.identity.id,
      deviceId: fixtureDevice.deviceId,
      keyId: fixtureDevice.keyId,
      commandId: commandId(),
    });
    if (!ownerGrant)
      throw Error(
        "Fixture owner could not grant environment.upgrade before service-account ownership " +
          JSON.stringify({
            operation: "host.grantOwnerUpgrade",
            actor: service.principal,
            signer: { deviceId: fixtureDevice.deviceId, keyId: fixtureDevice.keyId },
            target: { kind: "environment", environmentId: service.identity.id },
            accessHostEnvironment: accessHost.identity.id,
            registeredOwner: !!accessHost.store.registeredOwner(
              fixtureDevice.deviceId,
              fixtureDevice.keyId,
              fixtureDevice.publicKey,
            ),
          }),
      );
  } finally {
    accessHost.close();
    fixtureDevice.close();
  }
  const lock = await openWriter(
    service.site.state,
    v.parse(HostInstanceIdSchema, crypto.randomUUID()),
    performance.now() + 10000,
  );
  if (lock.kind !== "writer") throw Error("Large database seed lost its writer lock");
  try {
    const store = openStore(lock.lease);
    try {
      const actor = {
        id: service.principal.id,
        environmentId: service.identity.id,
        allows: () => true,
      };
      for (let index = 1; index < 1000; index++) {
        const receipt = acceptFirstInput({
          transaction: store,
          verifiedActor: actor,
          commandId: v.parse(ProtocolCommandIdSchema, crypto.randomUUID()),
          threadStart: {
            projectId: service.projectId,
            worktreeId: null,
            content: { ...sampleRequest.input, text: `upgrade seed thread ${index}` },
          },
        });
        if (receipt.kind !== "accepted" || receipt.result.kind !== "threadStarted")
          throw Error("Could not seed the upgrade database");
      }
    } finally {
      store.db.close(true);
    }
  } finally {
    lock.close();
  }
  const spec = specFor(fixture.root, 1);
  spec.stateDirectory = service.site.state;
  manager = nativeService(spec);
  if (process.platform === "win32") windowsFixture("claim", fixture.root, fixture.id);
  const credential =
    process.platform === "win32" ? ["--credential-file", join(fixture.root, "credential.xml")] : [];
  await cli("service", "install", "--state-dir", service.site.state, ...credential);
  const ready = await waitForServiceReady({
    stateDirectory: service.site.state,
    clientDirectory: service.site.client,
    identity: service.identity,
    principal: service.principal,
    expectedVersion: (await readActiveRelease(fixture.spec.root)).version,
  });
  const startupLog = await readFile(join(service.site.state, "service-stderr.log"), "utf8").catch(
    () => "",
  );
  const startupTiming = startupLog
    .split("\n")
    .filter((line) => line.startsWith("Writer startup timing "));
  console.info(
    "Upgrade fixture writer startup timings",
    JSON.stringify({ instanceId: ready.publication.instanceId, startupTiming }),
  );
  const status = await readServiceStatus();
  if (status.state !== "running" || status.pid !== ready.publication.pid)
    throw Error(
      "Upgrade test service did not report its signed-ready writer " +
        JSON.stringify({
          status,
          publication: ready.publication,
          configuration: ready.configuration,
          manager: await manager.inspect(),
          writerEvents: await readFile(
            join(service.site.state, "writer-events.jsonl"),
            "utf8",
          ).catch(() => ""),
          serviceError: await readFile(
            join(service.site.state, "service-stderr.log"),
            "utf8",
          ).catch(() => ""),
        }),
    );
}

test.skipIf(!directory)(
  "1. Before pointer change: backup is complete and the original command finishes",
  async () => {
    await prepareService();
    await doUpgrade("backupVerified");
  },
  180000,
);

test.skipIf(!directory)(
  "2. After pointer change: the target restarts and completes both migrations",
  async () => {
    await prepareService();
    await doUpgrade("pointerSelected");
  },
  180000,
);

test.skipIf(!directory)(
  "3. Before step commit: SQLite rolls back rows and ledger, then applies once",
  async () => {
    await prepareService();
    await doUpgrade("beforeStepCommit");
  },
  180000,
);

test.skipIf(!directory)(
  "4. Between migration commits: recovery resumes from the committed ledger prefix",
  async () => {
    await prepareService();
    await doUpgrade("afterStepCommit");
  },
  180000,
);

test.skipIf(!directory)(
  "5. After final format commit: target continues and older binary refuses future data",
  async () => {
    await prepareService();
    const started = await beginUpgrade("finalHeaderCommitted");
    await finishAfterCrash(started, "finalHeaderCommitted");
    await manager?.remove();
    const dbPath = join(service.site.state, "environment.sqlite");
    // The database and its WAL hold the data. The -shm file is SQLite's rebuildable index of the
    // WAL, which any connection may rewrite, so it is not part of the image. Digests keep a
    // mismatch readable: the failure names the file instead of printing its bytes.
    async function databaseImage() {
      return Object.fromEntries(
        await Promise.all(
          ["", "-wal"].map(async (suffix) => {
            const path = dbPath + suffix;
            if (!(await Bun.file(path).exists())) return [suffix || "database", null] as const;
            const bytes = await readFile(path);
            return [
              suffix || "database",
              { bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") },
            ] as const;
          }),
        ),
      );
    }
    const before = await databaseImage();
    const { code, stderr } = await startBaseRelease();
    expect(code).not.toBe(0);
    expect(stderr ?? "").toContain("futureFormat");
    expect(await databaseImage()).toEqual(before);
  },
  180000,
);

test.skipIf(!directory)(
  "6. Definite target health failure restores only the matching verified backup",
  async () => {
    await prepareService();
    const started = await beginUpgrade(null, true);
    await waitForRelease(started.current, started.previousVersion);
    expect((await readActiveRelease(fixture.spec.root)).version).toBe(started.previousVersion);
    const journal = await new UpgradeCoordinator(service.site.state).read();
    expect(journal?.state).toMatchObject({ phase: "idle", active: { version: baseVersion } });
    const db = new Database(join(service.site.state, "environment.sqlite"), {
      readonly: true,
      strict: true,
    });
    try {
      const headerRow = db.query<{ data: string }, []>("SELECT data FROM header WHERE id=1").get();
      if (!headerRow) throw Error("Missing restored database header");
      expect(v.parse(DatabaseHeaderSchema, JSON.parse(headerRow.data)).format).toBe(2);
      expect(db.query("SELECT id,value FROM upgrade_fixture_rows ORDER BY id").all()).toEqual([
        { id: "first", value: "A" },
        { id: "second", value: "A" },
      ]);
      const receipt = db
        .query<{ data: string }, [string, string]>(
          "SELECT data FROM receipts WHERE actor=? AND command=?",
        )
        .get(service.principal.id, started.command);
      expect(receipt && JSON.parse(receipt.data)).toMatchObject({
        kind: "accepted",
        commandId: started.command,
      });
    } finally {
      db.close(true);
    }
  },
  180000,
);

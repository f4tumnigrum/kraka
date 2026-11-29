// Live cases 6; required groups ["1.", "2.", "3.", "4.", "5.", "6."]
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { createServer, type Socket } from "node:net";
import { watch } from "node:fs";
import { Database } from "bun:sqlite";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import * as v from "valibot";
import {
  acceptFirstInput,
  DatabaseHeaderSchema,
  MigrationIdSchema,
  openStore,
  openWriter,
  UpgradeStateSchema,
} from "@kraka/environment";
import {
  CommandIdSchema as ProtocolCommandIdSchema,
  HostInstanceIdSchema,
  ThreadIdSchema,
  type CommandReceipt,
} from "@kraka/protocol";
import { connectDevice, commandId } from "./fixtures/paired-project";
import { seed } from "./fixtures/service-client";
import { within } from "./fixtures/replay-process";
import { sampleRequest } from "./fixtures/replay-process";
import { manifest, down, windowsFixture, specFor } from "./service-fixture";
import { nativeService } from "../packages/daemon/src/service/host";
import { readActiveRelease } from "../packages/client-runtime/hosts/installed-release";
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
  path: string;
  server: ReturnType<typeof createServer>;
  hit: Promise<{ point: CrashPoint; commandId: string; step?: string }>;
  held: (point: CrashPoint) => boolean;
  close(): Promise<void>;
};

async function startController(
  stateDirectory: string,
  target: CrashPoint | null,
  token: string,
): Promise<UpgradeController> {
  const pipePath =
    process.platform === "win32"
      ? `\\\\.\\pipe\\kraka-upgrade-${crypto.randomUUID()}`
      : join(stateDirectory, "upgrade", "controller.sock");
  await mkdir(join(stateDirectory, "upgrade"), { recursive: true });
  const hit = Promise.withResolvers<{ point: CrashPoint; commandId: string; step?: string }>();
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
          ...(message.step && { step: message.step }),
        });
      } else socket.write("release\n");
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(pipePath, resolve);
  });
  return {
    path: pipePath,
    server,
    hit: hit.promise,
    held: (point) => hasHeld && target === point,
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
      if (process.platform !== "win32") await rm(pipePath, { force: true });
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

async function waitForRelease(stateDirectory: string, priorInstance: string, version: string) {
  const result = Promise.withResolvers<{ instanceId: string; version: string }>();
  const watcher = watch(stateDirectory, (_, filename) => {
    if (filename !== "instance.json") return;
    void readFile(join(stateDirectory, "instance.json"), "utf8")
      .then((contents) => {
        const publication = v.parse(
          v.object({ version: v.string(), instanceId: v.string() }),
          JSON.parse(contents),
        );
        if (publication.version === version && publication.instanceId !== priorInstance)
          result.resolve(publication);
      })
      .catch(() => {});
  });
  try {
    const current = await readFile(join(stateDirectory, "instance.json"), "utf8").catch(() => null);
    if (current) {
      const publication = JSON.parse(current);
      if (publication.version === version && publication.instanceId !== priorInstance)
        result.resolve(publication);
    }
    return await within(result.promise, 45000, "Recovered writer publication");
  } finally {
    watcher.close();
  }
}

async function killWriter(pid: number) {
  if (process.platform === "win32") {
    const result = Bun.spawnSync(["taskkill.exe", "/F", "/T", "/PID", String(pid)]);
    if (result.exitCode !== 0) throw Error("Could not terminate the upgrade fixture writer");
    return;
  }
  process.kill(pid, "SIGKILL");
}

async function waitWindowsServiceStopped(stateDirectory: string) {
  const path = join(stateDirectory, "scm-events.jsonl");
  const current = await readFile(path, "utf8").catch(() => "");
  const offset = current.split("\n").filter(Boolean).length;
  const stopped = Promise.withResolvers<void>();
  const observe = async () => {
    const records = (await readFile(path, "utf8").catch(() => ""))
      .split("\n")
      .filter(Boolean)
      .slice(offset)
      .map((line) => JSON.parse(line) as { kind?: string; state?: number });
    if (records.some((record) => record.kind === "status" && record.state === 1)) stopped.resolve();
  };
  const watcher = watch(stateDirectory, (_, filename) => {
    if (filename === "scm-events.jsonl") void observe();
  });
  try {
    await within(stopped.promise, 30000, "Windows service stopped after writer exit");
  } finally {
    watcher.close();
  }
}

async function waitOpenTerminal(
  client: Awaited<ReturnType<typeof connectDevice>>,
  threadId: string,
) {
  const receipt = await client.request({
    method: "terminal.open",
    commandId: commandId(),
    payload: { threadId: v.parse(ThreadIdSchema, threadId), grid: { cols: 80, rows: 24 } },
  });
  if (receipt.kind !== "accepted" || receipt.result.kind !== "terminalSession")
    throw Error("Terminal did not open");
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
    JSON.stringify({ pipePath: controller.path, token: selectedToken, healthFailure }),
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
  const terminal = await waitOpenTerminal(connection, service.threadId);
  const command = v.parse(ProtocolCommandIdSchema, crypto.randomUUID());
  const upgradeReceipt = await connection.request({
    method: "environment.upgrade",
    commandId: command,
    payload: { targetVersion: fixture.upgradeArtifact.version },
  });
  if (upgradeReceipt.kind !== "accepted" || upgradeReceipt.result.kind !== "actionAccepted")
    throw Error("Environment upgrade request was not accepted");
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
  const live = await readServiceStatus();
  if (!live.pid) throw Error("Missing writer PID at the upgrade barrier");
  const publication = await import("@kraka/environment").then(({ readInstancePublication }) =>
    readInstancePublication(service.site.state),
  );
  if (!publication) throw Error("Missing writer publication at the upgrade barrier");
  const serviceStopped =
    process.platform === "win32" ? waitWindowsServiceStopped(service.site.state) : null;
  await killWriter(live.pid);
  if (serviceStopped) {
    await serviceStopped;
    await manager?.start(false);
  }
  await waitForRelease(service.site.state, publication.instanceId, fixture.upgradeArtifact.version);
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
  const activeClient = await connectAgain();
  try {
    const report = await activeClient.request({
      method: "terminal.list",
      commandId: commandId(),
      payload: { threadId: service.threadId },
    });
    if (report.kind !== "accepted" || report.result.kind !== "terminalList")
      throw Error("Recovered terminal history is unavailable");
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
    expect(next).toMatchObject({ kind: "running", head: "0" });
  } finally {
    activeClient.close();
  }
}

async function connectAgain() {
  const publication = await import("@kraka/environment").then(({ readInstancePublication }) =>
    readInstancePublication(service.site.state),
  );
  if (!publication) throw Error("Missing recovered publication");
  const device = await openDeviceCredentials(join(service.site.client, "device.sqlite"));
  const connection = await connectDevice(
    new URL(publication.endpoint.replace(/^ws:/, "http:")).origin,
    service.identity,
    device,
    service.principal,
  );
  return {
    ...connection,
    close() {
      connection.close();
      device.close();
    },
  };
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
    await rm(join(fixture.root, "service-1"), { recursive: true, force: true });
  }
  manager = undefined;
}, 60000);

afterAll(async () => {
  if (fixture) await down(fixture.root);
}, 60000);

async function prepareService() {
  if (!directory) throw Error("Native service fixture is not selected");
  fixture = await manifest(directory);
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
  const previous = await import("@kraka/environment").then(({ readInstancePublication }) =>
    readInstancePublication(service.site.state),
  );
  await cli("service", "install", "--state-dir", service.site.state, ...credential);
  const ready = await waitForServiceReady({
    stateDirectory: service.site.state,
    clientDirectory: service.site.client,
    identity: service.identity,
    principal: service.principal,
    expectedVersion: (await readActiveRelease(fixture.spec.root)).version,
    ...(previous ? { previousInstanceId: previous.instanceId } : {}),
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
    async function databaseImage() {
      return Promise.all(
        ["", "-wal", "-shm"].map(async (suffix) => {
          const path = dbPath + suffix;
          return (await Bun.file(path).exists()) ? await readFile(path) : null;
        }),
      );
    }
    const before = await databaseImage();
    const old = Bun.spawn([fixture.executable, "start", "--state-dir", service.site.state], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    const [code, stderr] = await Promise.all([old.exited, new Response(old.stderr).text()]);
    expect(code).not.toBe(0);
    expect(stderr).toContain("futureFormat");
    expect(await databaseImage()).toEqual(before);
  },
  180000,
);

test.skipIf(!directory)(
  "6. Definite target health failure restores only the matching verified backup",
  async () => {
    await prepareService();
    const started = await beginUpgrade(null, true);
    await waitForRelease(service.site.state, started.current, started.previousVersion);
    expect((await readActiveRelease(fixture.spec.root)).version).toBe(started.previousVersion);
    const state = v.parse(
      UpgradeStateSchema,
      JSON.parse(await readFile(join(service.site.state, "upgrade", "state.json"), "utf8")),
    );
    expect(state.phase).toBe("idle");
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

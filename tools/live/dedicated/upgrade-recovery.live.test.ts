// Live cases 6; exact names [
//   "1. Before pointer change: backup is complete and the original command finishes",
//   "2. After pointer change: the target restarts and completes both migrations",
//   "3. Before step commit: SQLite rolls back rows and ledger, then applies once",
//   "4. Between migration commits: recovery resumes from the committed ledger prefix",
//   "5. After final format commit: target continues and older binary refuses future data",
//   "6. Definite target health failure restores only the matching verified backup"
// ]
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { createServer, type Socket } from "node:net";
import { Database } from "bun:sqlite";
import { watch } from "node:fs";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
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
import { connectDevice } from "../../fixtures/common/paired-project";
import { commandId } from "../../fixtures/shared/command-id";
import { seed } from "../../fixtures/service/service-client";
import { removeFixtureState, terminate, within } from "../../fixtures/shared/replay-process";
import { sampleRequest } from "../../fixtures/replay/replay-launch";
import { Journal } from "../../fixtures/shared/journal";
import { manifest, down, windowsFixture, specFor } from "./service-fixture";
import { nativeService } from "@kraka/daemon/testing";
import { daemonVersion } from "@kraka/daemon/build";
import { activateRelease, readActiveRelease } from "@kraka/client-runtime/installed-release";
import { startUpgradeReleasePeer } from "../../fixtures/service/upgrade-release-peer";
import { openDeviceCredentials } from "@kraka/cli-client";
import { ownedDirectory } from "@kraka/client-runtime/private-directory";
import { openAccessHost } from "@kraka/daemon/testing";
import { waitForServiceReady } from "../../fixtures/service/service-ready";
import {
  framedDial,
  installEvidencePeer,
  startUpgradeEvidence,
} from "../../fixtures/service/upgrade-evidence";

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
// The stopped 1,000-thread environment on release A that every case starts from a copy of.
let seeded: Awaited<ReturnType<typeof seed>>;
let manager: ReturnType<typeof nativeService> | undefined;
let peer: Awaited<ReturnType<typeof startUpgradeReleasePeer>> | undefined;
let signed: Awaited<ReturnType<typeof connectDevice>> | undefined;
let controller: UpgradeController | undefined;
let evidencePeer: Awaited<ReturnType<typeof installEvidencePeer>>;
let evidence: Awaited<ReturnType<typeof startUpgradeEvidence>> | undefined;
let selectedToken = "";
let caseCompleted = false;

function upgradeCase(name: string, body: () => Promise<void>) {
  test.skipIf(!directory)(
    name,
    async () => {
      caseCompleted = false;
      await prepareService();
      await body();
      caseCompleted = true;
    },
    180000,
  );
}

type UpgradeController = {
  endpoint: { pipePath: string } | { port: number };
  server: ReturnType<typeof createServer>;
  hit: Promise<{ point: CrashPoint; commandId: string; pid: number; step?: string }>;
  held: (point: CrashPoint) => boolean;
  /** Holds the next thread at its dispatch gate and resolves with that thread. */
  holdDispatch(): Promise<string>;
  releaseDispatch(): void;
  /** Every barrier the service reached, and whether a dispatch is still held. */
  state(): { seen: string[]; dispatchHeld: number | null };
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
  const seen: string[] = [];
  let dispatch: { held: Socket[]; first: ReturnType<typeof Promise.withResolvers<string>> } | null =
    null;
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
            "dispatch",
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
      seen.push(`${message.point}@${message.pid}${message.step ? ":" + message.step : ""}`);
      if (message.point === "dispatch") {
        if (!dispatch) socket.write("release\n");
        else {
          dispatch.held.push(socket);
          dispatch.first.resolve(message.step ?? "");
        }
      } else if (!hasHeld && target === message.point) {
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
    holdDispatch() {
      dispatch = { held: [], first: Promise.withResolvers<string>() };
      return dispatch.first.promise;
    },
    releaseDispatch() {
      for (const socket of dispatch?.held ?? []) socket.write("release\n");
      dispatch = null;
    },
    state: () => ({ seen: [...seen], dispatchHeld: dispatch ? dispatch.held.length : null }),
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

// Where an upgrade stood when a wait gave up: its persisted phase, the barriers and peers the
// service reached, each terminal generation, and what the writer logged.
async function upgradeDiagnostics() {
  const text = (name: string) => readFile(join(service.site.state, name), "utf8").catch(() => "");
  let terminals: unknown = null;
  try {
    const db = new Database(join(service.site.state, "environment.sqlite"), { readonly: true });
    try {
      terminals = db
        .query<{ generation: string; session: string }, []>(
          "SELECT generation, session FROM terminal_generations",
        )
        .all()
        .map((row) => {
          const session = JSON.parse(row.session);
          return [row.generation, session.kind, session.reason ?? null];
        });
    } finally {
      db.close(true);
    }
  } catch (error) {
    terminals = String(error);
  }
  return JSON.stringify({
    upgradeState: (await text(join("upgrade", "state.json"))).slice(0, 300),
    controller: controller?.state() ?? null,
    peers: evidence?.state() ?? null,
    terminals,
    writerEvents: (await text("writer-events.jsonl")).slice(-600),
    serviceError: (await text("service-stderr.log"))
      .split("\n")
      .filter((line) => !line.startsWith("Writer startup timing "))
      .join("\n")
      .slice(-2000),
    scmEvents: (await scmEvents()).slice(-1500),
  });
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
  const exited = (await import("../../fixtures/common/terminal-exit")).observeExit(
    record.managerPid,
    30000,
  );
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
    framedDial,
  );
  signed = {
    ...connection,
    close() {
      connection.close();
      device.close();
    },
  };
  // The terminal holds a command after that command has printed a known marker.
  const marker = "marker-" + crypto.randomUUID();
  await writeFile(join(service.site.state, "fixture-terminal-marker"), marker, { mode: 0o600 });
  const terminal = await openTerminal();
  await readTerminal(terminal, (text) => text.includes(markerOutput(marker)));
  const active = controller;
  evidence = await startUpgradeEvidence({
    peer: evidencePeer,
    identity: service.identity,
    device: { device, principal: service.principal },
    projectId: service.projectId,
    clientDirectory: service.site.client,
    signed: connection,
    endpoint: currentEndpoint,
    holdDispatch: () => active.holdDispatch(),
  });
  const command = v.parse(ProtocolCommandIdSchema, crypto.randomUUID());
  const upgradeReceipt = await connection.request({
    method: "environment.upgrade",
    commandId: command,
    payload: { targetVersion: fixture.upgradeArtifact.version },
  });
  if (upgradeReceipt.kind !== "accepted" || upgradeReceipt.result.kind !== "actionAccepted")
    throw Error("Environment upgrade request was not accepted " + JSON.stringify(upgradeReceipt));
  // The writer stopped accepting work when it staged the upgrade, so the held thread now leaves
  // its gate without claiming anything and the writer can drain.
  active.releaseDispatch();
  return { current, previousVersion, command, terminal, marker, upgradeReceipt, evidence };
}

async function finishAfterCrash(
  started: Awaited<ReturnType<typeof beginUpgrade>>,
  crashPoint: CrashPoint,
) {
  const barrier = await within(
    controller?.hit ?? Promise.reject(Error("Missing controller")),
    30000,
    "Upgrade crash barrier",
  ).catch(async (error) => {
    throw Error(`${String(error)} ${await upgradeDiagnostics()}`);
  });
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
    // The 1,000 seeded threads, the working root and the held queue.
    expect(db.query("SELECT count(*) AS count FROM threads").get()).toMatchObject({ count: 1002 });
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
  await assertRecoveredWork(started);
}

const markerOutput = (marker: string) => "fixture-marker-output:" + marker;

async function currentEndpoint() {
  const publication = await import("@kraka/environment").then(({ readInstancePublication }) =>
    readInstancePublication(service.site.state),
  );
  if (!publication) throw Error("Missing service publication");
  return publication.endpoint;
}

// What every recovered service must still hold, whichever release ends up serving.
async function assertRecoveredWork(started: Awaited<ReturnType<typeof beginUpgrade>>) {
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
  // The sealed generation still reads back the marker its command committed.
  const sealed = await readTerminal(old, (text) => text.includes(markerOutput(started.marker)));
  expect(sealed.blocks[0]).toMatchObject({ kind: "terminal.snapshot", from: "0" });
  // Each generation counts its own bytes from zero, and the head of the new one moves as soon as
  // its shell prints a prompt. The origin is therefore read from an attach at zero: a generation
  // that began anywhere else would answer with a gap or a later snapshot. The new shell is empty:
  // it did not run the held command again.
  const successor = await readTerminal(next, (_text, blocks) => blocks.length > 0);
  expect(successor.blocks[0]).toMatchObject({
    kind: "terminal.snapshot",
    retainedFrom: "0",
    from: "0",
  });
  expect(successor.text).not.toContain(markerOutput(started.marker));
  // At its recovery event the service compared both shells with the operating system: the old
  // one was gone, or its PID belonged to a later process, and the new one was the one it started.
  const recovery = await recoveryEvent(next.terminalId, next.generation);
  expect(recovery).toMatchObject({
    previous: { generation: old.generation, process: old.process },
    current: { generation: next.generation, process: next.process },
    currentProcess: "present",
  });
  expect(["gone", "reused"]).toContain(recovery.previousProcess ?? "gone");

  const back = await started.evidence.readback();
  // The root settles as its peer reported it, under the attempt that was working before.
  expect(started.evidence.root.report.outcome).toBe("completed");
  expect(back.rootRound?.attempt).toMatchObject({
    attemptId: started.evidence.root.attemptId,
    deliveryId: started.evidence.root.deliveryId,
    phase: { kind: "finished" },
  });
  expect(back.historyRead.session).toBe(started.evidence.root.turn.session);
  // A different peer process answered. Its process ID may be the old one again, so compare instances.
  expect(back.historyRead.instance).not.toBe(started.evidence.root.turn.instance);
  // A, B and C keep their identities and order, A first, and wait for an explicit release.
  expect(back.queue).toEqual(
    started.evidence.queue.positions.map((position, index) => ({
      ...position,
      phase: { kind: "filed" as const, gate: "held" as const },
      text: ["A", "B", "C"][index],
    })),
  );
  // At the fence the peer has been handed one delivery, the root's original one, and none of
  // A, B or C: the executor names each delivery it receives by its delivery ID.
  expect(back.deliveries).toEqual([started.evidence.root.deliveryId]);
  for (const receipt of started.evidence.queue.receipts)
    expect(back.deliveries).not.toContain(receipt.deliveryId);

  // Only an explicit release from a signed client moves the held queue (S-CLIENT-016,
  // S-STATE-024). The head is dispatched first and once; B and C wait behind it, no longer held,
  // and follow in their original order. The peer's ledger grows by exactly one delivery each time.
  const released = await started.evidence.release();
  expect(released.receipt).toMatchObject({ kind: "accepted", result: { kind: "actionAccepted" } });
  const rootDelivery = started.evidence.root.deliveryId;
  const [a, b, c] = started.evidence.queue.receipts.map((receipt) => String(receipt.deliveryId));
  const eligible = { kind: "filed", gate: "eligible" };
  expect<unknown>(released.turns).toEqual([
    { text: "A", delivered: [rootDelivery, a], behind: [eligible, eligible] },
    { text: "B", delivered: [rootDelivery, a, b], behind: [eligible] },
    { text: "C", delivered: [rootDelivery, a, b, c], behind: [] },
  ]);
  expect<unknown>(released.deliveries).toEqual([rootDelivery, a, b, c]);
}

const recoverySchema = v.object({
  kind: v.literal("recovered"),
  previous: v.looseObject({ generation: v.string() }),
  current: v.looseObject({ terminalId: v.string(), generation: v.string() }),
  previousProcess: v.nullable(v.picklist(["present", "reused", "gone"])),
  currentProcess: v.nullable(v.picklist(["present", "reused", "gone"])),
});

async function recoveryEvent(terminalId: string, generation: string) {
  const path = join(service.site.state, "terminal-events.jsonl");
  const found = Promise.withResolvers<v.InferOutput<typeof recoverySchema>>();
  const look = async () => {
    const rows = (await readFile(path, "utf8").catch(() => ""))
      .split("\n")
      .filter(Boolean)
      .map((line) => v.parse(recoverySchema, JSON.parse(line)));
    const row = rows.find(
      (r) => r.current.terminalId === terminalId && r.current.generation === generation,
    );
    if (row) found.resolve(row);
  };
  const watcher = watch(service.site.state, (_event, filename) => {
    if (!filename || filename.toString() === "terminal-events.jsonl") void look();
  });
  try {
    await look();
    return await within(found.promise, 20000, "Terminal recovery event");
  } finally {
    watcher.close();
  }
}

// Attaches at zero through the installed CLI and reads committed blocks until `done` holds.
async function readTerminal(
  session: { terminalId: string; generation: string },
  done: (text: string, blocks: { kind: string }[]) => boolean,
) {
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
  const ended = new Promise<void>((resolve) => reader.once("close", resolve));
  const bound = v.object({
    kind: v.literal("accepted"),
    result: v.object({ kind: v.literal("subscriptionOpened"), subscriptionId: v.string() }),
  });
  const block = v.looseObject({
    kind: v.picklist(["terminal.snapshot", "terminal.output", "terminal.gap"]),
    bytes: v.optional(v.string()),
  });
  const blocks: v.InferOutput<typeof block>[] = [];
  let text = "";
  let subscriptionId: string | undefined;
  reader.on("line", (line) => {
    const record: unknown = JSON.parse(line);
    if (v.is(bound, record)) subscriptionId = record.result.subscriptionId;
    if (v.is(block, record)) {
      blocks.push(record);
      text += Buffer.from(record.bytes ?? "", "base64").toString();
    }
    seen.push(record);
  });
  const satisfied = () => subscriptionId !== undefined && done(text, blocks);
  try {
    await Promise.race([
      seen.until(satisfied, 0, 30000),
      // A sealed generation ends its own attach once the reader has caught up.
      ended.then(async () => {
        if (!satisfied())
          throw Error(
            `Terminal attach ended before the expected output: ${JSON.stringify({ text, blocks: blocks.length })} ${await stderr}`,
          );
      }),
    ]);
    if (child.exitCode === null && subscriptionId) {
      const detach = Bun.spawn(
        [fixture.executable, "terminal", "detach", "--subscription", subscriptionId],
        { env, stdin: "ignore", stdout: "ignore", stderr: "ignore" },
      );
      await detach.exited;
      await within(child.exited, 5000, "Owning terminal attach exit").catch(() => {});
    }
    return { text, blocks };
  } finally {
    reader.close();
    await terminate(child);
  }
}

async function doUpgrade(point: CrashPoint) {
  const started = await beginUpgrade(point);
  await finishAfterCrash(started, point);
}

beforeAll(async () => {
  if (!directory) return;
  fixture = await manifest(directory);
  evidencePeer = await installEvidencePeer(fixture.spec.root);
  await prepareSeed();
}, 240000);

afterEach(async () => {
  await evidence?.close().catch(() => {});
  evidence = undefined;
  signed?.close();
  signed?.device.close();
  signed = undefined;
  if (controller) await controller.close();
  controller = undefined;
  if (peer) await peer.close();
  peer = undefined;
  try {
    if (manager) await removeService(manager, !caseCompleted);
  } finally {
    if (manager && process.platform === "win32")
      console.info("Windows SCM evidence", await scmEvents());
    manager = undefined;
    // The case's copy goes even when the case failed before its service was registered.
    if (fixture) await removeFixtureState(join(fixture.root, "service-1"));
  }
}, 120000);

// A case that failed can leave a writer that will not stop, and stopping it politely can then
// wait for as long as the hook lasts. Its processes are ended first, so that the next case starts
// on a free service name and an empty directory.
async function removeService(service: ReturnType<typeof nativeService>, forced: boolean) {
  if (forced) {
    const record = await service.inspect().catch(() => null);
    if (record?.kind === "owned")
      for (const pid of new Set([record.managerPid, record.process]))
        if (typeof pid === "number") await killWriter(pid).catch(() => {});
  }
  await service.remove();
}

afterAll(async () => {
  if (fixture) await down(fixture.root);
}, 60000);

// `fixture.executable` is the launcher, which follows the active release on POSIX. Release A's own
// program stays at its versioned path.
const baseVersion = daemonVersion;
const releasePath = (version: string) => join(fixture.spec.root, "releases", version);
const baseExecutable = () => join(releasePath(baseVersion), fixture.upgradeArtifact.executableName);

// The cases share the one installed program. An earlier case leaves release B selected and B's
// manifest, signed by that case's ephemeral key, published; each case starts again from release A
// alone, on its own copy of the seed.
async function selectBaseRelease() {
  await activateRelease(fixture.spec.root, {
    version: baseVersion,
    digest: createHash("sha256")
      .update(await readFile(baseExecutable()))
      .digest("hex"),
  });
  await removeFixtureState(releasePath(fixture.upgradeArtifact.version));
}

// Seeds once, as the test's own account: the owner device and its upgrade grant, the fixture
// thread, and 999 more threads. Nothing is running in it when this returns.
async function prepareSeed() {
  await selectBaseRelease();
  const root = join(fixture.root, "upgrade-seed");
  seeded = await seed(root, fixture.executable);
  // Every case's project is this one working directory, which the service account has to enter.
  if (process.platform === "win32") {
    const granted = Bun.spawnSync(["icacls.exe", root, "/grant", `${fixture.id}:(RX)`]);
    if (granted.exitCode !== 0)
      throw Error("Cannot let the service account traverse the seed: " + granted.stderr.toString());
  }
  const fixtureDevice = await openDeviceCredentials(join(seeded.site.client, "device.sqlite"));
  const accessHost = await openAccessHost(seeded.site.state, {
    present: async () => true,
    approve: async () => true,
  });
  try {
    const ownerGrant = await accessHost.trusted.grantOwnerUpgrade({
      environmentId: seeded.identity.id,
      deviceId: fixtureDevice.deviceId,
      keyId: fixtureDevice.keyId,
      commandId: commandId(),
    });
    if (!ownerGrant)
      throw Error(
        "Fixture owner could not grant environment.upgrade before service-account ownership " +
          JSON.stringify({
            operation: "host.grantOwnerUpgrade",
            actor: seeded.principal,
            signer: { deviceId: fixtureDevice.deviceId, keyId: fixtureDevice.keyId },
            target: { kind: "environment", environmentId: seeded.identity.id },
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
    seeded.site.state,
    v.parse(HostInstanceIdSchema, crypto.randomUUID()),
    performance.now() + 10000,
  );
  if (lock.kind !== "writer") throw Error("Large database seed lost its writer lock");
  try {
    const store = openStore(lock.lease);
    try {
      const actor = {
        id: seeded.principal.id,
        environmentId: seeded.identity.id,
        allows: () => true,
      };
      for (let index = 1; index < 1000; index++) {
        const receipt = acceptFirstInput({
          transaction: store,
          verifiedActor: actor,
          commandId: v.parse(ProtocolCommandIdSchema, crypto.randomUUID()),
          threadStart: {
            projectId: seeded.projectId,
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
}

// Copies the stopped seed into this case's own state and client directories. The product's
// private-directory entry creates both, so that their owner is the one it accepts; the project
// keeps pointing at the seed's working directory, whose identity a copy would not have.
async function copySeed(): Promise<typeof seeded> {
  const root = join(fixture.root, "service-1");
  const state = join(root, "state"),
    client = join(root, "client");
  await mkdir(root);
  for (const [from, to] of [
    [seeded.site.state, state],
    [seeded.site.client, client],
  ] as const) {
    await ownedDirectory(to);
    await cp(from, to, { recursive: true });
  }
  return {
    ...seeded,
    site: { ...seeded.site, state, client, env: { ...seeded.site.env, KRAKA_CLIENT_DIR: client } },
  };
}

async function prepareService() {
  if (!directory) throw Error("Native service fixture is not selected");
  fixture = await manifest(directory);
  await selectBaseRelease();
  selectedToken = crypto.randomUUID();
  await writeFile(join(fixture.root, "case"), "1");
  service = await copySeed();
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

upgradeCase(
  "1. Before pointer change: backup is complete and the original command finishes",
  async () => {
    await doUpgrade("backupVerified");
  },
);

upgradeCase(
  "2. After pointer change: the target restarts and completes both migrations",
  async () => {
    await doUpgrade("pointerSelected");
  },
);

upgradeCase(
  "3. Before step commit: SQLite rolls back rows and ledger, then applies once",
  async () => {
    await doUpgrade("beforeStepCommit");
  },
);

upgradeCase(
  "4. Between migration commits: recovery resumes from the committed ledger prefix",
  async () => {
    await doUpgrade("afterStepCommit");
  },
);

upgradeCase(
  "5. After final format commit: target continues and older binary refuses future data",
  async () => {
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
);

upgradeCase(
  "6. Definite target health failure restores only the matching verified backup",
  async () => {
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
    await assertRecoveredWork(started);
  },
);

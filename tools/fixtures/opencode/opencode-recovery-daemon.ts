import { mkdirSync, realpathSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import { SessionBindings } from "@kraka/environment";
import {
  ExecutorInstanceIdSchema,
  type ContextOperation,
  type Message,
  type Round,
  type RoundId,
  type ThreadId,
  type TodoRequest,
} from "@kraka/protocol";
import { importHarness } from "../session/native-import-daemon";
import {
  peerClient,
  peerControl,
} from "../../../packages/adapter-opencode/testing/opencode-adapter-site";
import { removeFixtureState, terminate, within } from "../shared/replay-process";

/** Compiles the first-party peer once. The path is absolute and ends in .exe on Windows. */
export async function buildOpenCodePeer(root: string) {
  const executable = join(
    root,
    process.platform === "win32" ? "opencode-peer.exe" : "opencode-peer",
  );
  const build = Bun.spawn(
    [
      process.execPath,
      "build",
      "--compile",
      join(import.meta.dir, "../../../packages/adapter-opencode/testing/opencode-peer.ts"),
      "--outfile",
      executable,
    ],
    { stdout: "ignore", stderr: "pipe" },
  );
  const [code, errors] = await Promise.all([build.exited, new Response(build.stderr).text()]);
  if (code !== 0) throw Error("Building the OpenCode peer failed: " + errors);
  return executable;
}
export const models = {
  a: { id: "model-a", options: {} },
  b: { id: "model-b", options: { variant: "high" } },
};
const seed = {
  models: [
    { id: "model-a", variants: [] },
    { id: "model-b", variants: [{ id: "high" }] },
  ],
  credentials: [{ id: "cred_sample", integrationID: "sample", label: "sample", active: true }],
};
const content = (text: string) => ({ text, references: [], attachments: [] });

/**
 * The production OpenCode family against the compiled peer, with a writer and two signed clients.
 * The peer is either a service already running (external) or one the environment starts (owned).
 */
export async function openOpenCodeRecovery(peer: string, owned: boolean) {
  const dir = realpathSync.native(await mkdtemp(join(tmpdir(), "kraka-s45-")));
  const control = peerControl();
  const instanceId = v.parse(ExecutorInstanceIdSchema, "opencode-full");
  const project = join(dir, "project");
  const environment: Record<string, string> = {
    PEER_CONTROL: control.url,
    OPENCODE_DB: join(dir, "opencode.db.json"),
    PEER_SEED: JSON.stringify(seed),
  };
  let external: Bun.Subprocess | null = null,
    endpoint: string | null = null,
    harness: Awaited<ReturnType<typeof importHarness>>;
  const spawnExternal = async (port = 0) => {
    const since = control.journal.items.length;
    external = Bun.spawn([peer, "serve", "--hostname", "127.0.0.1", "--port", String(port)], {
      env: { ...process.env, ...environment },
      stdout: "ignore",
      stderr: "inherit",
    });
    const ready = await control.journal.until((n) => n.kind === "ready", since);
    if (!ready.url) throw Error("Peer reported no URL");
    return ready.url;
  };
  const literal = (value: string) => ({ kind: "literal" as const, value });
  const driver = () => ({
    executable: owned ? peer : null,
    endpoint,
    configurationRoot: null,
    historyRoot: null,
    variables: owned
      ? Object.fromEntries(Object.entries(environment).map(([k, value]) => [k, literal(value)]))
      : {},
  });
  const registration = (model: (typeof models)["a" | "b"]) => ({
    family: "opencode",
    instanceId,
    enabled: true,
    displayName: "OpenCode full adapter",
    driver: driver(),
    credential: null,
    model,
    permission: { selected: "ask", ceiling: "edits" },
  });
  try {
    mkdirSync(project);
    if (!owned) endpoint = await spawnExternal();
    harness = await importHarness(
      dir,
      realpathSync.native(project),
      undefined,
      () => [{ version: "1", ...registration(models.a) }],
      { timeline: true },
    );
  } catch (error) {
    control.release();
    if (external) await terminate(external);
    await control.close().catch(() => {});
    await removeFixtureState(dir);
    throw error;
  }
  const f = harness;
  const rows = (index: 0 | 1) =>
    Object.values(f.replica(index).cache.read().rows).flatMap((r) => (r.row ? [r.row] : []));
  const rounds = (index: 0 | 1) =>
    rows(index).flatMap((r): Round[] => (r.objectType === "round" ? [r.value] : []));
  const wait = (index: 0 | 1, predicate: () => boolean, label: string) =>
    f.replica(index).until(predicate, label, 30_000);
  const peerUrl = () => {
    const url = control.journal.items.filter((n) => n.kind === "ready" && n.url).at(-1)?.url;
    if (!url) throw Error("Peer is not running");
    return url;
  };
  let closing: Promise<void> | null = null;
  const fixture = {
    ...f,
    get store() {
      return f.store;
    },
    get projectId() {
      return f.projectId;
    },
    dir,
    project: realpathSync.native(project),
    control,
    instanceId,
    environment,
    registration,
    rounds,
    wait,
    /** The running peer. An owned service is found by its latest ready report. */
    get peer() {
      return peerClient(peerUrl());
    },
    /** Assistant bodies of one thread as a client reads them. */
    bodies: (index: 0 | 1, threadId: ThreadId) =>
      rows(index).flatMap((r): Message[] =>
        r.objectType === "message" &&
        r.value.threadId === threadId &&
        r.value.author.kind === "executor"
          ? [r.value]
          : [],
      ),
    observations: (index: 0 | 1) =>
      rows(index).flatMap((r) =>
        r.objectType === "timelineItem" && r.value.kind === "executorObservation" ? [r.value] : [],
      ),
    todos: (index: 0 | 1) =>
      rows(index).flatMap((r): TodoRequest[] => (r.objectType === "todoRequest" ? [r.value] : [])),
    binding: (threadId: ThreadId) => new SessionBindings(f.store, "").get(threadId),
    /**
     * Restarts the writer and reopens one thread on both clients from the position each had
     * installed, so everything committed since arrives as changes to the rows they hold.
     */
    async restartWriter(threadId: ThreadId) {
      const installed = ([0, 1] as const).map((index) => f.replica(index).heads.at(-1) ?? null);
      await f.restart();
      for (const index of [0, 1] as const)
        await (await f.replica(index).client.open(threadId, installed[index] ?? null)).receipt;
    },
    async follow(threadId: ThreadId) {
      for (const index of [0, 1] as const)
        await (await f.replica(index).client.open(threadId, null, true)).receipt;
    },
    async start(text: string) {
      await f.rpc(
        0,
        "executor.refresh",
        { projectId: f.projectId, instanceId },
        "executorRefreshed",
      );
      const started = await f.rpc(
        0,
        "thread.start",
        { projectId: f.projectId, instanceId, worktreeId: null, content: content(text) },
        "threadStarted",
      );
      await fixture.follow(started.threadId);
      return started;
    },
    send: (threadId: ThreadId, text: string) =>
      f.rpc(0, "input.send", { threadId, content: content(text) }, "inputScheduled"),
    content,
    /** Waits for an installed round in the given phase and returns it. */
    async round<K extends Round["attempt"]["phase"]["kind"]>(
      index: 0 | 1,
      roundId: RoundId,
      kind: K,
    ) {
      const find = () =>
        rounds(index).find((r) => r.id === roundId && r.attempt.phase.kind === kind);
      await wait(index, () => !!find(), "round " + roundId + " " + kind);
      const round = find();
      if (!round) throw Error("Missing round");
      return {
        round,
        phase: round.attempt.phase as Extract<Round["attempt"]["phase"], { kind: K }>,
      };
    },
    /**
     * Emits an execution event together with the history record that names its execution and the
     * user item it answers. An end is also persisted as the execution's completed record.
     */
    async execution(
      kind: "started" | "succeeded",
      session: string,
      userItem: string,
      root: string,
      emit = true,
    ) {
      const peerNow = fixture.peer,
        id = peerNow.nextId();
      await peerNow.set({
        messages: {
          sessionID: session,
          append: true,
          rows: [
            {
              type: "idle",
              id: "msg_" + id,
              parentID: userItem,
              sourceEventID: id,
              sourceID: id,
              executionID: root,
              ...(kind === "succeeded" && {
                time: { completed: Date.now() },
                outcome: "succeeded",
              }),
            },
          ],
        },
      });
      if (emit) await peerNow.emit("session.execution." + kind, session, {}, id);
      return id;
    },
    async operation(
      index: 0 | 1,
      deliveryId: string,
      until: (operation: ContextOperation) => boolean,
      label: string,
    ) {
      const find = () =>
        Object.values(f.replica(index).cache.read().contextOperations ?? {}).find(
          (op) => op.deliveryId === deliveryId && until(op),
        );
      await wait(index, () => !!find(), label);
      const operation = find();
      if (!operation) throw Error("Missing context operation");
      return operation;
    },
    /** Stops the external service and starts another on the same address. */
    async restartPeer(replace: Record<string, string> = {}) {
      if (!external || !endpoint) throw Error("No external peer");
      const port = Number(new URL(endpoint).port),
        pid = external.pid;
      await terminate(external);
      if (process.platform !== "win32")
        await control.journal.until((n) => n.kind === "exit" && n.pid === pid);
      Object.assign(environment, replace);
      await spawnExternal(port);
    },
    /**
     * Held frames first, then clients and the writer with its owned children, then the external
     * service, the control socket and the directory.
     */
    close() {
      closing ??= (async () => {
        const failures: unknown[] = [];
        for (const step of [
          async () => control.release(),
          f.close,
          async () => {
            if (external) await terminate(external);
          },
          () => within(control.close(), 20_000, "OpenCode peer control"),
          () => removeFixtureState(dir),
        ])
          try {
            await step();
          } catch (error) {
            failures.push(error);
          }
        if (failures.length)
          throw new AggregateError(failures, "OpenCode recovery shutdown failed");
      })();
      return closing;
    },
  };
  return fixture;
}
export type RecoveryFixture = Awaited<ReturnType<typeof openOpenCodeRecovery>>;

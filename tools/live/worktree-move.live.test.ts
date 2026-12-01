// Live cases 6; required groups ["1.", "2.", "3.", "4.", "5.", "6."]
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as v from "valibot";
import {
  CommandReceiptSchema,
  DiffRequestSchema,
  type AttemptId,
  type CommandId,
  type DiffResult,
  type ThreadId,
  type WorkspaceMove,
} from "@kraka/protocol";
import { hashId, readManaged, readRound, readThread, savedBinding } from "@kraka/environment";
import { accepted } from "../fixtures/common/writer-fixture";
import {
  fixtureGit as git,
  toolScenario,
  type ToolScenario,
} from "../fixtures/executor/executor-tools-scenario";
import { commandId as id } from "../fixtures/shared/command-id";

const writer = "worktree-move";
type Signed = Awaited<ReturnType<ToolScenario["gitClient"]>>;
const sessions = new WeakMap<ToolScenario, Promise<Signed>>();
/** The paired owner's signed session for diffs. */
function owner(f: ToolScenario) {
  let session = sessions.get(f);
  if (!session) {
    session = f.gitClient(() => {});
    sessions.set(f, session);
  }
  return session;
}
async function disconnect(f: ToolScenario) {
  const session = sessions.get(f);
  sessions.delete(f);
  devices.delete(f);
  (await session?.catch(() => null))?.close();
}
type Device = Awaited<ReturnType<ToolScenario["device"]>>;
const devices = new WeakMap<ToolScenario, Map<ThreadId, Promise<Device>>>();
/** The owner's thread connection. It assembles a receipt that spans several frames. */
function device(f: ToolScenario, threadId: ThreadId) {
  const open = devices.get(f) ?? new Map<ThreadId, Promise<Device>>();
  devices.set(f, open);
  let connection = open.get(threadId);
  if (!connection) {
    connection = f.device("owner", threadId);
    open.set(threadId, connection);
  }
  return connection;
}
async function rpc(f: ToolScenario, threadId: ThreadId, method: string, payload: unknown) {
  const { client } = await device(f, threadId);
  return v.parse(CommandReceiptSchema, await client.rpc(method as never, payload));
}
const scenario = (run: (f: ToolScenario) => Promise<void>) => () =>
  toolScenario(
    async (f) => {
      try {
        await run(f);
      } finally {
        await disconnect(f);
      }
    },
    "",
    writer,
  );
type Task = { threadId: ThreadId; attemptId: AttemptId; roundId: string };
type Point = "accepted" | "targetReady" | "settled";

function thread(f: ToolScenario, threadId: ThreadId) {
  const row = f.read((db) => readThread(db, threadId));
  if (!row?.directory) throw Error("Missing bound thread");
  return { ...row, directory: row.directory };
}
function request(f: ToolScenario, task: Task, branch: string | null) {
  const { directoryId, generation } = thread(f, task.threadId).directory;
  return {
    threadId: task.threadId,
    source: { directoryId, generation },
    worktreeId: crypto.randomUUID(),
    branch,
  };
}
const hold = (f: ToolScenario, point: Point, commandId: CommandId) =>
  f.control("holdMove", { point, commandId });
const release = (f: ToolScenario, point: Point, commandId: CommandId) =>
  f.control("releaseMove", { point, commandId });
const reached = (f: ToolScenario, point: Point, commandId: CommandId, since = 0) =>
  f.until("move", { commandId, point } as never, since);
/** The operation as the owner device reads it, after the daemon reported the run that settled it. */
async function settled(f: ToolScenario, task: Task, commandId: CommandId, since = 0) {
  await reached(f, "settled", commandId, since);
  return operation(f, task.threadId, commandId);
}
async function operation(f: ToolScenario, threadId: ThreadId, operationId: CommandId) {
  const read = await rpc(f, threadId, "thread.readCheckoutMove", { threadId, operationId });
  return accepted(read, "workspaceMove").move;
}
async function inspect(f: ToolScenario, task: Task) {
  const seen = await f.callTool(task.attemptId, "inspectCheckout", { threadId: task.threadId });
  return accepted(seen, "checkoutObserved").checkout;
}
/** Ask for a move through the executor's own tool connection and wait for its settled result. */
async function move(f: ToolScenario, task: Task, branch: string | null) {
  const payload = request(f, task, branch),
    commandId = id(),
    since = f.log.items.length;
  const first = accepted(
    await f.callTool(task.attemptId, "moveCheckout", payload, commandId),
    "workspaceMove",
  ).move;
  expect(first).toMatchObject({ operationId: commandId, worktreeId: payload.worktreeId });
  return { payload, commandId, move: await settled(f, task, commandId, since) };
}
function target(move: WorkspaceMove) {
  if (move.status.kind !== "moved") throw Error("Expected a moved thread: " + move.status.kind);
  return move.status;
}
/** The next turn of a thread: the session the peer opened for it and the tools installed in it. */
async function next(
  f: ToolScenario,
  threadId: ThreadId,
  text: string,
): Promise<Task & { cwd: string; epoch: number }> {
  const since = f.log.items.length;
  const input = await f.input(threadId, text);
  const opened = await f.until("open", { attempt: input.attemptId }, since);
  await f.until("installed", { attempt: input.attemptId }, since);
  await f.until("start", { attempt: input.attemptId }, since);
  if (!opened.setup || opened.epoch === undefined) throw Error("Missing opened session");
  return {
    threadId,
    attemptId: input.attemptId,
    roundId: input.roundId,
    cwd: opened.setup.workingDirectory,
    epoch: opened.epoch,
  };
}
const opens = (f: ToolScenario, cwd: string) =>
  f.log.items.filter((row) => row.event === "open" && row.setup?.workingDirectory === cwd);
function files(diff: DiffResult) {
  return diff.kind === "changed" ? diff.files.map((file) => file.path).sort() : [];
}
const registrations = (f: ToolScenario) =>
  git(f.cwd, "worktree", "list", "--porcelain")
    .split(/\r?\n/)
    .filter((line) => line.startsWith("worktree "))
    .map((line) => realpathSync.native(line.slice("worktree ".length)));
function setup(f: ToolScenario, argv: string[]) {
  const dir = join(f.host, "project-policies");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, `${hashId(f.project.id)}.json`),
    JSON.stringify({ setup: argv, rows: [] }),
  );
}

test(
  "1. Move and retry (J-2.1)",
  scenario(async (f) => {
    console.log("Worktree move fixture", git(f.cwd, "--version"));
    const a = await f.start("first"),
      b = await f.start("other");
    const base = git(f.cwd, "rev-parse", "HEAD"),
      root = f.project.root?.realPath;
    if (!root) throw Error("Missing project root");
    const before = { a: thread(f, a.threadId), b: thread(f, b.threadId) };
    expect(before.a.directory).toEqual(before.b.directory);
    for (const task of [a, b]) {
      expect(await inspect(f, task)).toMatchObject({ kind: "available", path: root, shared: true });
      expect(f.read((db) => readRound(db, task.roundId))?.attempt).toMatchObject({
        attemptId: task.attemptId,
        phase: { kind: "working" },
      });
    }
    // Two threads on one directory see the same manual edit, and nothing says which wrote it.
    writeFileSync(join(root, "shared.txt"), "one directory\n");
    for (const row of [before.a, before.b]) {
      const { directoryId, generation } = row.directory;
      const diff = await (await owner(f)).diff({
        kind: "workingTree",
        threadId: row.id,
        directoryId,
        generation,
      });
      expect(files(diff)).toEqual(["shared.txt"]);
      expect(diff.kind === "changed" && diff.files[0]?.owner).toEqual({
        kind: "unknown",
        reason: "sharedWriter",
      });
    }

    const payload = request(f, a, "move/first"),
      op = id(),
      since = f.log.items.length;
    await hold(f, "accepted", op);
    await hold(f, "targetReady", op);
    f.postTool(a.attemptId, "moveCheckout", payload, op);
    expect((await reached(f, "accepted", op, since)).kind).toBe("held");
    expect((await reached(f, "targetReady", op, since)).kind).toBe("held");
    // The target is ready and nothing the thread can see has changed.
    const claim = f.read((db) => readManaged(db, payload.worktreeId));
    expect(claim?.claim).toMatchObject({ phase: { kind: "ready" }, generation: "1" });
    expect(thread(f, a.threadId)).toEqual(before.a);
    // The first reply never arrived. The same signed intent, sent again, finds the operation.
    const replayed = accepted(
      await f.callTool(a.attemptId, "moveCheckout", payload, op, true),
      "workspaceMove",
    ).move;
    expect(replayed).toEqual({
      operationId: op,
      threadId: a.threadId,
      projectId: f.project.id,
      source: payload.source,
      worktreeId: payload.worktreeId,
      generation: "1",
      branch: "move/first",
      commit: base,
      status: { kind: "preparing" },
    } as never);
    expect(
      await f.callTool(a.attemptId, "moveCheckout", { ...payload, branch: "move/other" }, op, true),
    ).toMatchObject({ kind: "rejected", failure: { kind: "idConflict" } });
    expect(f.read((db) => db.query("SELECT count(*) n FROM managed_worktrees").get())).toEqual({
      n: 1,
    });

    const committing = f.log.items.length;
    await release(f, "targetReady", op);
    const done = await settled(f, a, op, committing);
    const now = target(done);
    expect(done).toEqual({ ...replayed, status: now });
    await f.until("stop", { attempt: a.attemptId }, committing);
    // The session that asked was opened in the source. Its grant ended with the binding.
    for (const [name, body, command] of [
      ["inspectCheckout", { threadId: a.threadId }, id()],
      ["moveCheckout", payload, op],
      ["readCheckoutMove", { threadId: a.threadId, operationId: op }, id()],
    ] as const)
      expect(await f.callTool(a.attemptId, name, body, command, true)).toMatchObject({
        kind: "rejected",
        failure: { kind: "expired" },
      });

    const resumed = await next(f, a.threadId, "continue in the worktree");
    expect(resumed.cwd).toBe(now.path);
    expect(resumed.epoch).toBeGreaterThan(1);
    expect(opens(f, now.path)).toHaveLength(1);
    expect(
      accepted(
        await f.callTool(resumed.attemptId, "readCheckoutMove", {
          threadId: a.threadId,
          operationId: op,
        }),
        "workspaceMove",
      ).move,
    ).toEqual(done);
    // Repeating the command under the new authority returns the same worktree.
    expect(
      accepted(await f.callTool(resumed.attemptId, "moveCheckout", payload, op), "workspaceMove")
        .move,
    ).toEqual(done);
    expect(await inspect(f, resumed)).toEqual({
      kind: "available",
      binding: now.binding,
      path: now.path,
      shared: false,
    });
    const moved = thread(f, a.threadId);
    expect(moved).toMatchObject({
      id: before.a.id,
      projectId: f.project.id,
      worktreeId: payload.worktreeId,
      directory: {
        kind: "managedWorktree",
        worktreeId: payload.worktreeId,
        ownerThreadId: a.threadId,
        generation: "1",
      },
    });
    expect(now.path).toBe(
      join(
        realpathSync.native(f.host),
        "worktrees",
        hashId(f.project.id),
        hashId(payload.worktreeId),
      ),
    );
    expect(git(now.path, "branch", "--show-current")).toBe("move/first");
    expect(git(now.path, "rev-parse", "HEAD")).toBe(base);
    expect(readFileSync(join(now.path, "version.txt"), "utf8")).toBe("first");
    expect(existsSync(join(now.path, "shared.txt"))).toBe(false);
    // B keeps its branch, its files and its path.
    expect(thread(f, b.threadId)).toEqual(before.b);
    expect(await inspect(f, b)).toMatchObject({
      kind: "available",
      binding: before.b.directory,
      path: root,
      shared: false,
    });
    expect(git(root, "branch", "--show-current")).toBe("main");
    expect(readFileSync(join(root, "shared.txt"), "utf8")).toBe("one directory\n");
    expect(registrations(f)).toEqual([root, now.path]);
  }),
  120000,
);

test(
  "2. Two isolated diffs (J-2.6, S-WORK-028)",
  scenario(async (f) => {
    const a = await f.start("first"),
      b = await f.start("other");
    const base = git(f.cwd, "rev-parse", "HEAD");
    const first = await move(f, a, "task/a"),
      second = await move(f, b, "task/b");
    const paths = { a: target(first.move).path, b: target(second.move).path };
    expect(paths.a).not.toBe(paths.b);
    for (const path of [paths.a, paths.b]) expect(git(path, "rev-parse", "HEAD")).toBe(base);
    writeFileSync(join(paths.a, "a"), "only in A\n");
    const read = async (task: Task, worktreeId: string) => {
      const round = f.read((db) => readRound(db, task.roundId));
      expect(round).toMatchObject({ threadId: task.threadId });
      return (await owner(f)).diff(
        v.parse(DiffRequestSchema, { kind: "workingTree", threadId: task.threadId, worktreeId }),
      );
    };
    expect(files(await read(a, first.payload.worktreeId))).toEqual(["a"]);
    expect((await read(b, second.payload.worktreeId)).kind).toBe("empty");
    for (const [task, path] of [
      [a, paths.a],
      [b, paths.b],
    ] as const) {
      const turn = await next(f, task.threadId, "read the checkout");
      expect(turn.cwd).toBe(path);
      expect(await inspect(f, turn)).toMatchObject({ kind: "available", path, shared: false });
    }
    expect(existsSync(join(paths.b, "a"))).toBe(false);
    expect(existsSync(join(f.cwd, "a"))).toBe(false);
  }),
  120000,
);

test(
  "3. Rebuild (S-WORK-040)",
  scenario(async (f) => {
    const root = f.cwd,
      origin = join(root, "..", "origin.git");
    git(join(root, ".."), "init", "--bare", "-b", "main", origin);
    git(root, "remote", "add", "origin", origin);
    git(root, "push", "-u", "origin", "main");
    // Ordinary removal needs a checkout path Git for Windows accepts. A short root keeps it so.
    const short = join(root, "..", "w");
    mkdirSync(short);
    const address = {
      field: "worktreeLocation",
      target: { kind: "environment", environmentId: f.project.environmentId },
      checkout: null,
    };
    const a = await f.start("first");
    const current = accepted(await rpc(f, a.threadId, "settings.read", address), "settingRead");
    accepted(
      await rpc(f, a.threadId, "settings.write", {
        ...address,
        baseVersion: current.readback.fieldVersion,
        change: { kind: "set", value: { kind: "custom", path: realpathSync.native(short) } },
      }),
      "settingSaved",
    );
    const { payload, move: done } = await move(f, a, "task/rebuilt");
    const { path } = target(done);
    expect(path).toBe(
      join(realpathSync.native(short), hashId(f.project.id), hashId(payload.worktreeId)),
    );
    await f.until("stop", { attempt: a.attemptId });
    const watch = await device(f, a.threadId);
    const ended = (roundId: string) =>
      watch.until(
        () =>
          ["finished", "endedEarly"].includes(
            f.read((db) => readRound(db, roundId))?.attempt.phase.kind ?? "",
          ),
        "ended round",
      );
    await ended(a.roundId);
    // Published and idle: the owner can retire the checkout.
    git(path, "push", "-u", "origin", "task/rebuilt");
    const old = git(path, "rev-parse", "HEAD");
    const cleaned = accepted(
      await rpc(f, a.threadId, "worktree.clean", {
        projectId: f.project.id,
        threadId: a.threadId,
        worktreeId: payload.worktreeId,
        generation: "1",
      }),
      "worktreeStatus",
    );
    expect(cleaned.view.status.phase).toMatchObject({ kind: "absent", previousHead: old });
    expect(existsSync(path)).toBe(false);
    git(root, "branch", "-D", "task/rebuilt");
    git(root, "update-ref", "-d", "refs/remotes/origin/task/rebuilt");
    for (const ref of ["refs/heads/task/rebuilt", "refs/remotes/origin/task/rebuilt"])
      expect(() => git(root, "show-ref", "--verify", ref)).toThrow();
    // The project now stands on branch B, whose committed file differs.
    git(root, "checkout", "-b", "B");
    writeFileSync(join(root, "version.txt"), "branch B");
    git(root, "commit", "-am", "B");
    const baseline = git(root, "rev-parse", "HEAD");

    const turn = await next(f, a.threadId, "continue after cleanup");
    expect(turn.cwd).toBe(path);
    expect(readFileSync(join(path, "version.txt"), "utf8")).toBe("branch B");
    expect(git(path, "rev-parse", "HEAD")).toBe(baseline);
    const rebuilt = f.read((db) => readManaged(db, payload.worktreeId));
    expect(rebuilt?.claim).toMatchObject({
      generation: "2",
      phase: {
        kind: "ready",
        origin: {
          kind: "projectHead",
          commit: baseline,
          prior: { kind: "rebuild", previousHead: old, oldFiles: "notRestored" },
        },
      },
    });
    expect(thread(f, a.threadId).directory).toMatchObject({
      kind: "managedWorktree",
      worktreeId: payload.worktreeId,
      generation: "2",
    });
    expect(await inspect(f, turn)).toMatchObject({ kind: "available", path, shared: false });
    // The settled operation still names the generation it moved the thread to.
    expect(await operation(f, a.threadId, done.operationId)).toEqual(done);
  }),
  180000,
);

test(
  "4. Competing moves",
  scenario(async (f) => {
    const a = await f.start("first"),
      b = await f.start("other");
    const root = f.cwd,
      before = thread(f, b.threadId);
    const intents = [request(f, a, "race/one"), request(f, a, "race/two")] as const,
      ids = [id(), id()] as const,
      since = f.log.items.length;
    expect(intents[0].source).toEqual(intents[1].source);
    for (const [index, payload] of intents.entries()) {
      const command = ids[index] ?? id();
      await hold(f, "targetReady", command);
      expect(
        accepted(await f.callTool(a.attemptId, "moveCheckout", payload, command), "workspaceMove")
          .move.status,
      ).toEqual({ kind: "preparing" });
    }
    for (const command of ids) await reached(f, "targetReady", command, since);
    const claims = intents.map((payload) => {
      const claim = f.read((db) => readManaged(db, payload.worktreeId));
      if (!claim) throw Error("Missing target");
      return claim;
    });
    await release(f, "targetReady", ids[0]);
    const won = await settled(f, a, ids[0], since);
    await release(f, "targetReady", ids[1]);
    const lost = await settled(f, a, ids[1], since);
    const winner = target(won);
    expect(winner.path).toBe(claims[0]?.directory.realPath ?? "");
    expect(lost.status).toEqual({ kind: "superseded", binding: winner.binding });
    expect(thread(f, a.threadId).directory).toEqual(winner.binding);
    // Both checkouts stay on disk and registered. Only the winner is the thread's directory.
    for (const [index, claim] of claims.entries()) {
      const path = claim.directory.realPath;
      expect(readFileSync(join(path, "version.txt"), "utf8")).toBe("first");
      expect(git(path, "branch", "--show-current")).toBe(intents[index]?.branch ?? "");
    }
    expect(registrations(f).sort()).toEqual(
      [root, ...claims.map((claim) => claim.directory.realPath)].sort(),
    );
    await f.until("stop", { attempt: a.attemptId }, since);
    const turn = await next(f, a.threadId, "continue with the winner");
    expect(turn.cwd).toBe(winner.path);
    expect(opens(f, claims[1]?.directory.realPath ?? "")).toEqual([]);
    expect(await inspect(f, turn)).toMatchObject({ binding: winner.binding, path: winner.path });
    expect(await operation(f, a.threadId, ids[1])).toEqual(lost);
    expect(thread(f, b.threadId)).toEqual(before);
    expect(await inspect(f, b)).toMatchObject({ kind: "available", path: root });
  }),
  120000,
);

test(
  "5. Failed setup",
  scenario(async (f) => {
    setup(f, [process.execPath, "-e", "process.exit(3)"]);
    const a = await f.start("first");
    const before = thread(f, a.threadId),
      session = f.read((db) => savedBinding({ db } as never, a.threadId));
    const { payload, move: done } = await move(f, a, "task/failing");
    expect(done.status).toEqual({ kind: "failed", reason: "setupFailed" });
    const claim = f.read((db) => readManaged(db, payload.worktreeId));
    expect(claim?.claim.phase).toMatchObject({ kind: "preparing", script: { kind: "failed" } });
    // The thread is where it was, with the session it had, and no session opened in the target.
    expect(thread(f, a.threadId)).toEqual(before);
    expect(f.read((db) => savedBinding({ db } as never, a.threadId))).toEqual(session);
    expect(await inspect(f, a)).toMatchObject({
      kind: "available",
      binding: before.directory,
      path: f.cwd,
    });
    expect(opens(f, claim?.directory.realPath ?? "")).toEqual([]);
    expect(f.log.items.filter((row) => row.event === "stop")).toEqual([]);
    expect(f.read((db) => readRound(db, a.roundId))?.attempt.phase.kind).toBe("working");
  }),
  120000,
);

test(
  "6. Interrupted move",
  scenario(async (f) => {
    const a = await f.start("first"),
      b = await f.start("other");
    const before = thread(f, b.threadId),
      payload = request(f, a, "task/interrupted"),
      op = id(),
      since = f.log.items.length;
    await hold(f, "targetReady", op);
    f.postTool(a.attemptId, "moveCheckout", payload, op);
    await reached(f, "targetReady", op, since);
    expect(thread(f, a.threadId).directory).toMatchObject({ kind: "projectRoot" });
    // The daemon dies with the target ready and the binding not yet replaced.
    const restarted = f.log.items.length;
    await disconnect(f);
    await f.restart(false);
    await reached(f, "settled", op, restarted);
    const done = await operation(f, a.threadId, op);
    const now = target(done);
    expect(done).toMatchObject({
      operationId: op,
      worktreeId: payload.worktreeId,
      generation: "1",
    });
    expect(thread(f, a.threadId).directory).toEqual(now.binding);
    expect(f.read((db) => db.query("SELECT count(*) n FROM managed_worktrees").get())).toEqual({
      n: 1,
    });
    expect(f.read((db) => readManaged(db, payload.worktreeId))?.claim).toMatchObject({
      generation: "1",
      phase: { kind: "ready" },
    });
    expect(registrations(f)).toEqual([f.cwd, now.path]);
    expect(git(now.path, "branch", "--show-current")).toBe("task/interrupted");
    // The source is still B's directory and still takes B's next turn.
    expect(thread(f, b.threadId)).toEqual(before);
    expect(readFileSync(join(f.cwd, "version.txt"), "utf8")).toBe("first");
    const { directoryId, generation } = before.directory;
    const source = await (await owner(f)).diff({
      kind: "workingTree",
      threadId: b.threadId,
      directoryId,
      generation,
    });
    expect(source.kind).toBe("empty");
    // The turn that asked was cut off with the daemon. Its record is no longer a running attempt.
    const affected = f.read((db) => readRound(db, a.roundId))?.attempt.phase;
    console.log("Interrupted turn after restart", affected?.kind);
    expect(affected?.kind).not.toBe("working");
  }),
  180000,
);

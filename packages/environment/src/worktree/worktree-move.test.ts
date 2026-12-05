import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import * as v from "valibot";
import {
  comparePositions,
  listShapeVersion,
  LIST_BRANCH_EXECUTOR_MINOR,
  AttemptIdSchema,
  CommandIdSchema,
  HostInstanceIdSchema,
  NativeSessionIdSchema,
  P256PublicKeySchema,
  PrincipalIdSchema,
  SignedRequestSchema,
  StoredRegistrationSchema,
  WorktreeIdSchema,
  type CommandId,
  type CommandReceipt,
  type RoundId,
  type SignedRequest,
  type ThreadId,
  type WorkspaceMove,
  type WorkspaceMoveRequest,
} from "@kraka/protocol";
import { replaceBinding, savedBinding } from "../executor/executor-bindings";
import { WriterExecutorRegistry } from "../executor/executor-registry";
import { invokeExecutorTool } from "../executor/executor-tools";
import { acceptFirstInput } from "../thread/thread-commands";
import { planListPass } from "../thread/list-pass";
import { registerProject } from "../project/project-register-command";
import { readThread } from "../store/store";
import { openStore } from "../store-features/composition";
import { physicalDirectory } from "../project/project-directory";
import { commitMove, moveExecutorCheckout, moveProgress, unsettledMoves } from "./worktree-move";
import { applyWorktreeEvent } from "./worktree-prepare";
import { readManaged, saveManaged, touchWorktree } from "./worktree-storage";
import { openWriter } from "../store/writer";
import { removeFixtureState } from "../../../../tools/fixtures/shared/replay-process";
import { threadDirectory } from "./thread-directory";

function git(cwd: string, ...args: string[]) {
  const run = Bun.spawnSync(["git", "-C", cwd, ...args], { stdout: "pipe", stderr: "pipe" });
  if (run.exitCode !== 0) throw Error(`git ${args[0]} failed: ${run.stderr.toString()}`);
  return run.stdout.toString().trim();
}
const cmd = () => v.parse(CommandIdSchema, crypto.randomUUID());
const worktree = () => v.parse(WorktreeIdSchema, crypto.randomUUID());

async function fixture() {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "kraka-move-")));
  const lock = await openWriter(
    dir,
    v.parse(HostInstanceIdSchema, crypto.randomUUID()),
    performance.now() + 3000,
  );
  if (lock.kind !== "writer") throw Error(lock.kind);
  let store = openStore(lock.lease);
  const dispose = async () => {
    store.db.close(true);
    lock.close();
    await removeFixtureState(dir);
  };
  try {
    const environmentId = lock.lease.environmentId;
    const owner = { id: v.parse(PrincipalIdSchema, "owner"), environmentId, allows: () => true };
    const root = join(dir, "project");
    mkdirSync(root);
    git(root, "init", "-q", "-b", "main");
    for (const [key, value] of [
      ["core.autocrlf", "false"],
      ["user.name", "Fixture"],
      ["user.email", "fixture@example.invalid"],
    ])
      git(root, "config", key ?? "", value ?? "");
    writeFileSync(join(root, "tracked.txt"), "base\n");
    git(root, "add", "tracked.txt");
    git(root, "commit", "-q", "-m", "base");
    const head = git(root, "rev-parse", "HEAD");
    const project = registerProject({
      transaction: store,
      environmentId,
      actor: owner,
      realPath: root,
      commandId: cmd(),
    });
    if (project.kind !== "accepted" || project.result.kind !== "projectRegistered")
      throw Error("Missing project");
    const { id: projectId, root: projectRoot } = project.result.project;
    if (!projectRoot) throw Error("Missing project root");
    const registration = v.parse(StoredRegistrationSchema, {
      family: "replay",
      instanceId: "replay",
      version: "1",
      enabled: true,
      displayName: "Replay",
      driver: {
        executable: null,
        endpoint: null,
        configurationRoot: null,
        historyRoot: null,
        variables: {},
      },
      credential: null,
      model: { id: "gpt-5.4", options: {} },
      permission: { ceiling: "ask", selected: "ask" },
    });
    await new WriterExecutorRegistry(store).save(registration, null);
    const start = () => {
      const receipt = acceptFirstInput({
        transaction: store,
        verifiedActor: owner,
        commandId: cmd(),
        threadStart: {
          projectId,
          worktreeId: null,
          content: { text: "hello", references: [], attachments: [] },
        },
        selected(id) {
          store.db.run("INSERT INTO round_executors VALUES(?,?,?,?)", [
            id,
            registration.instanceId,
            registration.version,
            JSON.stringify(registration.model),
          ]);
        },
      });
      if (receipt.kind !== "accepted" || receipt.result.kind !== "threadStarted")
        throw Error("Missing thread");
      const started = receipt.result;
      const binding = {
        family: registration.family,
        context: "source-context",
        threadId: started.threadId,
        attemptId: started.attemptId,
        instanceId: registration.instanceId,
        nativeSessionId: v.parse(NativeSessionIdSchema, "native-" + started.threadId),
        epoch: 1,
      };
      if (!replaceBinding(store, null, binding)) throw Error("Missing binding");
      return { ...started, binding, grant: grant(started.threadId, started.roundId) };
    };
    const grant = (threadId: ThreadId, roundId: RoundId) => {
      const binding = savedBinding(store, threadId);
      const opened =
        binding &&
        store.services.executorTools.register({
          binding,
          roundId,
          instanceVersion: registration.version,
          publicKey: v.parse(P256PublicKeySchema, "A".repeat(87)),
          methods: ["inspectCheckout", "moveCheckout", "readCheckoutMove"],
        });
      if (!opened) throw Error("Missing grant");
      return opened;
    };
    type Grant = ReturnType<typeof grant>;
    const call = (
      held: Grant,
      method: SignedRequest["method"],
      payload: unknown,
      commandId: CommandId = cmd(),
      allows: () => boolean = () => true,
    ) =>
      invokeExecutorTool({
        transaction: store,
        grant: held,
        allows,
        request: v.parse(SignedRequestSchema, {
          kind: "signedRequest",
          protocolVersion: { major: 1, minor: 0 },
          environmentId,
          connectionId: "connection",
          challengeId: "challenge",
          challenge: "A".repeat(43),
          signer: { kind: "executor", principalId: held.principal.id, keyId: held.keyId },
          sequence: 1,
          commandId,
          method,
          payload,
          signature: "A".repeat(86),
        }),
      });
    const source = { directoryId: projectRoot.directoryId, generation: projectRoot.generation };
    const request = (threadId: ThreadId, branch: string | null = null): WorkspaceMoveRequest => ({
      threadId,
      source,
      worktreeId: worktree(),
      branch,
    });
    const build = (worktreeId: string, until: "verified" | "ready" | "setupFailed" = "ready") => {
      const m = readManaged(store.db, worktreeId);
      if (!m || m.claim.phase.kind !== "building" || m.claim.phase.origin.kind === "empty")
        throw Error("Missing reserved target");
      const { commit } = m.claim.phase.origin,
        path = m.directory.realPath;
      git(root, "update-ref", `refs/heads/${m.claim.branch}`, commit);
      mkdirSync(path, { recursive: true });
      m.parent = physicalDirectory(dirname(path));
      m.disk = physicalDirectory(path);
      m.branchOwned = true;
      git(root, "worktree", "add", "--no-checkout", "--", path, m.claim.branch);
      m.admin = physicalDirectory(git(path, "rev-parse", "--absolute-git-dir"));
      git(path, "read-tree", commit);
      git(path, "checkout-index", "--all");
      applyWorktreeEvent(m, { kind: "verified" });
      if (until === "ready") applyWorktreeEvent(m, { kind: "skipSetup" });
      if (until === "setupFailed") {
        const attemptId = v.parse(AttemptIdSchema, crypto.randomUUID());
        applyWorktreeEvent(m, { kind: "startSetup", attemptId });
        applyWorktreeEvent(m, { kind: "setupFailed", attemptId, reason: "setup exited 1" });
      }
      saveManaged(store.db, m);
      return m;
    };
    return {
      get store() {
        return store;
      },
      reopen() {
        store.db.close(true);
        store = openStore(lock.lease);
        return store;
      },
      lease: lock.lease,
      dir,
      root,
      head,
      source,
      owner,
      start,
      grant,
      call,
      request,
      build,
      [Symbol.asyncDispose]: dispose,
    };
  } catch (error) {
    await dispose();
    throw error;
  }
}
function moved(receipt: CommandReceipt): WorkspaceMove {
  if (receipt.kind !== "accepted" || receipt.result.kind !== "workspaceMove")
    throw Error("Expected a move, got " + JSON.stringify(receipt));
  return receipt.result.move;
}
const claims = (db: Database) =>
  db.query<{ n: number }, []>("SELECT count(*) n FROM managed_worktrees").get()?.n;

test("retrying a move returns the same binding", async () => {
  await using f = await fixture();
  const a = f.start(),
    payload = f.request(a.threadId),
    id = cmd();
  const first = moved(f.call(a.grant, "thread.moveCheckout", payload, id));
  expect(first).toMatchObject({
    operationId: id,
    threadId: a.threadId,
    source: f.source,
    worktreeId: payload.worktreeId,
    generation: "1",
    branch: "kraka/wt-" + payload.worktreeId.replaceAll("-", ""),
    commit: f.head,
    status: { kind: "preparing" },
  });
  expect(readThread(f.store.db, a.threadId)?.directory).toMatchObject({ kind: "projectRoot" });
  expect(moved(f.call(a.grant, "thread.moveCheckout", payload, id))).toEqual(first);
  expect(claims(f.store.db)).toBe(1);
  for (const changed of [
    { ...payload, branch: "other" },
    { ...payload, source: { ...f.source, generation: "2" } },
    { ...payload, worktreeId: worktree() },
  ])
    expect(f.call(a.grant, "thread.moveCheckout", changed, id)).toMatchObject({
      kind: "rejected",
      failure: { kind: "idConflict" },
    });
  expect(claims(f.store.db)).toBe(1);

  const target = f.build(payload.worktreeId);
  expect(moveProgress(f.store, id)).toMatchObject({ step: "commit" });
  const done = commitMove(f.store, id, "target-context");
  const binding = target.directory.binding;
  expect(done).toMatchObject({
    move: { status: { kind: "moved", binding, path: target.directory.realPath } },
    stop: { attemptId: a.attemptId },
  });
  const thread = readThread(f.store.db, a.threadId);
  expect(thread).toMatchObject({ worktreeId: payload.worktreeId, directory: binding });
  expect(thread && threadDirectory(f.store, thread)).toBe(target.directory.realPath);
  expect(savedBinding(f.store, a.threadId)).toEqual({
    ...a.binding,
    epoch: 2,
    context: "target-context",
  });
  for (const [method, body] of [
    ["thread.moveCheckout", payload],
    ["thread.readCheckoutMove", { threadId: a.threadId, operationId: id }],
    ["thread.inspectCheckout", { threadId: a.threadId }],
  ] as const)
    expect(f.call(a.grant, method, body, method === "thread.moveCheckout" ? id : cmd())).toEqual(
      expect.objectContaining({ kind: "rejected", failure: { kind: "expired" } }),
    );
  const reopened = f.grant(a.threadId, a.roundId);
  const again = moved(f.call(reopened, "thread.moveCheckout", payload, id));
  expect(again).toEqual({
    ...first,
    status: { kind: "moved", binding, path: target.directory.realPath },
  });
  expect(
    moved(f.call(reopened, "thread.readCheckoutMove", { threadId: a.threadId, operationId: id })),
  ).toEqual(again);
  expect(f.call(reopened, "thread.inspectCheckout", { threadId: a.threadId })).toMatchObject({
    result: {
      checkout: { kind: "available", binding, path: target.directory.realPath, shared: false },
    },
  });
  expect(commitMove(f.store, id, "ignored")).toEqual({ move: again, stop: null });
  expect(savedBinding(f.store, a.threadId)?.epoch).toBe(2);
  expect(claims(f.store.db)).toBe(1);
  expect(unsettledMoves(f.store)).toEqual([]);
  const next = {
    ...f.request(a.threadId),
    source: { directoryId: binding.directoryId, generation: binding.generation },
  };
  expect(f.call(reopened, "thread.moveCheckout", next)).toMatchObject({
    kind: "rejected",
    failure: { kind: "invalidState" },
  });
}, 60000);

test("a concurrent move cannot replace a newer binding", async () => {
  await using f = await fixture();
  const a = f.start(),
    first = f.request(a.threadId, "move/first"),
    second = f.request(a.threadId, "move/second"),
    one = cmd(),
    two = cmd();
  moved(f.call(a.grant, "thread.moveCheckout", first, one));
  moved(f.call(a.grant, "thread.moveCheckout", second, two));
  const winner = f.build(first.worktreeId),
    loser = f.build(second.worktreeId);
  expect(commitMove(f.store, one, null)?.move.status.kind).toBe("moved");
  expect(commitMove(f.store, two, null)).toEqual({
    move: expect.objectContaining({
      operationId: two,
      status: { kind: "superseded", binding: winner.directory.binding },
    }),
    stop: null,
  });
  const thread = readThread(f.store.db, a.threadId);
  expect(thread?.directory).toEqual(winner.directory.binding);
  expect(thread && threadDirectory(f.store, thread)).toBe(winner.directory.realPath);
  expect(savedBinding(f.store, a.threadId)?.epoch).toBe(2);
  for (const target of [winner, loser]) {
    expect(readFileSync(join(target.directory.realPath, "tracked.txt"), "utf8")).toBe("base\n");
    expect(readManaged(f.store.db, target.claim.worktreeId)?.claim.phase.kind).toBe("ready");
  }
  expect(git(f.root, "worktree", "list", "--porcelain").match(/^worktree /gm)).toHaveLength(3);

  const b = f.start(),
    later = f.request(b.threadId),
    three = cmd();
  moved(f.call(b.grant, "thread.moveCheckout", later, three));
  f.build(later.worktreeId);
  expect(replaceBinding(f.store, b.binding, { ...b.binding, epoch: 2 })).toBe(true);
  const before = readThread(f.store.db, b.threadId);
  expect(commitMove(f.store, three, null)?.move.status).toEqual({
    kind: "superseded",
    binding: before?.directory ?? null,
  });
  expect(readThread(f.store.db, b.threadId)).toEqual(before);
  expect(savedBinding(f.store, b.threadId)?.epoch).toBe(2);

  const c = f.start(),
    stale = f.request(c.threadId),
    four = cmd();
  moved(f.call(c.grant, "thread.moveCheckout", stale, four));
  f.build(stale.worktreeId);
  const held = readThread(f.store.db, c.threadId);
  if (!held?.directory) throw Error("Missing thread");
  const replaced = { ...held, directory: { ...held.directory, generation: "2" } };
  f.store.db.run("UPDATE threads SET data=? WHERE id=?", [JSON.stringify(replaced), held.id]);
  expect(commitMove(f.store, four, null)?.move.status).toMatchObject({
    kind: "superseded",
    binding: { generation: "2" },
  });
  expect(readThread(f.store.db, c.threadId)?.directory).toMatchObject({
    kind: "projectRoot",
    generation: "2",
  });
  expect(savedBinding(f.store, c.threadId)?.epoch).toBe(1);
}, 60000);

test("moving one thread retains a shared source", async () => {
  await using f = await fixture();
  const a = f.start(),
    b = f.start();
  const shared = (held: ReturnType<typeof f.grant>, threadId: ThreadId) =>
    f.call(held, "thread.inspectCheckout", { threadId });
  for (const thread of [a, b])
    expect(shared(thread.grant, thread.threadId)).toMatchObject({
      result: { checkout: { kind: "available", path: f.root, shared: true } },
    });
  const other = readThread(f.store.db, b.threadId);
  writeFileSync(join(f.root, "untracked.txt"), "shared edit\n");
  const payload = f.request(a.threadId, "move/alone"),
    id = cmd();
  moved(f.call(a.grant, "thread.moveCheckout", payload, id));
  const target = f.build(payload.worktreeId);
  expect(commitMove(f.store, id, null)?.move.status.kind).toBe("moved");
  expect(readThread(f.store.db, b.threadId)).toEqual(other);
  expect(savedBinding(f.store, b.threadId)).toEqual(b.binding);
  expect(shared(b.grant, b.threadId)).toMatchObject({
    result: {
      checkout: { kind: "available", binding: other?.directory, path: f.root, shared: false },
    },
  });
  expect(readFileSync(join(f.root, "untracked.txt"), "utf8")).toBe("shared edit\n");
  expect(existsSync(join(target.directory.realPath, "untracked.txt"))).toBe(false);
  expect(readFileSync(join(target.directory.realPath, "tracked.txt"), "utf8")).toBe("base\n");
  expect(git(target.directory.realPath, "rev-parse", "--abbrev-ref", "HEAD")).toBe("move/alone");
  expect(git(f.root, "rev-parse", "--abbrev-ref", "HEAD")).toBe("main");
}, 60000);

test("a stale attempt cannot start or read a move", async () => {
  await using f = await fixture();
  const a = f.start(),
    b = f.start(),
    payload = f.request(a.threadId),
    id = cmd();
  expect(f.call(a.grant, "thread.moveCheckout", payload, id, () => false)).toMatchObject({
    kind: "rejected",
    failure: { kind: "missingPermission", permission: "workspace.change" },
  });
  expect(f.call(b.grant, "thread.moveCheckout", payload)).toMatchObject({
    kind: "rejected",
    failure: { kind: "notFound" },
  });
  const direct = (attemptId: string, threadId: ThreadId = a.threadId) =>
    moveExecutorCheckout({
      actor: {
        ...f.owner,
        executor: {
          ...a.grant.principal,
          threadId,
          attemptId: v.parse(AttemptIdSchema, attemptId),
        },
      },
      commandId: id,
      transaction: f.store,
      ...payload,
    });
  expect(direct(crypto.randomUUID())).toMatchObject({ failure: { kind: "expired" } });
  expect(direct(a.attemptId, b.threadId)).toMatchObject({ failure: { kind: "notFound" } });
  expect(
    moveExecutorCheckout({ actor: f.owner, commandId: id, transaction: f.store, ...payload }),
  ).toMatchObject({ failure: { kind: "notFound" } });
  expect(claims(f.store.db)).toBe(0);

  const accepted = moved(f.call(a.grant, "thread.moveCheckout", payload, id));
  expect(
    f.call(b.grant, "thread.readCheckoutMove", { threadId: a.threadId, operationId: id }),
  ).toMatchObject({ failure: { kind: "notFound" } });
  expect(
    f.call(b.grant, "thread.readCheckoutMove", { threadId: b.threadId, operationId: id }),
  ).toMatchObject({ failure: { kind: "notFound" } });
  expect(replaceBinding(f.store, a.binding, { ...a.binding, epoch: 2 })).toBe(true);
  for (const [method, body, command] of [
    ["thread.moveCheckout", payload, id],
    ["thread.moveCheckout", f.request(a.threadId), cmd()],
    ["thread.readCheckoutMove", { threadId: a.threadId, operationId: id }, cmd()],
  ] as const)
    expect(f.call(a.grant, method, body, command)).toEqual({
      kind: "rejected",
      commandId: command,
      failure: { kind: "expired" },
    });
  expect(claims(f.store.db)).toBe(1);
  expect(moveProgress(f.store, id)).toMatchObject({ step: "prepare" });
  expect(accepted.status.kind).toBe("preparing");
}, 60000);

test("an interrupted move continues from each saved phase", async () => {
  await using f = await fixture();
  const a = f.start(),
    payload = f.request(a.threadId),
    id = cmd();
  moved(f.call(a.grant, "thread.moveCheckout", payload, id));
  f.reopen();
  expect(unsettledMoves(f.store)).toEqual([id]);
  expect(moveProgress(f.store, id)).toMatchObject({
    step: "prepare",
    claim: {
      claim: { worktreeId: payload.worktreeId, generation: "1", phase: { kind: "building" } },
    },
  });
  f.build(payload.worktreeId, "verified");
  f.reopen();
  expect(moveProgress(f.store, id)).toMatchObject({
    step: "prepare",
    claim: { claim: { phase: { kind: "preparing", script: { kind: "queued" } } } },
  });
  expect(commitMove(f.store, id, null)?.move.status).toEqual({
    kind: "failed",
    reason: "targetUnavailable",
  });
  expect(readThread(f.store.db, a.threadId)?.directory).toMatchObject({ kind: "projectRoot" });

  const b = f.start(),
    ready = f.request(b.threadId),
    held = cmd();
  moved(f.call(b.grant, "thread.moveCheckout", ready, held));
  const target = f.build(ready.worktreeId);
  f.reopen();
  expect(unsettledMoves(f.store)).toEqual([held]);
  expect(moveProgress(f.store, held)).toMatchObject({ step: "commit" });
  expect(commitMove(f.store, held, null)?.move.status).toEqual({
    kind: "moved",
    binding: target.directory.binding,
    path: target.directory.realPath,
  });
  f.reopen();
  expect(unsettledMoves(f.store)).toEqual([]);
  expect(moveProgress(f.store, held)).toMatchObject({
    step: "settled",
    move: { status: { kind: "moved" }, worktreeId: ready.worktreeId, generation: "1" },
  });
  expect(readThread(f.store.db, b.threadId)?.directory).toEqual(target.directory.binding);
  expect(claims(f.store.db)).toBe(2);

  const c = f.start(),
    failing = f.request(c.threadId),
    failed = cmd();
  moved(f.call(c.grant, "thread.moveCheckout", failing, failed));
  f.build(failing.worktreeId, "setupFailed");
  f.reopen();
  expect(moveProgress(f.store, failed)).toMatchObject({
    step: "settled",
    move: { status: { kind: "failed", reason: "setupFailed" } },
  });
  expect(readThread(f.store.db, c.threadId)?.directory).toMatchObject({ kind: "projectRoot" });
  expect(savedBinding(f.store, c.threadId)).toEqual(c.binding);

  const d = f.start(),
    rebuilt = f.request(d.threadId),
    lost = cmd();
  moved(f.call(d.grant, "thread.moveCheckout", rebuilt, lost));
  const claim = f.build(rebuilt.worktreeId);
  claim.claim.generation = "2" as typeof claim.claim.generation;
  saveManaged(f.store.db, claim);
  expect(moveProgress(f.store, lost)).toMatchObject({
    step: "settled",
    move: { generation: "1", status: { kind: "failed", reason: "targetUnavailable" } },
  });
  expect(unsettledMoves(f.store)).toEqual([]);
}, 60000);

test("a claim table limited to one owner per thread is rebuilt in place", async () => {
  await using f = await fixture();
  const a = f.start(),
    payload = f.request(a.threadId);
  moved(f.call(a.grant, "thread.moveCheckout", payload));
  const saved = readManaged(f.store.db, payload.worktreeId);
  f.store.db.close(true);
  const raw = new Database(join(f.lease.stateDirectory, "environment.sqlite"), { strict: true });
  try {
    raw.exec(
      `ALTER TABLE managed_worktrees RENAME TO moved_aside;
CREATE TABLE managed_worktrees(id TEXT PRIMARY KEY,thread TEXT UNIQUE NOT NULL,path TEXT UNIQUE NOT NULL,unfinished INTEGER NOT NULL,data TEXT NOT NULL);
INSERT INTO managed_worktrees SELECT * FROM moved_aside;
DROP TABLE moved_aside;
CREATE INDEX preparing_worktrees ON managed_worktrees(id) WHERE unfinished=1;`,
    );
  } finally {
    raw.close(true);
  }
  const store = f.reopen();
  expect(readManaged(store.db, payload.worktreeId)).toEqual(saved);
  if (!saved) throw Error("Missing claim");
  saveManaged(store.db, {
    ...saved,
    claim: { ...saved.claim, worktreeId: worktree() },
    directory: { ...saved.directory, realPath: saved.directory.realPath + "-second" },
  });
  expect(claims(store.db)).toBe(2);
  expect(
    store.db
      .query<{ name: string }, []>(
        "SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='managed_worktrees' AND name='preparing_worktrees'",
      )
      .get(),
  ).toEqual({ name: "preparing_worktrees" });
}, 60000);

test("the list names a thread's executor and model, and its branch while it works in a managed worktree", async () => {
  await using f = await fixture();
  const a = f.start(),
    b = f.start(),
    scope = { kind: "list" as const, projectId: null };
  const sent = (minor = LIST_BRANCH_EXECUTOR_MINOR) => {
    const plan = planListPass({
      actor: f.owner.id,
      scope,
      knownThreads: [],
      base: null,
      readView: f.store.sync.readList(
        scope,
        "visible",
        f.owner.id,
        () => true,
        () => false,
        listShapeVersion(minor),
      ),
    });
    if (plan.kind !== "pass") throw Error(plan.kind);
    return plan.changes.flatMap((c) => (c.kind === "thread.summary" ? [c.summary] : []));
  };
  const row = (threadId: ThreadId, minor?: number) => {
    const summary = sent(minor).find((s) => s.threadId === threadId);
    if (!summary) throw Error("Missing list row");
    return summary;
  };
  const executor = { instanceId: "replay", model: "gpt-5.4" };
  const started = row(a.threadId);
  expect(started).toMatchObject({ branch: null, executor });
  const payload = f.request(a.threadId, "move/listed"),
    id = cmd();
  moved(f.call(a.grant, "thread.moveCheckout", payload, id));
  f.build(payload.worktreeId);
  expect(commitMove(f.store, id, null)?.move.status.kind).toBe("moved");
  const isolated = row(a.threadId);
  expect(isolated).toMatchObject({ branch: "move/listed", executor });
  expect(comparePositions(isolated.version, started.version)).toBeGreaterThan(0);
  expect(row(b.threadId)).toMatchObject({ branch: null, executor });
  const claim = readManaged(f.store.db, payload.worktreeId);
  if (!claim) throw Error("Missing claim");
  saveManaged(f.store.db, { ...claim, claim: { ...claim.claim, branch: "listed/next" } });
  expect(row(a.threadId).version).toBe(isolated.version);
  touchWorktree(f.store, payload.worktreeId);
  const switched = row(a.threadId);
  expect(switched.branch).toBe("listed/next");
  expect(comparePositions(switched.version, isolated.version)).toBeGreaterThan(0);
  const older = row(a.threadId, LIST_BRANCH_EXECUTOR_MINOR - 1);
  expect(older).toEqual({ ...switched, branch: undefined, executor: undefined });
  expect(older).not.toHaveProperty("branch");
  expect(older).not.toHaveProperty("executor");
  f.store.db.exec("DROP TABLE list_sources; DROP TABLE list_attempts; DROP TABLE list_watermarks;");
  f.reopen();
  expect(row(a.threadId)).toMatchObject({ branch: "listed/next", executor });
  expect(row(b.threadId)).toMatchObject({ branch: null, executor });
}, 60000);

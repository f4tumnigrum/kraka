import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import {
  ChildReceiptSchema,
  ChildTaskIdSchema,
  CommandIdSchema,
  descendantRequestForProtocol,
  ExecutorInstanceIdSchema,
  HostInstanceIdSchema,
  LINK_FACTS_MINOR,
  objectChangeForProtocol,
  NativeSessionIdSchema,
  P256PublicKeySchema,
  PrincipalIdSchema,
  ProjectIdSchema,
  RoundPhaseSchema,
  RoundSchema,
  SignedRequestSchema,
  StoredRegistrationSchema,
  SyncPositionSchema,
  ThreadSchema,
  TodoRequestSchema,
  type AttemptId,
  type CommandId,
  type CommandReceipt,
  type PermissionMode,
  type RoundId,
  type SignedRequest,
  type SyncPosition,
  type ThreadId,
  type TodoRequest,
} from "@kraka/protocol";
import {
  OrdinaryStops,
  WriterExecutorRegistry,
  WriterRecovery,
  acceptFirstInput,
  childChanges,
  delegatedOrigin,
  invokeExecutorTool,
  openStore,
  openWriter,
  prepareChildResultTransfer,
  readRound,
  readThread,
  registerProject,
  renameThread,
  replaceBinding,
  setRoundPhase,
} from "@kraka/environment";
import { cancelOwnedChild, parentAuthority, stopOwnedChildren } from "./child-authority";
import { delegatedWork } from "./delegated-work";
import { childReturnLanes, children as childReturns } from "../writer-features/children";
import { removeFixtureState } from "../../../../tools/fixtures/shared/replay-process";

const cmd = () => v.parse(CommandIdSchema, crypto.randomUUID());
const instance = (id: string) => v.parse(ExecutorInstanceIdSchema, id);
type Launch = Extract<SignedRequest, { method: "thread.launchChildren" }>["payload"];
type Item = Launch["items"][number];

async function fixture() {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "kraka-delegation-")));
  const lock = await openWriter(
    dir,
    v.parse(HostInstanceIdSchema, crypto.randomUUID()),
    performance.now() + 3000,
  );
  if (lock.kind !== "writer") throw Error(lock.kind);
  const store = openStore(lock.lease);
  const dispose = async () => {
    store.db.close(true);
    lock.close();
    await removeFixtureState(dir);
  };
  try {
    const environmentId = lock.lease.environmentId;
    const owner = v.parse(PrincipalIdSchema, "owner");
    const actor = { id: owner, environmentId, allows: () => true };
    const root = join(dir, "project");
    mkdirSync(root);
    const registered = registerProject({
      transaction: store,
      environmentId,
      actor,
      realPath: root,
      commandId: cmd(),
    });
    if (registered.kind !== "accepted" || registered.result.kind !== "projectRegistered")
      throw Error("Missing project");
    const projectId = registered.result.project.id;
    const registration = v.parse(StoredRegistrationSchema, {
      family: "replay",
      instanceId: "primary",
      version: "1",
      enabled: true,
      displayName: "Primary",
      driver: {
        executable: null,
        endpoint: null,
        configurationRoot: null,
        historyRoot: null,
        variables: {},
      },
      credential: null,
      model: { id: "model-a", options: {} },
      permission: { ceiling: "open", selected: "edits" },
    });
    await new WriterExecutorRegistry(store).save(registration, null);
    const defaults = {
      instance: registration.instanceId,
      model: { id: "model-a", options: {} } as NonNullable<Item["model"]>,
    };
    const ceilings = new Map<string, PermissionMode | null>();
    const access = {
      ceiling: (_principal: string, target: { kind: string; threadId?: string }) =>
        target.kind === "thread" && target.threadId && ceilings.has(target.threadId)
          ? (ceilings.get(target.threadId) ?? null)
          : ("open" as const),
    };
    const stops = new OrdinaryStops(store);
    const publicKey = v.parse(
      P256PublicKeySchema,
      Buffer.from(
        await crypto.subtle.exportKey(
          "raw",
          (
            await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
              "sign",
              "verify",
            ])
          ).publicKey,
        ),
      ).toString("base64url"),
    );
    function parent(selected: PermissionMode = "edits") {
      const started = acceptFirstInput({
        transaction: store,
        verifiedActor: actor,
        commandId: cmd(),
        threadStart: {
          projectId,
          worktreeId: null,
          content: { text: "parent", references: [], attachments: [] },
        },
        selected(round) {
          store.db.run("INSERT INTO round_executors VALUES(?,?,?,?)", [
            round,
            registration.instanceId,
            registration.version,
            JSON.stringify(registration.model),
          ]);
        },
      });
      if (started.kind !== "accepted" || started.result.kind !== "threadStarted")
        throw Error("Missing parent");
      return agent(started.result, selected);
    }
    function agent(
      {
        threadId,
        roundId,
        attemptId,
      }: { threadId: ThreadId; roundId: RoundId; attemptId: AttemptId },
      selected: PermissionMode = "edits",
    ) {
      const binding = {
        family: registration.family,
        context: "fixture",
        threadId,
        attemptId,
        instanceId: registration.instanceId,
        nativeSessionId: v.parse(NativeSessionIdSchema, "native-" + threadId),
        epoch: 1,
      };
      if (!replaceBinding(store, null, binding)) throw Error("Missing binding");
      const grant = store.services.executorTools.register({
        binding,
        roundId,
        instanceVersion: registration.version,
        publicKey,
        methods: ["launchChildren", "readChild", "cancelChild"],
      });
      const thread = readThread(store.db, threadId);
      if (!grant || !thread) throw Error("Missing parent grant");
      const handleChild = delegatedWork({
        store,
        access,
        executors: {
          defaultFor: () => defaults.instance,
          choose: (instanceId, _owner, _cwd, model) => ({
            reg: { instanceId, version: registration.version },
            model: model ?? defaults.model,
            snapshot: { permission: { ceiling: "open", selected: "edits" } },
            probe: { declaration: { permission: { modes: ["ask", "edits", "open"] } } },
          }),
        },
        stops,
        owner,
        parent: thread,
        selection: { reg: registration, sessionPermission: { selected } },
        grant,
      });
      const call = (method: SignedRequest["method"], payload: unknown, commandId = cmd()) =>
        invokeExecutorTool({
          transaction: store,
          grant,
          handleChild,
          allows: () => true,
          request: v.parse(SignedRequestSchema, {
            kind: "signedRequest",
            protocolVersion: { major: 1, minor: 0 },
            environmentId,
            connectionId: "connection",
            challengeId: "challenge",
            challenge: "A".repeat(43),
            signer: { kind: "executor", principalId: grant.principal.id, keyId: grant.keyId },
            sequence: 1,
            commandId,
            method,
            payload,
            signature: "A".repeat(86),
          }),
        });
      return {
        threadId,
        roundId,
        attemptId,
        call,
        launch: (items: Item[], mode: Launch["mode"] = "delegate", commandId = cmd()) =>
          call("thread.launchChildren", { threadId, mode, items }, commandId),
        read: (taskId: string) => call("thread.readChild", { threadId, taskId, waitMs: 0 }),
        cancel: (taskId: string) => call("thread.cancelChild", { threadId, taskId }),
      };
    }
    const item = (instruction: string, extra: Partial<Item> = {}): Item => ({
      childCommandId: cmd(),
      projectId,
      instruction,
      checkout: "shared",
      ...extra,
    });
    const count = (table: string) =>
      store.db.query<{ n: number }, []>(`SELECT count(*) AS n FROM ${table}`).get()?.n ?? -1;
    return {
      store,
      stops,
      access,
      environmentId,
      ceilings,
      defaults,
      parent,
      agent,
      owner,
      actor,
      item,
      count,
      child(taskId: string) {
        const row = store.db
          .query<{ data: string }, [string]>("SELECT data FROM delegated_children WHERE task=?")
          .get(taskId);
        return row ? JSON.parse(row.data) : null;
      },
      raise(threadId: ThreadId, requestedMode: PermissionMode) {
        const thread = readThread(store.db, threadId);
        if (!thread) throw Error("Missing child thread");
        store.db.run("UPDATE threads SET data=? WHERE id=?", [
          JSON.stringify(
            v.parse(ThreadSchema, {
              ...thread,
              requestedMode,
              version: String(BigInt(thread.version) + 1n),
            }),
          ),
          threadId,
        ]);
      },
      [Symbol.asyncDispose]: dispose,
    };
  } catch (error) {
    await dispose();
    throw error;
  }
}
function receipts(receipt: CommandReceipt) {
  if (receipt.kind !== "accepted" || receipt.result.kind !== "childrenAccepted")
    throw Error("Expected child receipts, got " + JSON.stringify(receipt));
  return receipt.result.items;
}
function acceptedChild(receipt: v.InferOutput<typeof ChildReceiptSchema> | undefined) {
  if (receipt?.kind !== "accepted") throw Error("Expected an accepted child");
  return receipt;
}
function status(receipt: CommandReceipt) {
  if (receipt.kind !== "accepted" || receipt.result.kind !== "childStatus")
    throw Error("Expected a child status, got " + JSON.stringify(receipt));
  return receipt.result.child;
}

test("a disallowed item creates zero threads for the batch", async () => {
  await using f = await fixture();
  const parent = f.parent("ask");
  const before = ["threads", "child_launches", "delegated_children", "child_launch_plans"].map(
    f.count,
  );
  for (const mode of ["delegate", "topLevel"] as const)
    for (const items of [
      [f.item("fits"), f.item("too wide", { requestedMode: "open" })],
      [f.item("fits"), f.item("foreign", { projectId: v.parse(ProjectIdSchema, "elsewhere") })],
    ]) {
      expect(parent.launch(items, mode)).toMatchObject({ kind: "rejected" });
      expect(
        ["threads", "child_launches", "delegated_children", "child_launch_plans"].map(f.count),
      ).toEqual(before);
    }
  const repeated = f.item("repeated");
  expect(parent.launch([repeated, repeated])).toMatchObject({
    kind: "rejected",
    failure: { kind: "idConflict" },
  });
  expect(f.count("threads")).toBe(before[0] ?? -1);
}, 60000);

test("a retried partial batch keeps each original model and thread", async () => {
  await using f = await fixture();
  const parent = f.parent();
  const explicit = f.item("explicit", {
      instanceId: instance("secondary"),
      model: { id: "model-b", options: { effort: "high" } },
      requestedMode: "ask",
    }),
    refused = f.item("isolated", { checkout: "isolated" }),
    usual = f.item("default");
  const batch = cmd(),
    first = parent.launch([explicit, refused, usual], "delegate", batch),
    original = receipts(first);
  expect(original.map((receipt) => [receipt.kind, receipt.childCommandId])).toEqual([
    ["accepted", explicit.childCommandId],
    ["rejected", refused.childCommandId],
    ["accepted", usual.childCommandId],
  ]);
  expect(
    f.store.db.query("SELECT command,mode,ceiling FROM child_launch_plans ORDER BY position").all(),
  ).toEqual(
    [explicit, refused, usual].map((entry) => ({
      command: entry.childCommandId,
      mode: "delegate",
      ceiling: "edits",
    })),
  );
  const [a, , c] = original;
  expect(f.child(acceptedChild(a).taskId)).toMatchObject({
    instanceId: "secondary",
    model: { id: "model-b", options: { effort: "high" } },
    requestedMode: "ask",
    effectiveMode: "ask",
    parentRoundId: parent.roundId,
  });
  expect(f.child(acceptedChild(c).taskId)).toMatchObject({
    instanceId: "primary",
    model: { id: "model-a", options: {} },
    requestedMode: "edits",
    effectiveMode: "edits",
  });
  expect(readThread(f.store.db, acceptedChild(a).threadId)?.lineage).toEqual({
    kind: "child",
    parentThreadId: parent.threadId,
  });
  expect(String(readRound(f.store.db, acceptedChild(a).roundId)?.place)).toBe("1");

  f.defaults.instance = instance("secondary");
  f.defaults.model = { id: "model-z", options: {} };
  const threads = f.count("threads");
  expect(parent.launch([explicit, refused, usual], "delegate", batch)).toEqual(first);
  const added = f.item("added later"),
    resumed = receipts(parent.launch([usual, added, refused, explicit]));
  expect(resumed.map((receipt) => receipt.childCommandId)).toEqual(
    [usual, added, refused, explicit].map((entry) => entry.childCommandId),
  );
  expect([resumed[0], resumed[2], resumed[3]]).toEqual([c, original[1], a]);
  expect(f.child(acceptedChild(resumed[1]).taskId)).toMatchObject({
    instanceId: "secondary",
    model: { id: "model-z", options: {} },
  });
  expect(f.count("threads")).toBe(threads + 1);
  expect(f.child(acceptedChild(c).taskId)).toMatchObject({
    instanceId: "primary",
    model: { id: "model-a", options: {} },
  });
  expect(receipts(parent.launch([usual], "topLevel"))).toEqual([
    { kind: "rejected", childCommandId: usual.childCommandId, reason: "idConflict" },
  ]);
  expect(parent.launch([{ ...explicit, instruction: "changed" }], "delegate", batch)).toMatchObject(
    { kind: "rejected", failure: { kind: "idConflict" } },
  );
  expect(f.count("threads")).toBe(threads + 1);
}, 60000);

test("an independent root has no parent and cannot be read or cancelled as a child", async () => {
  await using f = await fixture();
  const parent = f.parent();
  const root = acceptedChild(
    receipts(parent.launch([f.item("root", { requestedMode: "ask" })], "topLevel"))[0],
  );
  const thread = readThread(f.store.db, root.threadId);
  expect(thread).toMatchObject({ lineage: { kind: "root" }, requestedMode: "ask" });
  expect(f.count("delegated_children")).toBe(0);
  for (const refusal of [parent.read(root.taskId), parent.cancel(root.taskId)])
    expect(refusal).toMatchObject({ kind: "rejected", failure: { kind: "notFound" } });
  expect(
    stopOwnedChildren({
      store: f.store,
      access: f.access,
      stops: f.stops,
      parent: parent.threadId,
      environmentId: f.environmentId,
    }),
  ).toBe(0);
  expect(readRound(f.store.db, root.roundId)?.attempt.phase).toEqual({
    kind: "filed",
    gate: "eligible",
  });
}, 60000);

test("waiting returns the child approval to the parent without answering it", async () => {
  await using f = await fixture();
  const parent = f.parent(),
    other = f.parent();
  const child = acceptedChild(receipts(parent.launch([f.item("needs approval")]))[0]);
  expect(status(parent.read(child.taskId)).state).toEqual({ kind: "queued" });
  const todo = JSON.stringify({
    id: "approval-1",
    threadId: child.threadId,
    roundId: child.roundId,
    body: { kind: "approval" },
    state: { kind: "open" },
  });
  f.store.db.run("INSERT INTO todo_requests VALUES(?,?,?)", ["approval-1", todo, "{}"]);
  const parentRound = readRound(f.store.db, parent.roundId);
  expect(JSON.parse(JSON.stringify(status(parent.read(child.taskId))))).toEqual({
    taskId: child.taskId,
    childCommandId: child.childCommandId,
    threadId: child.threadId,
    state: { kind: "waitingApproval", roundId: child.roundId, requestId: "approval-1" },
  });
  expect(f.store.db.query("SELECT data FROM todo_requests WHERE id='approval-1'").get()).toEqual({
    data: todo,
  });
  expect(readRound(f.store.db, parent.roundId)).toEqual(parentRound);
  for (const refusal of [other.read(child.taskId), other.cancel(child.taskId)])
    expect(refusal).toMatchObject({ kind: "rejected", failure: { kind: "notFound" } });
  expect(status(parent.read(child.taskId)).state.kind).toBe("waitingApproval");
  expect(f.count("round_stops")).toBe(0);
}, 60000);

test("a completed result wins over a late cancel", async () => {
  await using f = await fixture();
  const parent = f.parent();
  const [done, raised, sibling] = receipts(
    parent.launch([f.item("finishes"), f.item("raised later"), f.item("still queued")]),
  ).map(acceptedChild);
  if (!done || !raised || !sibling) throw Error("Missing children");
  const completed = {
    ...f.child(done.taskId),
    state: { kind: "completed" as const, result: "the result" },
  };
  const prepared = prepareChildResultTransfer(completed);
  if (prepared.kind !== "ok") throw Error("Missing transfer");
  const returns = f.store.services.childTransfers;
  expect(await returns.settle(completed, prepared.value)).toBe("stored");
  const returned = await returns.returnToParent(prepared.value.id);
  expect(returned).toMatchObject({ version: "2", state: { kind: "returned" } });

  const late = parent.cancel(done.taskId);
  expect(status(late).state).toEqual({ kind: "completed", result: "the result" });
  expect(await returns.readTransfer(prepared.value.id)).toEqual(returned);
  expect(f.child(done.taskId)).toEqual(completed);
  expect(await returns.settle(completed, prepared.value)).toBe("unchanged");

  f.raise(raised.threadId, "open");
  const refused = parent.cancel(raised.taskId);
  expect(refused).toEqual({
    kind: "rejected",
    commandId: refused.commandId,
    failure: {
      kind: "missingPermission",
      permission: "thread.send",
      target: { kind: "thread", threadId: raised.threadId },
    },
  });
  expect(status(parent.read(raised.taskId)).state).toEqual({ kind: "queued" });

  expect(
    stopOwnedChildren({
      store: f.store,
      access: f.access,
      stops: f.stops,
      parent: parent.threadId,
      environmentId: f.environmentId,
    }),
  ).toBe(1);
  expect(status(parent.read(sibling.taskId)).state).toEqual({ kind: "cancelled" });
  expect(status(parent.read(raised.taskId)).state).toEqual({ kind: "queued" });
  expect(status(parent.read(done.taskId)).state).toEqual({
    kind: "completed",
    result: "the result",
  });
  expect(f.count("round_stops")).toBe(0);
  expect(f.count("parent_result_messages")).toBe(1);

  const fresh = acceptedChild(receipts(parent.launch([f.item("after the grant changed")]))[0]);
  f.ceilings.set(parent.threadId, null);
  expect(parent.cancel(fresh.taskId)).toMatchObject({
    kind: "rejected",
    failure: { kind: "missingPermission" },
  });
  expect(readRound(f.store.db, fresh.roundId)?.attempt.phase.kind).toBe("filed");
}, 60000);

test("pending results recover at most eight at once", async () => {
  const recovery = new WriterRecovery();
  const ids = Array.from({ length: 21 }, (_, index) => "transfer-" + index);
  let running = 0,
    most = 0;
  const done: string[] = [];
  const gate = Promise.withResolvers<void>();
  const transfers = {
    pending: () => ids,
    async returnToParent(id: string) {
      most = Math.max(most, ++running);
      await gate.promise;
      running--;
      if (id === "transfer-3") throw Error("unverifiable row");
      done.push(id);
    },
  };
  const original = console.error;
  const reported: unknown[] = [];
  console.error = (...args: unknown[]) => void reported.push(args[1]);
  try {
    childReturns.register({
      store: { services: { childTransfers: transfers }, recovery } as never,
      replay: false,
      inspections: new Map(),
      resume: () => {},
      schedule: () => {},
      access: null as never,
      executors: null as never,
      replayModel: null,
    });
    const finished = recovery.run();
    await Bun.sleep(0);
    expect(running).toBe(childReturnLanes);
    gate.resolve();
    await finished;
  } finally {
    console.error = original;
  }
  expect(most).toBe(8);
  expect(done).toHaveLength(20);
  expect(reported).toEqual(["transfer-3"]);
}, 60000);

type Fixture = Awaited<ReturnType<typeof fixture>>;
function watching(
  f: Fixture,
  threadId: ThreadId,
  canRead: (thread: ThreadId) => boolean = () => true,
) {
  let after: SyncPosition | null = null;
  return () => {
    const changes = childChanges({
      store: f.store,
      threadId,
      after,
      canRead,
      canAnswer: (request) => request.body.kind === "approval",
    });
    after = v.parse(SyncPositionSchema, String(BigInt(f.store.sync.nextPosition()) - 1n));
    return {
      overviews: changes.flatMap((change) =>
        change.kind === "child.overview" ? [change.overview] : [],
      ),
      requests: changes.flatMap((change) =>
        change.kind === "descendant.request" ? [change.request] : [],
      ),
    };
  };
}
function ask(
  f: Fixture,
  child: { threadId: ThreadId; roundId: RoundId },
  id: string,
  kind: "approval" | "secret" = "approval",
  binding: object = {},
) {
  const todo = v.parse(TodoRequestSchema, {
    id,
    threadId: child.threadId,
    roundId: child.roundId,
    body: kind === "approval" ? { kind, tool: "command", choices: [] } : { kind, slot: "token" },
    state: {
      kind: "open",
      route: {
        kind: "live",
        subject: kind,
        sessionId: "native",
        requestId: `native-${id}`,
        fallback: { kind: "expire" },
      },
    },
    version: "1",
  });
  f.store.db.transaction(() => {
    f.store.db.run("INSERT INTO todo_requests VALUES(?,?,?)", [
      id,
      JSON.stringify(todo),
      JSON.stringify(binding),
    ]);
    f.store.sync.record([{ objectType: "todoRequest", value: todo }]);
  })();
  return todo;
}
function expire(f: Fixture, todo: TodoRequest) {
  f.store.db.transaction(() =>
    f.store.services.todos.save(todo, { kind: "expired", reason: "settled" }),
  )();
}
function phase(f: Fixture, roundId: RoundId, next: unknown) {
  const round = readRound(f.store.db, roundId);
  if (!round) throw Error("Missing round");
  return setRoundPhase(f.store, round, v.parse(RoundPhaseSchema, next));
}
const root = { sessionId: "native", id: "root", beganAt: 50 };

test("a parent thread carries one overview for each delegated child and follows it through its life", async () => {
  await using f = await fixture();
  const parent = f.parent(),
    other = f.parent();
  const long = "x".repeat(4500);
  const [first, second] = receipts(
    parent.launch([f.item("review the notes", { requestedMode: "ask" }), f.item(long)]),
  ).map(acceptedChild);
  if (!first || !second) throw Error("Missing children");
  const read = watching(f, parent.threadId);
  const opened = read();
  expect(opened.requests).toEqual([]);
  expect(opened.overviews.map((item) => item.taskId)).toEqual([first.taskId, second.taskId]);
  const [queued, cut] = opened.overviews;
  if (!queued || !cut) throw Error("Missing overviews");
  expect(queued).toEqual({
    taskId: first.taskId,
    parentThreadId: parent.threadId,
    parentRoundId: parent.roundId,
    childThreadId: first.threadId,
    title: "review the notes",
    instruction: "review the notes",
    state: { kind: "queued" },
    activity: { kind: "working", roundId: first.roundId },
    instanceId: f.defaults.instance,
    model: { id: "model-a", options: {} },
    effectiveMode: "ask",
    checkout: "shared",
    startedAt: null,
    endedAt: null,
    deletedAt: null,
    createdPosition: queued.createdPosition,
    version: queued.version,
  });
  expect(cut.instruction).toBe("x".repeat(4000));
  expect(cut.effectiveMode).toBe("edits");
  expect(BigInt(cut.createdPosition) > BigInt(queued.createdPosition)).toBe(true);
  expect(read()).toEqual({ overviews: [], requests: [] });
  expect(watching(f, other.threadId)()).toEqual({ overviews: [], requests: [] });
  expect(watching(f, parent.threadId, () => false)()).toEqual({ overviews: [], requests: [] });

  phase(f, first.roundId, { kind: "working", root, receipt: null });
  const [working, ...rest] = read().overviews;
  expect(rest).toEqual([]);
  expect(working).toMatchObject({
    taskId: first.taskId,
    state: { kind: "working" },
    activity: { kind: "working", roundId: first.roundId },
    startedAt: 50,
    endedAt: null,
  });
  expect(BigInt(working?.version ?? 0) > BigInt(queued.version)).toBe(true);

  const todo = ask(f, first, "approval-1");
  const waiting = read();
  expect(waiting.overviews).toMatchObject([
    {
      taskId: first.taskId,
      state: { kind: "waitingApproval", roundId: first.roundId, requestId: "approval-1" },
      activity: { kind: "waiting", roundId: first.roundId, requestId: "approval-1" },
    },
  ]);
  expect(waiting.requests).toEqual([
    {
      ancestorThreadId: parent.threadId,
      childTaskId: first.taskId,
      threadId: first.threadId,
      title: "review the notes",
      answerable: true,
      request: todo,
    },
  ]);
  expect(readRound(f.store.db, parent.roundId)?.attempt.phase.kind).toBe("filed");
  expect(
    f.store.db
      .query("SELECT 1 FROM sync_rows WHERE source=? AND key LIKE '%todoRequest%'")
      .all(parent.threadId),
  ).toEqual([]);

  renameThread({
    actor: f.actor,
    commandId: cmd(),
    transaction: f.store,
    threadId: first.threadId,
    title: "Notes review",
  });
  const renamed = read();
  expect(renamed.overviews).toMatchObject([{ taskId: first.taskId, title: "Notes review" }]);
  expect(renamed.requests).toMatchObject([{ title: "Notes review", request: { id: todo.id } }]);

  expire(f, todo);
  const settled = read();
  expect(settled.overviews).toMatchObject([
    { state: { kind: "working" }, activity: { kind: "working", roundId: first.roundId } },
  ]);
  expect(settled.requests).toMatchObject([
    {
      threadId: first.threadId,
      answerable: false,
      request: { id: todo.id, version: "2", state: { kind: "expired" } },
    },
  ]);
  expect(watching(f, parent.threadId)().requests).toEqual([]);

  const completed = {
    ...f.child(first.taskId),
    state: { kind: "completed" as const, result: "the result" },
  };
  const prepared = prepareChildResultTransfer(completed);
  if (prepared.kind !== "ok") throw Error("Missing transfer");
  expect(
    await f.store.services.childTransfers.settle(completed, prepared.value, () =>
      phase(f, first.roundId, {
        kind: "finished",
        root,
        receipt: null,
        endedAt: 90,
        captureId: "capture",
      }),
    ),
  ).toBe("stored");
  expect(read().overviews).toMatchObject([
    {
      taskId: first.taskId,
      state: { kind: "completed", result: "the result" },
      activity: { kind: "idle" },
      startedAt: 50,
      endedAt: 90,
    },
  ]);

  const later = v.parse(RoundSchema, {
    id: crypto.randomUUID(),
    threadId: first.threadId,
    messageId: crypto.randomUUID(),
    place: "2",
    version: "1",
    attempt: {
      attemptId: crypto.randomUUID(),
      deliveryId: crypto.randomUUID(),
      phase: { kind: "filed", gate: "eligible" },
    },
  });
  f.store.db.transaction(() => {
    f.store.sync.record([{ objectType: "round", value: later }]);
    f.store.db.run("INSERT INTO rounds VALUES(?,?,'person')", [later.id, JSON.stringify(later)]);
  })();
  expect(read().overviews).toMatchObject([
    {
      taskId: first.taskId,
      state: { kind: "completed", result: "the result" },
      activity: { kind: "working", roundId: later.id },
    },
  ]);
  phase(f, later.id, { kind: "notDelivered", reason: "dropped", lateReceipt: null });
  expect(read().overviews).toMatchObject([{ taskId: first.taskId, activity: { kind: "idle" } }]);

  expect(status(parent.cancel(second.taskId)).state).toEqual({ kind: "cancelled" });
  expect(read().overviews).toMatchObject([
    {
      taskId: second.taskId,
      state: { kind: "cancelled" },
      activity: { kind: "idle" },
      startedAt: null,
      endedAt: null,
    },
  ]);
  const whole = watching(f, parent.threadId)().overviews;
  expect(whole.map((item) => [item.taskId, item.state.kind])).toEqual([
    [first.taskId, "completed"],
    [second.taskId, "cancelled"],
  ]);
}, 60000);

test("the open requests of every delegated descendant reach each ancestor and no other thread", async () => {
  await using f = await fixture();
  const parent = f.parent();
  const [child, sibling] = receipts(parent.launch([f.item("child"), f.item("sibling")])).map(
    acceptedChild,
  );
  if (!child || !sibling) throw Error("Missing children");
  const attemptId = readRound(f.store.db, child.roundId)?.attempt.attemptId;
  if (!attemptId) throw Error("Missing child attempt");
  const inner = f.agent({ threadId: child.threadId, roundId: child.roundId, attemptId });
  const grandchild = acceptedChild(receipts(inner.launch([f.item("grandchild")]))[0]);
  const fromParent = watching(f, parent.threadId),
    fromChild = watching(f, child.threadId),
    fromSibling = watching(f, sibling.threadId),
    blind = watching(f, parent.threadId, (thread) => thread !== grandchild.threadId);
  expect(fromParent().overviews.map((item) => item.taskId)).toEqual([child.taskId, sibling.taskId]);
  expect(fromChild().overviews.map((item) => item.taskId)).toEqual([grandchild.taskId]);
  expect(blind().overviews).toHaveLength(2);
  fromSibling();

  const deep = ask(f, grandchild, "deep-approval");
  const siblingAttempt = readRound(f.store.db, sibling.roundId)?.attempt.attemptId;
  const projectId = readThread(f.store.db, sibling.threadId)?.projectId;
  if (!siblingAttempt || !projectId) throw Error("Missing sibling facts");
  const secret = ask(f, sibling, "sibling-secret", "secret", {
    instanceId: "primary",
    attemptId: siblingAttempt,
  });
  const seen = fromParent();
  expect(seen.overviews.map((item) => item.taskId)).toEqual([sibling.taskId]);
  expect(seen.requests).toEqual([
    {
      ancestorThreadId: parent.threadId,
      childTaskId: sibling.taskId,
      threadId: sibling.threadId,
      title: "sibling",
      answerable: false,
      request: secret,
      answerTarget: {
        projectId,
        attemptId: siblingAttempt,
        instanceId: v.parse(ExecutorInstanceIdSchema, "primary"),
      },
    },
    {
      ancestorThreadId: parent.threadId,
      childTaskId: child.taskId,
      threadId: grandchild.threadId,
      title: "grandchild",
      answerable: true,
      request: deep,
    },
  ]);
  const [held] = seen.requests;
  if (!held) throw Error("Missing the sibling request");
  expect(descendantRequestForProtocol(held, LINK_FACTS_MINOR)).toBe(held);
  expect(descendantRequestForProtocol(held, LINK_FACTS_MINOR - 1)).not.toHaveProperty(
    "answerTarget",
  );
  expect(
    objectChangeForProtocol({ kind: "descendant.request", request: held }, LINK_FACTS_MINOR - 1),
  ).toEqual({ kind: "descendant.request", request: { ...held, answerTarget: undefined } });
  expect(fromChild().requests).toEqual([
    {
      ancestorThreadId: child.threadId,
      childTaskId: grandchild.taskId,
      threadId: grandchild.threadId,
      title: "grandchild",
      answerable: true,
      request: deep,
    },
  ]);
  expect(fromSibling()).toEqual({ overviews: [], requests: [] });
  expect(blind().requests.map((item) => item.request.id)).toEqual([secret.id]);

  expire(f, deep);
  expect(fromParent().requests).toMatchObject([
    { threadId: grandchild.threadId, request: { id: deep.id, state: { kind: "expired" } } },
  ]);
  expect(watching(f, parent.threadId)().requests.map((item) => item.request.id)).toEqual([
    secret.id,
  ]);
}, 60000);

test("a person cancels one delegated child from its parent and leaves the others alone", async () => {
  await using f = await fixture();
  const parent = f.parent(),
    other = f.parent();
  const [one, two] = receipts(parent.launch([f.item("one"), f.item("two")])).map(acceptedChild);
  if (!one || !two) throw Error("Missing children");
  const cancel = (threadId: ThreadId, taskId: string) =>
    cancelOwnedChild({
      store: f.store,
      stops: f.stops,
      parent: threadId,
      taskId: v.parse(ChildTaskIdSchema, taskId),
      commandId: cmd(),
      actor: f.actor,
      authority: (record) => parentAuthority(f.store, f.access, record),
    });
  expect(cancel(other.threadId, one.taskId)).toMatchObject({
    kind: "rejected",
    failure: { kind: "notFound" },
  });
  f.ceilings.set(parent.threadId, "ask");
  expect(cancel(parent.threadId, one.taskId)).toMatchObject({
    kind: "rejected",
    failure: {
      kind: "missingPermission",
      permission: "thread.send",
      target: { kind: "thread", threadId: one.threadId },
    },
  });
  f.ceilings.delete(parent.threadId);
  expect(cancel(parent.threadId, one.taskId)).toMatchObject({
    kind: "childStatus",
    child: { taskId: one.taskId, threadId: one.threadId, state: { kind: "cancelled" } },
  });
  expect(cancel(parent.threadId, one.taskId)).toMatchObject({
    kind: "childStatus",
    child: { state: { kind: "cancelled" } },
  });
  expect(status(parent.read(two.taskId)).state).toEqual({ kind: "queued" });
  expect(readRound(f.store.db, parent.roundId)?.attempt.phase).toEqual({
    kind: "filed",
    gate: "eligible",
  });
  expect(f.count("round_stops")).toBe(0);
}, 60000);

test("a delegated child thread names its task, its parent round and its permission ceiling", async () => {
  await using f = await fixture();
  const parent = f.parent();
  const child = acceptedChild(
    receipts(parent.launch([f.item("child", { requestedMode: "ask" })]))[0],
  );
  const top = acceptedChild(receipts(parent.launch([f.item("top")], "topLevel"))[0]);
  const thread = readThread(f.store.db, child.threadId);
  const independent = readThread(f.store.db, top.threadId);
  const own = readThread(f.store.db, parent.threadId);
  if (!thread || !independent || !own) throw Error("Missing threads");
  expect(delegatedOrigin(f.store, thread).lineage).toEqual({
    kind: "child",
    parentThreadId: parent.threadId,
    taskId: child.taskId,
    parentRoundId: parent.roundId,
    effectiveMode: "ask",
  });
  expect(readThread(f.store.db, child.threadId)).toEqual(thread);
  expect(delegatedOrigin(f.store, independent)).toBe(independent);
  expect(delegatedOrigin(f.store, own)).toBe(own);
}, 60000);

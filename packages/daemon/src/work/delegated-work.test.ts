import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import {
  ChildReceiptSchema,
  CommandIdSchema,
  ExecutorInstanceIdSchema,
  HostInstanceIdSchema,
  NativeSessionIdSchema,
  P256PublicKeySchema,
  PrincipalIdSchema,
  ProjectIdSchema,
  SignedRequestSchema,
  StoredRegistrationSchema,
  ThreadSchema,
  type CommandId,
  type CommandReceipt,
  type PermissionMode,
  type SignedRequest,
  type ThreadId,
} from "@kraka/protocol";
import {
  OrdinaryStops,
  WriterExecutorRegistry,
  WriterRecovery,
  acceptFirstInput,
  invokeExecutorTool,
  openStore,
  openWriter,
  prepareChildResultTransfer,
  readRound,
  readThread,
  registerProject,
  replaceBinding,
} from "@kraka/environment";
import { stopOwnedChildren } from "./child-authority";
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
    // The live registry and the access store are replaced by the values each case sets.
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
      const { threadId, roundId, attemptId } = started.result;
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
      item,
      count,
      child(taskId: string) {
        const row = store.db
          .query<{ data: string }, [string]>("SELECT data FROM delegated_children WHERE task=?")
          .get(taskId);
        return row ? JSON.parse(row.data) : null;
      },
      /** Stands in for the owner raising the mode of a thread the owner can already reach. */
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
  // The fixture project is not a Git checkout, so its isolated item is refused at acceptance.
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
  // A later batch resumes only the command that has no outcome yet.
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
  // The same child command cannot become an independent root, and a changed item is refused.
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
  // A real task ID held by another parent names nothing there.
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

  // The owner raises one child above the parent after launch. Its genuine task ID stops nothing.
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

  // Stopping the parent reaches only the sibling it may still act on.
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

  // A parent that lost its own right to send stops nothing either.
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
    // Only the pending list and the return are read from the store here.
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

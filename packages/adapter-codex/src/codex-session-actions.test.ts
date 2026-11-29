import { expect, test } from "bun:test";
import * as v from "valibot";
import {
  AttemptIdSchema,
  CAPABILITY_IDS,
  ContextOperationSchema,
  DeliveryIdSchema,
  ExecutorInstanceIdSchema,
  NativeRootTurnIdSchema,
  NativeSessionIdSchema,
  ThreadIdSchema,
  type ContextOperation,
  type ContextOperationObservation,
} from "@kraka/protocol";
import { transitionContextOperation } from "@kraka/environment";
import { CodexSessionHandle } from "./adapter";
import { CODEX_UNAVAILABLE } from "./discovery";
import { notification } from "./native";
import { forkCodex, revertCodex } from "./session-actions";
import type { CodexConnection } from "./stdio";
import {
  codexPolicy,
  compactionWatch,
  observeCompaction,
  policyRequestIssued,
  policySelected,
  policyTurnStarted,
  translateCodexFrame,
  translateCompactionFrame,
  type CodexTurnState,
} from "./translate";

const id = (text: string) => v.parse(NativeRootTurnIdSchema, text);
const session = v.parse(NativeSessionIdSchema, "thread-source"),
  attemptId = v.parse(AttemptIdSchema, "attempt"),
  threadId = v.parse(ThreadIdSchema, "host-thread"),
  delivery = v.parse(DeliveryIdSchema, "compact-delivery");
const policy = {
  approvalsReviewer: "user",
  approvalPolicy: "untrusted",
  sandbox: { type: "readOnly", networkAccess: false },
} as const;

/** An in-memory app-server history that counts every write by method and target. */
function nativeThreads(turns: readonly string[], pageSize = 1) {
  const threads = new Map<string, { turns: { id: string; status: string }[]; from?: string }>([
    [session, { turns: turns.map((t) => ({ id: t, status: "completed" })) }],
  ]);
  const calls: { method: string; threadId: string; target?: string }[] = [];
  let made = 0,
    holdReply: Promise<void> | null = null;
  const notices: ((method: string, params: unknown) => void)[] = [];
  const rpc = {
    clock: () => Date.now(),
    onNotice: () => {},
    onRequest: () => false,
    onLost: () => {},
    hold(until: Promise<void>) {
      holdReply = until;
    },
    emit(method: string, params: unknown) {
      for (const notice of notices) notice(method, params);
    },
    async request(method: string, raw: object) {
      const p = v.parse(v.record(v.string(), v.unknown()), raw);
      const thread = threads.get(String(p.threadId));
      if (!thread) throw Error("Unknown native thread");
      const view = (key: string) => ({
        id: key,
        ephemeral: false,
        forkedFromId: threads.get(key)?.from ?? null,
        turns: threads.get(key)?.turns ?? [],
      });
      if (method === "thread/read") return { thread: view(String(p.threadId)) };
      if (method === "thread/turns/list") {
        const start = p.cursor == null ? 0 : Number(p.cursor);
        calls.push({ method, threadId: String(p.threadId) });
        return {
          data: thread.turns.slice(start, start + pageSize),
          nextCursor: start + pageSize < thread.turns.length ? String(start + pageSize) : null,
        };
      }
      calls.push({
        method,
        threadId: String(p.threadId),
        ...(p.lastTurnId || p.beforeTurnId
          ? { target: String(p.lastTurnId ?? p.beforeTurnId) }
          : {}),
      });
      if (method === "thread/fork") {
        const at = thread.turns.findIndex((t) => t.id === p.lastTurnId);
        const child = `thread-child-${++made}`;
        threads.set(child, { turns: thread.turns.slice(0, at + 1), from: String(p.threadId) });
        return { thread: view(child) };
      }
      if (method === "thread/revert") {
        const at = thread.turns.findIndex((t) => t.id === p.beforeTurnId);
        thread.turns.splice(at);
        return { thread: view(String(p.threadId)) };
      }
      if (method === "thread/compact/start") {
        await holdReply;
        return {};
      }
      throw Error("Unexpected native method " + method);
    },
  };
  function handle(on = session, epoch = 1) {
    const h = new CodexSessionHandle(
      rpc as unknown as CodexConnection,
      { family: "codex", instanceId: v.parse(ExecutorInstanceIdSchema, "codex-test") },
      v.parse(NativeSessionIdSchema, on),
      epoch,
      attemptId,
      [],
      policy,
      Object.fromEntries(CAPABILITY_IDS.map((key) => [key, { kind: "native" }])) as never,
    );
    const notice = rpc.onNotice as unknown as (
      method: string,
      params: unknown,
      ordinal: number,
      observedAt: number | null,
    ) => void;
    let ordinal = 100;
    notices.push((method, params) => notice(method, params, ++ordinal, Date.now()));
    return h;
  }
  const ids = (key: string) => threads.get(key)?.turns.map((t) => t.id) ?? [];
  const writes = () => calls.filter((c) => c.method !== "thread/turns/list");
  return { rpc, handle, ids, calls, writes, threads };
}
const turn = (key: string, status = "completed", thread: string = session) => ({
  threadId: thread,
  turn: {
    id: key,
    rootTurnId: key,
    status,
    startedAt: 1767225601,
    completedAt: status === "inProgress" ? null : 1767225603,
  },
});
const compaction = (key: string, turnId: string, thread: string = session) => ({
  threadId: thread,
  turnId,
  item: { type: "contextCompaction", id: key },
});
function frame(method: string, params: unknown) {
  const parsed = notification(method, params, []);
  if (!parsed) throw Error("Missing native frame " + method);
  return parsed;
}

test("The selected turn is included in the fork.", async () => {
  const native = nativeThreads(["turn-1", "turn-2", "turn-3"]);
  const source = native.handle();
  const child = await forkCodex(source, id("turn-2"), true);
  expect(native.ids(child)).toEqual(["turn-1", "turn-2"]);
  expect(native.threads.get(child)?.from).toBe(session);
  expect(native.ids(session)).toEqual(["turn-1", "turn-2", "turn-3"]);
  expect(native.writes()).toEqual([{ method: "thread/fork", threadId: session, target: "turn-2" }]);

  // The child has no host round for the inherited first turn, so only its second turn is named.
  const target = native.handle(child);
  const rewound = await revertCodex(target, [id("turn-2")], 0, false, () => true, true);
  expect(rewound).toEqual({ outcome: "succeeded", boundary: id("turn-2"), wrote: true });
  expect(native.ids(child)).toEqual(["turn-1"]);
  expect(native.ids(session)).toEqual(["turn-1", "turn-2", "turn-3"]);
  expect(native.writes().at(-1)).toEqual({
    method: "thread/revert",
    threadId: child,
    target: "turn-2",
  });
  // A repeat finds the suffix already gone and writes nothing.
  expect(await revertCodex(target, [id("turn-2")], 0, false, () => true, true)).toMatchObject({
    outcome: "succeeded",
    wrote: false,
  });
  expect(native.writes()).toHaveLength(2);

  // An absent, repeated or still running boundary is refused before any native write.
  await expect(forkCodex(source, id("turn-9"), true)).rejects.toThrow("not an ended turn");
  expect(native.calls.filter((c) => c.method === "thread/turns/list").length).toBeGreaterThan(0);
  const repeated = nativeThreads(["turn-1", "turn-2", "turn-2"]);
  await expect(forkCodex(repeated.handle(), id("turn-2"), true)).rejects.toThrow("Ambiguous");
  expect(
    await revertCodex(repeated.handle(), [id("turn-2")], 0, false, () => true, true),
  ).toMatchObject({ outcome: "failed", wrote: false });
  const transient = nativeThreads(["turn-1", "turn-2"]);
  const view = transient.rpc.request;
  transient.rpc.request = async (method, raw) => {
    const reply = await view(method, raw);
    return method === "thread/read" && "thread" in reply
      ? { thread: { ...reply.thread, ephemeral: true } }
      : reply;
  };
  expect(
    await revertCodex(transient.handle(), [id("turn-2")], 0, false, () => true, true),
  ).toMatchObject({ outcome: "failed", wrote: false });
  expect(
    await revertCodex(native.handle(), [id("turn-3")], 0, false, () => false, true),
  ).toMatchObject({ outcome: "failed", wrote: false });
  expect(repeated.writes()).toHaveLength(0);
  expect(transient.writes()).toHaveLength(0);
  expect(native.ids(session)).toEqual(["turn-1", "turn-2", "turn-3"]);
}, 30000);

test("A compact receipt cannot finish the business turn.", async () => {
  const business = id("turn-business"),
    maintenance = id("turn-maintenance");
  let state: CodexTurnState = {
    sessionId: session,
    root: business,
    attemptId,
    deliveryId: v.parse(DeliveryIdSchema, "input-delivery"),
    startedAt: null,
    received: false,
    ended: false,
    finals: new Set(),
    tools: new Set(),
    terminal: null,
  };
  const binding = { nativeSessionId: session, epoch: 1 };
  let watch = compactionWatch(binding, delivery);
  const kinds: string[] = [];
  function feed(method: string, params: unknown) {
    const native = frame(method, params);
    const round = translateCodexFrame(native, state, 1);
    state = round.state;
    kinds.push(...round.events.map((e) => e.kind));
    const compact = translateCompactionFrame(native, watch, binding, business);
    watch = compact.watch;
    return compact.outcome.kind;
  }
  expect(feed("turn/started", turn(business, "inProgress"))).toBe("pending");
  expect(feed("turn/started", turn(maintenance, "inProgress"))).toBe("pending");
  expect(feed("item/started", compaction("compaction-1", maintenance))).toBe("pending");
  // A compaction inside the business root, or another maintenance turn, is not this delivery.
  expect(feed("item/completed", compaction("compaction-auto", business))).toBe("pending");
  expect(feed("item/completed", compaction("compaction-other", "turn-other"))).toBe("pending");
  expect(feed("turn/completed", turn("turn-other"))).toBe("pending");
  // The item is released before its turn end. Neither fact settles anything alone.
  expect(feed("item/completed", compaction("compaction-1", maintenance))).toBe("pending");
  expect(state).toMatchObject({ ended: false, terminal: null });
  expect(feed("turn/completed", turn(maintenance))).toBe("completed");
  expect(state).toMatchObject({ ended: false, terminal: null });
  expect(kinds).toEqual(["roundStarted"]);
  expect(feed("turn/completed", turn(business))).toBe("completed");
  expect(kinds).toEqual(["roundStarted", "roundEnded"]);

  // The turn end alone leaves the result unknown. A changed binding never reaches the old operation.
  const alone = translateCompactionFrame(
    frame("turn/completed", turn(maintenance)),
    translateCompactionFrame(
      frame("item/started", compaction("compaction-1", maintenance)),
      compactionWatch(binding, delivery),
      binding,
      business,
    ).watch,
    binding,
    business,
  );
  expect(alone.outcome).toEqual({ kind: "unknown" });
  expect(
    translateCompactionFrame(
      frame("item/completed", compaction("compaction-1", maintenance)),
      alone.watch,
      { ...binding, epoch: 2 },
      business,
    ),
  ).toEqual({ watch: alone.watch, outcome: { kind: "isolated" } });
  expect(
    observeCompaction({
      ...watch,
      binding: { issued: binding, observed: { ...binding, nativeSessionId: session, epoch: 2 } },
    }),
  ).toEqual({ kind: "isolated" });

  // On the handle the empty reply is acceptance. Instructions are refused before any write.
  const native = nativeThreads(["turn-1"]);
  const handle = native.handle();
  expect(await handle.compact(delivery, threadId, "keep the plan")).toMatchObject({
    kind: "rejected",
    reason: "unsupported",
  });
  expect(native.writes()).toHaveLength(0);
  const reply = Promise.withResolvers<void>();
  native.rpc.hold(reply.promise);
  const invoked = handle.compact(delivery, threadId, null);
  // Both terminal facts overtake the reply and still pair with this delivery.
  native.rpc.emit("item/started", compaction("compaction-1", maintenance));
  native.rpc.emit("item/completed", compaction("compaction-1", maintenance));
  native.rpc.emit("turn/completed", turn(maintenance));
  reply.resolve();
  expect(await invoked).toMatchObject({
    kind: "ok",
    value: {
      kind: "contextOperation",
      result: { deliveryId: delivery, threadId, state: { kind: "completed", summary: null } },
    },
  });
  expect(await handle.compact(delivery, threadId, null)).toEqual(await invoked);
  expect(native.writes()).toEqual([{ method: "thread/compact/start", threadId: session }]);
}, 30000);

test("A pending tool keeps its reviewer.", () => {
  let state = policyRequestIssued(codexPolicy("ask"), "request-old");
  const queued = policySelected(state, "edits", { turnActive: true, reviewerUpdate: false });
  expect(queued.effectiveAt).toBe("nextTurn");
  state = policyRequestIssued(queued.state, "request-same-turn");
  // An ordinary change waits for the next turn, so this turn's later tool still has the old mode.
  expect([...state.requests]).toEqual([
    ["request-old", "ask"],
    ["request-same-turn", "ask"],
  ]);
  const next = policyTurnStarted(state);
  expect(next.applied).toBe("edits");
  state = policyRequestIssued(next.state, "request-next-turn");
  expect(state.requests.get("request-old")).toBe("ask");
  expect(state.requests.get("request-next-turn")).toBe("edits");
  expect(policyTurnStarted(state).applied).toBeNull();

  // A verified reviewer update reaches the remaining steps only. The issued request is unchanged.
  const reviewer = policySelected(policyRequestIssued(codexPolicy("ask"), "request-old"), "open", {
    turnActive: true,
    reviewerUpdate: true,
  });
  expect(reviewer.effectiveAt).toBe("nextTool");
  const later = policyRequestIssued(reviewer.state, "request-later");
  expect([...later.requests]).toEqual([
    ["request-old", "ask"],
    ["request-later", "open"],
  ]);
  expect(
    policySelected(codexPolicy("ask"), "open", { turnActive: false, reviewerUpdate: true })
      .effectiveAt,
  ).toBe("nextTurn");

  const handle = nativeThreads(["turn-1"]).handle();
  handle.policyState = policyRequestIssued(handle.policyState, "request-old");
  expect(handle.selectPermission("edits")).toBe("nextTurn");
  expect(handle.policyState).toMatchObject({ effective: "ask", queued: "edits" });
  expect(handle.policyState.requests.get("request-old")).toBe("ask");
  expect(handle.events.map((e) => e.payload)).toEqual([
    {
      kind: "permissionApplied",
      attemptId,
      effectiveAt: "nextTurn",
      toolId: null,
      mode: "edits",
      enforcement: "native",
    },
  ]);
}, 30000);

test("Late evidence settles only the original operation.", async () => {
  const fresh = v.parse(NativeSessionIdSchema, "thread-fresh");
  const start = (action: "compact" | "clear", deliveryId: string): ContextOperation =>
    v.parse(ContextOperationSchema, {
      action,
      threadId,
      deliveryId,
      version: "1",
      state: { kind: "accepted", acceptedAt: 1000 },
    });
  const apply = (current: ContextOperation, observation: ContextOperationObservation) => {
    const next = transitionContextOperation(current, observation);
    if (next.kind !== "ok") throw Error(next.reason);
    return next.value;
  };
  const refused = (current: ContextOperation, observation: ContextOperationObservation) => {
    const next = transitionContextOperation(current, observation);
    return next.kind === "rejected" ? next.reason : "accepted";
  };

  // Compact: the adapter loses the item proof, reports unknown, then pairs the late facts.
  const native = nativeThreads(["turn-1"]);
  const handle = native.handle();
  const maintenance = id("turn-maintenance");
  const invoked = await handle.compact(delivery, threadId, null);
  if (invoked.kind !== "ok") throw Error("Compact was not accepted");
  let compact = apply(start("compact", delivery), invoked.value.result);
  expect(compact.version).toBe("1");
  const reports = () =>
    handle.events.flatMap((e) => (e.payload.kind === "contextOperation" ? [e.payload.result] : []));
  native.rpc.emit("turn/started", turn(maintenance, "inProgress"));
  native.rpc.emit("item/started", compaction("compaction-1", maintenance));
  native.rpc.emit("turn/completed", turn(maintenance));
  expect(reports().map((r) => r.state.kind)).toEqual(["unknown"]);
  compact = apply(compact, reports()[0]!);
  expect(compact).toMatchObject({ version: "2", state: { kind: "unknown", acceptedAt: 1000 } });
  native.rpc.emit("item/completed", compaction("compaction-1", maintenance));
  native.rpc.emit("turn/completed", turn(maintenance));
  native.rpc.emit("item/completed", compaction("compaction-1", maintenance));
  expect(reports().map((r) => r.state.kind)).toEqual([
    "unknown",
    "completed",
    "completed",
    "completed",
  ]);
  for (const report of reports().slice(1)) compact = apply(compact, report);
  expect(compact).toMatchObject({
    deliveryId: delivery,
    version: "3",
    state: { kind: "completed", acceptedAt: 1000, summary: null, firstKeptEntryId: null },
  });
  expect(native.writes()).toEqual([{ method: "thread/compact/start", threadId: session }]);
  const done = compact.state;
  if (done.kind !== "completed") throw Error("Compact did not complete");
  const completed = {
    action: "compact",
    threadId,
    deliveryId: delivery,
    state: { kind: "completed", completedAt: done.completedAt, summary: null },
  } as const;
  expect(
    refused(compact, {
      ...completed,
      state: { ...completed.state, summary: "another summary", firstKeptEntryId: null },
    }),
  ).toBe("idConflict");
  expect(
    refused(compact, {
      ...completed,
      state: { kind: "failed", failedAt: done.completedAt, reason: "operationRejected" },
    }),
  ).toBe("idConflict");
  for (const foreign of [
    { threadId: v.parse(ThreadIdSchema, "foreign-thread") },
    { deliveryId: v.parse(DeliveryIdSchema, "foreign-delivery") },
  ])
    expect(
      refused(compact, {
        ...completed,
        ...foreign,
        state: { ...completed.state, firstKeptEntryId: null },
      }),
    ).toBe("wrongDelivery");
  expect(
    apply(compact, { ...completed, state: { ...completed.state, firstKeptEntryId: null } }),
  ).toBe(compact);

  // Clear: a late fresh session completes the same delivery. Another ID or a failure conflicts.
  const clearDelivery = v.parse(DeliveryIdSchema, "clear-delivery");
  const observed = (state: Extract<ContextOperationObservation, { action: "clear" }>["state"]) =>
    ({ action: "clear", threadId, deliveryId: clearDelivery, state }) as const;
  let clear = apply(
    start("clear", clearDelivery),
    observed({ kind: "unknown", observedAt: 2000 }),
  );
  expect(clear.version).toBe("2");
  const success = observed({ kind: "completed", completedAt: 3000, nativeSessionId: fresh });
  clear = apply(clear, success);
  expect(clear).toMatchObject({
    deliveryId: clearDelivery,
    version: "3",
    state: { kind: "completed", acceptedAt: 1000, nativeSessionId: fresh },
  });
  expect(apply(clear, success)).toBe(clear);
  expect(
    refused(
      clear,
      observed({
        kind: "completed",
        completedAt: 3000,
        nativeSessionId: v.parse(NativeSessionIdSchema, "thread-other"),
      }),
    ),
  ).toBe("idConflict");
  expect(
    refused(clear, observed({ kind: "failed", failedAt: 3000, reason: "operationRejected" })),
  ).toBe("idConflict");
  expect(refused(clear, { ...success, threadId: v.parse(ThreadIdSchema, "foreign-thread") })).toBe(
    "wrongDelivery",
  );
  expect(refused(clear, { ...completed, deliveryId: clearDelivery })).toBe("wrongDelivery");
  expect(clear).toMatchObject({ version: "3", state: { nativeSessionId: fresh } });

  // A confirmed failure after unknown is terminal for its own delivery too.
  const failure = observed({ kind: "failed", failedAt: 3000, reason: "operationRejected" });
  const failed = apply(
    apply(start("clear", clearDelivery), observed({ kind: "unknown", observedAt: 2000 })),
    failure,
  );
  expect(failed).toMatchObject({
    version: "3",
    state: { kind: "failed", acceptedAt: 1000, reason: "operationRejected" },
  });
  expect(apply(failed, failure)).toBe(failed);
  expect(refused(failed, success)).toBe("idConflict");
  expect(
    refused(
      start("clear", clearDelivery),
      observed({ kind: "completed", completedAt: 999, nativeSessionId: fresh }),
    ),
  ).toBe("invalidState");
}, 30000);

test("Every one of the 46 rows has its own reason when it is unavailable.", () => {
  expect(Object.keys(CODEX_UNAVAILABLE)).toEqual([...CAPABILITY_IDS]);
  expect(CAPABILITY_IDS).toHaveLength(46);
  for (const reason of Object.values(CODEX_UNAVAILABLE)) expect(reason.length).toBeGreaterThan(20);
  expect(CODEX_UNAVAILABLE.declareTerms).toContain("terms are not verified");
}, 30000);

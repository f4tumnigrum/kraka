import { afterAll, beforeAll, expect, test } from "bun:test";
import { generateKeyPairSync, verify } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import {
  AttachmentReferenceSchema,
  AttemptIdSchema,
  CAPABILITY_IDS,
  ContextOperationSchema,
  DeliveryIdSchema,
  MessageIdSchema,
  NativeItemIdSchema,
  NativeRootTurnIdSchema,
  NativeSessionIdSchema,
  ThreadIdSchema,
  canonicalJson,
  type ContextOperation,
  type ContextOperationObservation,
} from "@kraka/protocol";
import {
  SessionBindings,
  transitionContextOperation,
  type AdapterAttachment,
  type AdapterCallResult,
  type AdapterEventPayload,
} from "@kraka/environment";
import { buildPiPeer, piBranches, piFixture, seedPiBranches } from "../../../tools/fixtures/pi-rpc";
import { original, tid, withTransitionStore } from "../../../tools/fixtures/transition-store";
import { selectHistoryBoundary } from "./history-boundary";
import { joinPiCompaction } from "./translate";

let dir: string, exe: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "pi-session-actions-"));
  exe = await buildPiPeer(dir);
}, 60_000);
afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
}, 30_000);
type Fixture = Awaited<ReturnType<typeof piFixture>>;
type Opened = Awaited<ReturnType<Fixture["open"]>>;
const delivery = () => v.parse(DeliveryIdSchema, crypto.randomUUID());
const attempt = () => v.parse(AttemptIdSchema, crypto.randomUUID());
const item = (id: string) => v.parse(NativeItemIdSchema, id);
const thread = v.parse(ThreadIdSchema, "thread-pi");
function ok<T>(result: AdapterCallResult<T>) {
  if (result.kind !== "ok") throw Error(JSON.stringify(result));
  return result.value;
}
/** Reads this handle's events up to the first one of a kind. */
async function until<K extends AdapterEventPayload["kind"]>(opened: Opened, kind: K) {
  for (;;) {
    const event = await opened.events.next();
    if (event.done) throw Error(`Pi stream ended before ${kind}`);
    const payload = event.value.payload;
    if (payload.kind === kind) return payload as Extract<AdapterEventPayload, { kind: K }>;
  }
}
async function drain(f: Fixture, opened: Opened) {
  await f.adapter.close(opened.session, "finished");
  const kinds: string[] = [];
  for (;;) {
    const event = await opened.events.next();
    if (event.done) return kinds;
    kinds.push(event.value.payload.kind);
  }
}
const frames = async (f: Fixture, type: string) =>
  (await f.rows()).flatMap((row) => {
    const read = v.safeParse(
      v.object({ event: v.literal("frameRead"), frame: v.looseObject({ type: v.string() }) }),
      row,
    );
    return read.success && read.output.frame.type === type ? [read.output.frame] : [];
  });
const history = (f: Fixture, h: Opened) =>
  f.adapter
    .invoke(h.session, f.permit("readHistory"), {
      kind: "nativeAction",
      capability: "readHistory",
      action: "readHistory",
      deliveryId: delivery(),
      target: null,
    })
    .then((result) => {
      const value = ok(result);
      if (value.kind !== "history") throw Error(JSON.stringify(value));
      return value;
    });
const compact = (
  f: Fixture,
  h: Opened,
  deliveryId = delivery(),
  instructions: string | null = null,
) =>
  f.adapter
    .invoke(h.session, f.permit("compactContext"), {
      kind: "service",
      capability: "compactContext",
      deliveryId,
      request: { kind: "compact", threadId: thread, instructions },
    })
    .then(ok);
const clear = (f: Fixture, h: Opened, deliveryId = delivery()) =>
  f.adapter
    .invoke(h.session, f.permit("clearSession"), {
      kind: "nativeAction",
      capability: "clearSession",
      action: "clear",
      deliveryId,
      target: null,
      threadId: thread,
    })
    .then(ok);
async function turn(h: Opened, text: string, target = h.attemptId) {
  ok(await h.prompt(text, target));
  return until(h, "roundEnded");
}
const branched = piBranches;
const seed = (f: Fixture) => seedPiBranches(f.sessionDirectory, f.cwd);
const roots = ["r1", "r2", "r3"].map((id) => v.parse(NativeRootTurnIdSchema, id));
const rewind = (f: Fixture, h: Opened, receipts: (string | null)[]) =>
  f.adapter
    .invoke(h.session, f.permit("rollbackRounds"), {
      kind: "rewind",
      capability: "rollbackRounds",
      deliveryId: delivery(),
      roots,
      keep: 1,
      inspectOnly: false,
      receipts: receipts.map((id) => (id === null ? null : item(id))),
    })
    .then(ok);

test("A side branch cannot become the rewind target.", async () => {
  const f = await piFixture(exe, "forkRead");
  try {
    const source = seed(f);
    const tree = v.parse(v.object({ leafId: NativeItemIdSchema, entries: v.array(v.any()) }), {
      leafId: "a3",
      entries: branched,
    });
    const select = (targetEntryId: string, inclusion: "before" | "through", next?: string | null) =>
      selectHistoryBoundary({
        sessionFile: source.file,
        leafId: tree.leafId,
        targetEntryId: item(targetEntryId),
        inclusion,
        ...(next !== undefined && { nextEntryId: next === null ? null : item(next) }),
        tree,
      });
    expect(select("u2", "before")).toMatchObject({ kind: "fork", entryId: "u2", parentId: "a1" });
    expect(select("u2", "through", "u3")).toMatchObject({ kind: "fork", entryId: "u3" });
    expect(select("u2", "through")).toMatchObject({ kind: "fork", entryId: "u3", parentId: "a2" });
    expect(select("u3", "through", null)).toMatchObject({ kind: "clone", leafId: "a3" });
    // x1 was appended after u2, but it is not an ancestor of the selected leaf.
    expect(select("x1", "before")).toMatchObject({ kind: "unsupported" });
    expect(select("u2", "through", "x1")).toMatchObject({ kind: "unsupported" });
    expect(select("a2", "before")).toMatchObject({ kind: "unsupported" });

    const before = readFileSync(source.file, "utf8");
    const h = await f.open(v.parse(NativeSessionIdSchema, source.file));
    expect(h.session.nativeSessionId).toBe(v.parse(NativeSessionIdSchema, source.id));
    expect((await history(f, h)).rows).toMatchObject(
      ["u1", "a1", "u2", "a2", "u3", "a3"].map((id) => ({ id })),
    );
    const rewinding = rewind(f, h, ["u1", "u2", "u3"]);
    // The fork names the first removed user entry on the selected leaf.
    expect(await f.wait("forkRead", 1)).toMatchObject({
      entry: "u2",
      leaf: "a3",
      session: source.id,
      file: source.file,
    });
    f.release("forkRead");
    const done = await rewinding;
    if (done.kind !== "rewind" || !done.nativeSessionId) throw Error(JSON.stringify(done));
    expect(done.outcome).toBe("succeeded");
    expect(done.nativeSessionId).not.toBe(h.session.nativeSessionId);
    expect(await until(h, "nativeActionCompleted")).toMatchObject({
      action: "rollback",
      result: "completed",
    });
    // The handle that branched no longer speaks for the source session.
    expect(await h.prompt("turn late")).toMatchObject({ kind: "rejected", reason: "invalidState" });
    await f.adapter.close(h.session, "finished");
    // The substitute kept the original file and both of its branches.
    expect(readFileSync(source.file, "utf8")).toBe(before);
    const forked = await f.open(done.nativeSessionId);
    expect((await history(f, forked)).rows).toMatchObject([{ id: "u1" }, { id: "a1" }]);
    await f.adapter.close(forked.session, "finished");

    // An entry of the side branch is refused before any native write.
    const again = await f.open(v.parse(NativeSessionIdSchema, source.file));
    expect(await rewind(f, again, ["u1", "x1", "u3"])).toEqual({
      kind: "rewind",
      outcome: "failed",
    });
    expect(await rewind(f, again, ["u1", null, "u3"])).toEqual({
      kind: "rewind",
      outcome: "failed",
    });
    expect((await history(f, again)).rows).toHaveLength(6);
    expect(await frames(f, "fork")).toMatchObject([{ entryId: "u2" }]);
    expect(readFileSync(source.file, "utf8")).toBe(before);
  } finally {
    await f.close();
  }
}, 60_000);

test("A compact event and response describe one summary.", async () => {
  const f = await piFixture(exe, ["compactEvent", "compactReply"], { commandTimeout: 1500 });
  const jade = {
    kind: "completed",
    summary: "The ribbon color is jade.",
    firstKeptEntryId: "face0001",
  };
  try {
    // The manual end event first, then the reply.
    const first = await f.open();
    await turn(first, "turn The ribbon is jade.");
    const one = delivery();
    const eventFirst = compact(f, first, one, "Retain the agreed ribbon color.");
    await Promise.all([f.wait("compactEvent", 1), f.wait("compactReply", 1)]);
    f.release("compactEvent");
    await f.wait("compactEventWritten", 1);
    f.release("compactReply");
    expect((await eventFirst).result).toMatchObject({
      action: "compact",
      threadId: thread,
      deliveryId: one,
      state: jade,
    });
    expect(await frames(f, "compact")).toMatchObject([
      { customInstructions: "Retain the agreed ribbon color." },
    ]);
    expect(await drain(f, first)).not.toContain("contextOperation");

    // The reply first, then the event. The event adds no second summary.
    const second = await f.open();
    const two = delivery();
    const replyFirst = compact(f, second, two);
    await Promise.all([f.wait("compactEvent", 2), f.wait("compactReply", 2)]);
    f.release("compactReply");
    expect((await replyFirst).result).toMatchObject({ deliveryId: two, state: jade });
    f.release("compactEvent");
    await f.wait("compactEventWritten", 2);
    // A later reply on the same pipe proves the event frames were read.
    expect((await history(f, second)).rows).toMatchObject([{ type: "compaction" }]);
    expect(await drain(f, second)).not.toContain("contextOperation");
    expect((await frames(f, "compact")).at(-1)).not.toHaveProperty("customInstructions");

    // An automatic compaction ends while the manual reply is lost. It cannot claim the delivery.
    const third = await f.open();
    const three = delivery();
    const contested = compact(f, third, three);
    await Promise.all([f.wait("compactEvent", 3), f.wait("compactReply", 3)]);
    f.release("compactEvent", { automatic: true });
    await f.wait("compactEventWritten", 3);
    f.release("compactReply", { drop: true });
    expect((await contested).result).toMatchObject({
      deliveryId: three,
      state: { kind: "unknown" },
    });
    expect(await drain(f, third)).not.toContain("contextOperation");
    expect(await frames(f, "compact")).toHaveLength(3);

    // The pure join: either order gives the same summary, and a stored entry alone proves nothing.
    const result = { summary: "The ribbon color is jade.", firstKeptEntryId: "face0001" };
    const automatic = { summary: "An automatic summary.", firstKeptEntryId: "auto0001" };
    expect(joinPiCompaction({ reply: result, event: null, stored: null }, 5)).toMatchObject(jade);
    expect(joinPiCompaction({ reply: null, event: result, stored: null }, 5)).toBeNull();
    expect(joinPiCompaction({ reply: null, event: result, stored: [result] }, 5)).toMatchObject(
      jade,
    );
    expect(joinPiCompaction({ reply: null, event: null, stored: [result] }, 5)).toBeNull();
    expect(joinPiCompaction({ reply: null, event: automatic, stored: [result] }, 5)).toBeNull();
    expect(
      joinPiCompaction({ reply: result, event: automatic, stored: [result] }, 5),
    ).toMatchObject(jade);
    expect(
      joinPiCompaction({ reply: result, event: automatic, stored: [automatic] }, 5),
    ).toBeNull();
    expect(joinPiCompaction({ reply: null, event: "aborted", stored: [] }, 5)).toMatchObject({
      kind: "failed",
      reason: "aborted",
    });
  } finally {
    await f.close();
  }
}, 60_000);

test("A cancelled reset keeps the current native session.", async () => {
  const f = await piFixture(exe, "newSession");
  try {
    const h = await f.open();
    await turn(h, "turn Kept answer.");
    const resetting = clear(f, h);
    await f.wait("newSession", 1);
    f.release("newSession", { cancelled: true });
    expect((await resetting).result).toMatchObject({
      action: "clear",
      threadId: thread,
      state: { kind: "failed", reason: "cancelled" },
    });
    // The same handle still reads the same conversation.
    expect((await history(f, h)).rows).toMatchObject([{ role: "user" }, { role: "assistant" }]);
    expect((await f.rows()).filter((row) => row.event === "sessionSwitched")).toEqual([]);

    // An uncancelled reset is proved on the same child: another ID and no messages.
    const fresh = clear(f, h);
    await f.wait("newSession", 1, f.signals.items.length);
    f.release("newSession");
    const proved = (await fresh).result;
    if (proved.state.kind !== "completed") throw Error(JSON.stringify(proved));
    expect(proved.state.nativeSessionId).not.toBe(h.session.nativeSessionId);
    const kinds = await drain(f, h);
    expect(kinds).not.toContain("contextOperation");
    expect(kinds).not.toContain("nativeActionCompleted");
    const emptied = await f.open(proved.state.nativeSessionId);
    expect((await history(f, emptied)).rows).toEqual([]);

    // The conditional swap fails when the thread's binding moved. Nothing fresh is recorded.
    await withTransitionStore(async (store) => {
      const bindings = new SessionBindings(store, "alpha-context");
      const next = {
        ...original,
        epoch: original.epoch + 1,
        attemptId: attempt(),
        nativeSessionId: proved.state.kind === "completed" ? proved.state.nativeSessionId : null,
      };
      expect(await bindings.replace({ ...original, attemptId: attempt() }, next)).toBe(false);
      expect(await bindings.current(tid)).toEqual(original);
      expect(await bindings.history(tid)).toEqual([original]);
      expect(store.db.query("SELECT 1 FROM session_fresh_context").all()).toEqual([]);
    });
  } finally {
    await f.close();
  }
}, 60_000);

test("Late evidence settles only the original operation.", async () => {
  const accepted = (action: "compact" | "clear", deliveryId: string): ContextOperation =>
    v.parse(ContextOperationSchema, {
      action,
      threadId: thread,
      deliveryId,
      version: "1",
      state: { kind: "accepted", acceptedAt: Date.now() - 1 },
    });
  function merge(current: ContextOperation, observation: ContextOperationObservation) {
    const next = transitionContextOperation(current, observation);
    if (next.kind !== "ok") throw Error(JSON.stringify(next));
    return next.value;
  }
  /** The rejected updates leave the terminal record as it was. */
  function settled(terminal: ContextOperation, conflicting: ContextOperationObservation[]) {
    expect(String(terminal.version)).toBe("3");
    for (const observation of conflicting)
      expect(transitionContextOperation(terminal, observation)).toMatchObject({
        kind: "rejected",
        reason: "idConflict",
      });
    const foreign = { ...conflicting[0], threadId: v.parse(ThreadIdSchema, "another-thread") };
    const stray = { ...conflicting[0], deliveryId: delivery() };
    for (const observation of [foreign, stray])
      expect(
        transitionContextOperation(
          terminal,
          v.parse(
            v.custom<ContextOperationObservation>(() => true),
            observation,
          ),
        ),
      ).toEqual({ kind: "rejected", reason: "wrongDelivery" });
  }
  const f = await piFixture(exe, ["compactEvent", "compactReply", "newSession"], {
    commandTimeout: 1500,
  });
  try {
    // Compact: the reply is late, so the first answer is unknown.
    const h = await f.open();
    await turn(h, "turn The ribbon is jade.");
    const one = delivery();
    let operation = accepted("compact", one);
    const first = (await compact(f, h, one)).result;
    expect(first.state.kind).toBe("unknown");
    operation = merge(operation, first);
    expect(operation).toMatchObject({ version: "2", state: { kind: "unknown" } });
    expect(await frames(f, "compact")).toHaveLength(1);
    // The reply arrives twice. The stored summary entry proves it and the handle reports it once.
    f.release("compactReply", { times: 2 });
    const late = await until(h, "contextOperation");
    const completed = merge(operation, late.result);
    expect(completed).toMatchObject({
      deliveryId: one,
      version: "3",
      state: {
        kind: "completed",
        acceptedAt: operation.state.acceptedAt,
        summary: "The ribbon color is jade.",
        firstKeptEntryId: "face0001",
      },
    });
    expect(merge(completed, late.result)).toBe(completed);
    const at = Date.now() + 60_000;
    settled(completed, [
      {
        action: "compact",
        threadId: thread,
        deliveryId: one,
        state: { kind: "completed", completedAt: at, summary: "Another.", firstKeptEntryId: null },
      },
      {
        action: "compact",
        threadId: thread,
        deliveryId: one,
        state: { kind: "failed", failedAt: at, reason: "aborted" },
      },
    ]);
    f.release("compactEvent");
    await f.wait("compactEventWritten", 1);
    expect(
      (await history(f, h)).rows.filter((row) => JSON.stringify(row).includes("compaction")),
    ).toHaveLength(1);
    // Nothing was sent a second time.
    expect(await frames(f, "compact")).toHaveLength(1);

    // Clear: the reset is still pending at the deadline, then succeeds.
    const two = delivery();
    let reset = accepted("clear", two);
    const pending = (await clear(f, h, two)).result;
    expect(pending.state.kind).toBe("unknown");
    reset = merge(reset, pending);
    expect(reset).toMatchObject({ version: "2", state: { kind: "unknown" } });
    await f.wait("newSession", 1);
    f.release("newSession");
    const proof = await until(h, "contextOperation");
    const cleared = merge(reset, proof.result);
    if (cleared.action !== "clear" || cleared.state.kind !== "completed")
      throw Error(JSON.stringify(cleared));
    expect(cleared).toMatchObject({
      deliveryId: two,
      version: "3",
      state: { acceptedAt: reset.state.acceptedAt },
    });
    expect(cleared.state.nativeSessionId).not.toBe(h.session.nativeSessionId);
    expect(merge(cleared, proof.result)).toBe(cleared);
    settled(cleared, [
      {
        action: "clear",
        threadId: thread,
        deliveryId: two,
        state: {
          kind: "completed",
          completedAt: at,
          nativeSessionId: v.parse(NativeSessionIdSchema, crypto.randomUUID()),
        },
      },
      {
        action: "clear",
        threadId: thread,
        deliveryId: two,
        state: { kind: "failed", failedAt: at, reason: "cancelled" },
      },
    ]);
    expect(await frames(f, "new_session")).toHaveLength(1);
    await f.adapter.close(h.session, "finished");

    // Clear: the late reply is a confirmed cancellation.
    const other = await f.open();
    await turn(other, "turn Another answer.");
    const three = delivery();
    let refused = accepted("clear", three);
    refused = merge(refused, (await clear(f, other, three)).result);
    expect(refused).toMatchObject({ version: "2", state: { kind: "unknown" } });
    f.release("newSession", { cancelled: true });
    const failure = await until(other, "contextOperation");
    const failed = merge(refused, failure.result);
    expect(failed).toMatchObject({
      deliveryId: three,
      version: "3",
      state: { kind: "failed", reason: "cancelled", acceptedAt: refused.state.acceptedAt },
    });
    expect(merge(failed, failure.result)).toBe(failed);
    settled(failed, [
      {
        action: "clear",
        threadId: thread,
        deliveryId: three,
        state: {
          kind: "completed",
          completedAt: at,
          nativeSessionId: v.parse(NativeSessionIdSchema, crypto.randomUUID()),
        },
      },
      {
        action: "clear",
        threadId: thread,
        deliveryId: three,
        state: { kind: "failed", failedAt: at, reason: "rejected" },
      },
    ]);
    expect(await frames(f, "new_session")).toHaveLength(2);
  } finally {
    await f.close();
  }
}, 60_000);

test("All 46 rows are published, and a narrowed binary withdraws the ones it cannot serve.", async () => {
  const f = await piFixture(exe);
  const narrowed = await piFixture(exe, undefined, { narrow: true });
  try {
    const matrix = f.probe.declaration.matrix;
    expect(Object.keys(matrix).sort()).toEqual([...CAPABILITY_IDS].sort());
    for (const id of CAPABILITY_IDS) {
      const row = matrix[id];
      // A substitute says what is lost and an unavailable row says why, in its own words.
      if (row.kind !== "native") expect(row.reason.length).toBeGreaterThan(40);
    }
    const kinds = (kind: string) => CAPABILITY_IDS.filter((id) => matrix[id].kind === kind);
    expect(kinds("substitute")).toEqual([
      "resumeSessionAfterHostRestart",
      "submitFileInput",
      "requestCommandApproval",
      "requestFileApproval",
      "answerApprovalChoices",
      "selectPermissionMode",
      "changePermissionDuringRun",
      "declareSandboxEnforcement",
      "rollbackRounds",
      "classifyErrors",
      "negotiateProtocol",
    ]);
    expect(kinds("unsupported")).toEqual([
      "updatePlan",
      "answerAfterDisconnect",
      "reportChildWork",
      "startLogin",
      "reportQuota",
      "declareTerms",
    ]);
    expect(new Set(CAPABILITY_IDS.map((id) => JSON.stringify(matrix[id]))).size).toBe(18);
    expect(f.probe.declaration.steering).toMatchObject({
      insertCurrent: { support: { kind: "native" }, accepts: ["text", "image"] },
      queueNext: { support: { kind: "native" }, readReceipt: "unknown" },
      restartCurrent: { support: { kind: "unsupported" } },
    });

    // The account is checked again on each call, in this instance's own account directory.
    expect(
      ok(
        await f.adapter.invoke(f.instance, f.permit("checkAuthentication"), {
          kind: "service",
          capability: "checkAuthentication",
          deliveryId: delivery(),
          request: { kind: "checkAuthentication" },
        }),
      ),
    ).toMatchObject({ result: { status: { state: "yes" }, account: f.probe.account } });
    expect(f.probe.account).toMatch(/^[a-f0-9]{64}$/);
    expect(
      (await f.rows()).filter((row) => JSON.stringify(row).includes('"auth","check"')).length,
    ).toBeGreaterThan(1);

    const narrow = narrowed.probe.declaration.matrix;
    expect(narrow).toMatchObject({
      setModelOptions: {
        kind: "unsupported",
        reason: expect.stringContaining("get_available_thinking_levels"),
      },
      reportTokenUsage: {
        kind: "unsupported",
        reason: expect.stringContaining("get_session_stats"),
      },
      reportCost: { kind: "unsupported", reason: expect.stringContaining("get_session_stats") },
      provideTools: { kind: "unsupported", reason: expect.stringContaining("kraka tool") },
      compactContext: { kind: "native" },
      forkAtRound: { kind: "native" },
    });
    expect(() => narrowed.permit("provideTools")).toThrow();
    // The basic turn and its recorded history are unaffected.
    const h = await narrowed.open();
    expect(await turn(h, "turn Still here.")).toMatchObject({ outcome: { reason: "completed" } });
    expect((await history(narrowed, h)).rows).toMatchObject([
      { role: "user", text: "turn Still here." },
      { role: "assistant", text: "Still here." },
    ]);
  } finally {
    await f.close();
    await narrowed.close();
  }
}, 60_000);

test("The model and its thinking level are read back, also when only one of them is taken.", async () => {
  const f = await piFixture(exe, "turnHeld", { secondModel: true });
  const change = (h: Opened, id: string, options: Record<string, string>) =>
    f.adapter.invoke(h.session, f.permit("changeModel"), {
      kind: "service",
      capability: "changeModel",
      deliveryId: delivery(),
      request: { kind: "changeModel", model: { id, options } },
    });
  try {
    const reasoner = "other-provider/sample-reasoner";
    expect(f.probe.models?.models).toMatchObject([
      { id: "sample-provider/sample-chat", options: {} },
      { id: reasoner, options: { thinkingLevel: { kind: "enum" } } },
    ]);
    const h = await f.open();
    expect(ok(await change(h, reasoner, { thinkingLevel: "high" }))).toEqual({
      kind: "service",
      result: { model: { id: reasoner, options: { thinkingLevel: "high" } }, effectiveAt: "now" },
    });
    // The levels of the selected model are read before one is set.
    const sent = (await f.rows()).flatMap((row) => {
      const read = v.safeParse(v.object({ frame: v.looseObject({ type: v.string() }) }), row);
      return read.success ? [read.output.frame] : [];
    });
    expect(sent.slice(sent.findIndex((frame) => frame.type === "set_model"))).toMatchObject([
      { type: "set_model", provider: "other-provider", modelId: "sample-reasoner" },
      { type: "get_available_thinking_levels" },
      { type: "set_thinking_level", level: "high" },
      { type: "get_state" },
    ]);
    // A level this model does not offer is not sent. Both actual values come back.
    const options = await f.adapter.invoke(h.session, f.permit("setModelOptions"), {
      kind: "service",
      capability: "setModelOptions",
      deliveryId: delivery(),
      request: { kind: "setModelOptions", options: { thinkingLevel: "medium" } },
    });
    expect(ok(options)).toMatchObject({
      kind: "service",
      result: {
        model: reasoner,
        options: { thinkingLevel: "high" },
        complete: false,
        availableThinkingLevels: ["off", "low", "high"],
        reason: expect.stringContaining("thinking level"),
      },
    });
    expect(await frames(f, "set_thinking_level")).toHaveLength(1);
    expect(
      ok(await change(h, "missing/model", {}).then((r) => ({ kind: "ok", value: r }) as const)),
    ).toMatchObject({ kind: "rejected", reason: "notFound" });

    // A request in flight keeps its model. The change applies from the next turn.
    ok(await h.prompt("hold Sent before the change."));
    await f.wait("turnHeld", 1);
    expect(ok(await change(h, "sample-provider/sample-chat", {}))).toMatchObject({
      result: { model: { id: "sample-provider/sample-chat" }, effectiveAt: "nextTurn" },
    });
    f.release("turnHeld");
    expect(await until(h, "usageUpdated")).toMatchObject({ model: reasoner, scope: "step" });
    await until(h, "roundEnded");
    // The model succeeds and the level fails: partial, with what Pi now holds.
    expect(ok(await change(h, reasoner, { thinkingLevel: "medium" }))).toMatchObject({
      result: {
        model: { id: reasoner, options: { thinkingLevel: "off" } },
        effectiveAt: "now",
        partial: {
          requested: { id: reasoner, options: { thinkingLevel: "medium" } },
          availableThinkingLevels: ["off", "low", "high"],
        },
      },
    });
    await f.adapter.close(h.session, "finished");

    // A reopened file keeps the model it recorded. Opening it for another selection writes
    // nothing: the selection is applied with the first prompt of that open.
    const before = (await frames(f, "set_model")).length;
    const switched = await f.open(h.session.nativeSessionId);
    expect(switched.session.handle.model).toBe(reasoner);
    expect(await frames(f, "set_model")).toHaveLength(before);
    ok(await switched.prompt("turn On the first model."));
    expect(await until(switched, "usageUpdated")).toMatchObject({
      model: "sample-provider/sample-chat",
    });
    expect(switched.session.handle.model).toBe("sample-provider/sample-chat");
    expect(await frames(f, "set_model")).toHaveLength(before + 1);
    await until(switched, "roundEnded");
    await f.adapter.close(switched.session, "finished");
    // A level the model does not offer stops the round before anything is prompted.
    const prompts = (await frames(f, "prompt")).length;
    const refused = await f.open(h.session.nativeSessionId, {
      id: reasoner,
      options: { thinkingLevel: "medium" },
    });
    expect(await refused.prompt("turn Never sent.")).toMatchObject({
      kind: "rejected",
      reason: "unsupported",
      message: expect.stringContaining("thinking level"),
    });
    expect(await frames(f, "prompt")).toHaveLength(prompts);
  } finally {
    await f.close();
  }
}, 60_000);

test("Images, files, steering and a follow-up reach Pi with their carriers.", async () => {
  const f = await piFixture(exe, ["turnHeld", "steerQueued"]);
  try {
    const png = Buffer.from("89504e470d0a1a0a", "hex"),
      notes = Buffer.from("kept notes");
    const carrier = (name: string, kind: "image" | "file", bytes: Buffer, mediaType: string) => {
      const path = join(f.dir, name);
      writeFileSync(path, bytes);
      const attachment: AdapterAttachment = {
        reference: v.parse(AttachmentReferenceSchema, { kind, id: name, version: "1" }),
        path,
        mediaType,
        byteLength: bytes.length,
        digest: new Bun.CryptoHasher("sha256").update(bytes).digest("hex"),
      };
      return attachment;
    };
    const image = carrier("shot.png", "image", png, "image/png"),
      file = carrier("notes.txt", "file", notes, "text/plain");
    const input = (text: string, carriers: AdapterAttachment[]) => ({
      id: v.parse(MessageIdSchema, crypto.randomUUID()),
      text,
      attachments: carriers.map((c) => c.reference),
      references: [],
    });
    const h = await f.open();
    // Changed bytes are refused before anything is written to Pi.
    const tampered = { ...file, digest: "0".repeat(64) };
    expect(
      await f.adapter.invoke(h.session, f.permit("submitFileInput"), {
        kind: "deliverInput",
        capability: "submitFileInput",
        attemptId: h.attemptId,
        deliveryId: delivery(),
        input: input("hold read these", [tampered]),
        carriers: [tampered],
      }),
    ).toMatchObject({ kind: "rejected", reason: "invalidState" });
    expect(await frames(f, "prompt")).toEqual([]);
    const sent = input("hold read these", [image, file]);
    ok(
      await f.adapter.invoke(h.session, f.permit("submitImageInput"), {
        kind: "deliverInput",
        capability: "submitImageInput",
        attemptId: h.attemptId,
        deliveryId: delivery(),
        input: sent,
        carriers: [image, file],
      }),
    );
    // The image travels as bytes. The file is named by the path this machine can read.
    expect(await frames(f, "prompt")).toMatchObject([
      {
        message: `hold read these\n\nAttached file ${file.path} (text/plain, ${notes.length} bytes)`,
        images: [{ type: "image", data: png.toString("base64"), mimeType: "image/png" }],
      },
    ]);
    await f.wait("turnHeld", 1);
    // A steer is read inside the round: queued, taken from the queue, then shown as a user message.
    const steer = input("Use the word moss.", []);
    expect(
      ok(
        await f.adapter.invoke(h.session, f.permit("steerCurrentRound"), {
          kind: "steer",
          capability: "steerCurrentRound",
          attemptId: h.attemptId,
          deliveryId: delivery(),
          mode: "insertCurrent",
          input: steer,
        }),
      ),
    ).toMatchObject({ kind: "written" });
    f.release("steerQueued");
    expect(await until(h, "steerRead")).toMatchObject({ messageId: steer.id });
    // A follow-up with an image waits behind the current work.
    const follow = input("Then show the result.", [image]);
    ok(
      await f.adapter.invoke(h.session, f.permit("steerCurrentWithAttachments"), {
        kind: "steer",
        capability: "steerCurrentWithAttachments",
        attemptId: h.attemptId,
        deliveryId: delivery(),
        mode: "queueNext",
        input: follow,
        carriers: [image],
      }),
    );
    f.release("steerQueued");
    expect(await until(h, "steerRead")).toMatchObject({ messageId: follow.id });
    expect(await frames(f, "steer")).toMatchObject([{ message: "Use the word moss." }]);
    expect(await frames(f, "follow_up")).toMatchObject([
      { message: "Then show the result.", images: [{ mimeType: "image/png" }] },
    ]);
    expect(
      await f.adapter.invoke(h.session, f.permit("steerCurrentRound"), {
        kind: "steer",
        capability: "steerCurrentRound",
        attemptId: h.attemptId,
        deliveryId: delivery(),
        mode: "restartCurrent",
        input: steer,
      }),
    ).toMatchObject({ kind: "rejected", reason: "unsupported" });
    // The tool policy belongs to the process. It cannot change under running work.
    const mode = (selected: string) =>
      f.adapter.invoke(h.session, f.permit("changePermissionDuringRun"), {
        kind: "setPermission",
        capability: "changePermissionDuringRun",
        deliveryId: delivery(),
        selected,
      });
    expect(await mode("edits")).toMatchObject({ kind: "rejected", reason: "invalidState" });
    f.release("turnHeld");
    await until(h, "roundEnded");
    expect(ok(await mode("edits"))).toEqual({
      kind: "service",
      result: { selected: "edits", effectiveAt: "restart" },
    });
    expect(await mode("open")).toMatchObject({ kind: "rejected", reason: "unsupported" });
  } finally {
    await f.close();
  }
}, 60_000);

test("File changes, usage, cost and the input receipt come from Pi's own records.", async () => {
  const f = await piFixture(exe, "beforeWrite");
  try {
    writeFileSync(join(f.cwd, "kept.txt"), "old");
    const h = await f.open();
    ok(await h.prompt("files"));
    const started = await f.wait("agentStarted", 1);
    // The receipt is read from the tree while the round runs, so its place among the events varies.
    const seen: AdapterEventPayload[] = [];
    for (;;) {
      const event = await h.events.next();
      if (event.done) throw Error("Pi stream ended before the round");
      const payload = event.value.payload;
      seen.push(payload);
      // The peer writes the file only after this side read the tool's start frame.
      if (payload.kind === "sessionObservation" && payload.sourceId === "call-write")
        f.release("beforeWrite");
      if (payload.kind === "roundEnded") break;
    }
    const of = <K extends AdapterEventPayload["kind"]>(kind: K) =>
      seen.filter((p): p is Extract<AdapterEventPayload, { kind: K }> => p.kind === kind);
    // The receipt is the entry Pi appended under the leaf read before the prompt.
    expect(of("deliveryReceived")).toMatchObject([
      {
        receipt: { kind: "input", sessionId: h.session.nativeSessionId, itemId: started.entry },
      },
    ]);
    // The written file did not exist when the tool started. Shell output names no file.
    expect(of("fileChanged")).toMatchObject([
      { path: "kept.txt", change: "modified", patch: "-old\n+new", itemId: "call-edit" },
      { path: "made.txt", change: "created", patch: null },
    ]);
    expect(existsSync(join(f.cwd, "made.txt"))).toBe(true);
    expect(of("usageUpdated")).toMatchObject([
      {
        scope: "step",
        model: "sample-provider/sample-chat",
        counters: { uncachedInput: 18, output: 5, total: 23, reasoning: null },
        cost: 0.0004,
        currency: "USD",
        priceSource: "estimated",
      },
    ]);
    expect(seen.map((p) => p.kind).indexOf("deliveryReceived")).toBeLessThan(seen.length - 1);
    const service = (capability: "reportTokenUsage" | "reportCost", scope: "round" | "session") =>
      capability === "reportTokenUsage"
        ? f.adapter.invoke(h.session, f.permit(capability), {
            kind: "service",
            capability,
            deliveryId: delivery(),
            request: { kind: "usage", scope },
          })
        : f.adapter.invoke(h.session, f.permit(capability), {
            kind: "service",
            capability,
            deliveryId: delivery(),
            request: { kind: "cost", scope },
          });
    expect(ok(await service("reportTokenUsage", "round"))).toMatchObject({
      result: { scope: "round", steps: 1, counters: { input: 18, output: 5, total: 23 } },
    });
    expect(ok(await service("reportTokenUsage", "session"))).toMatchObject({
      result: { scope: "session", nativeSessionId: h.session.nativeSessionId },
    });
    expect(ok(await service("reportCost", "session"))).toEqual({
      kind: "service",
      result: {
        scope: "session",
        nativeSessionId: h.session.nativeSessionId,
        amounts: [{ amount: 0.0004, currency: "USD", priceSource: "providerEstimated" }],
      },
    });
    expect(
      ok(
        await f.adapter.invoke(h.session, f.permit("readHistory"), {
          kind: "inspect",
          capability: "readHistory",
          deliveryId: delivery(),
          attemptId: h.attemptId,
          subject: "input",
        }),
      ),
    ).toEqual({
      kind: "inspection",
      result: { kind: "found", nativeId: item(String(started.entry)) },
    });
    // Pages are cut from one leaf. A cursor from an earlier leaf is refused.
    const first = await h.session.handle.readHistory(null, 1);
    if (first.kind !== "history" || !first.next) throw Error(JSON.stringify(first));
    expect(first.rows).toMatchObject([{ role: "user", text: "files" }]);
    expect(await h.session.handle.readHistory(first.next, 1)).toMatchObject({
      rows: [{ role: "assistant", text: "Changed two files." }],
      next: null,
    });
    await turn(h, "turn More.", attempt());
    // An ordinary await. `expect(promise).rejects` waits inside a nested event loop, where on
    // Windows the reply on the child's pipe never arrives and the request runs into its deadline.
    const stale = await h.session.handle.readHistory(first.next, 1).then(
      () => "a page",
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    );
    if (!stale.includes("another leaf")) {
      // Name what the peer last read and last finished writing, so a log alone locates the gap.
      const tail = (await f.rows())
        .filter((row) => row.event === "frameRead" || row.event === "replyWritten")
        .slice(-6);
      throw Error(
        `The stale cursor read ended with ${stale}. Peer ledger: ${JSON.stringify(tail)}`,
      );
    }
  } finally {
    await f.close();
  }
}, 60_000);

test("A fork keeps the selected round, and the last round is cloned.", async () => {
  const f = await piFixture(exe);
  const fork = (h: Opened, entry: string, next: string | null) =>
    f.adapter.invoke(h.session, f.permit("forkAtRound"), {
      kind: "nativeAction",
      capability: "forkAtRound",
      action: "fork",
      deliveryId: delivery(),
      target: v.parse(NativeRootTurnIdSchema, "weak:pi:1:source"),
      receipts: { entry: item(entry), next: next === null ? null : item(next) },
    });
  try {
    const source = seed(f);
    const before = readFileSync(source.file, "utf8");
    const h = await f.open(v.parse(NativeSessionIdSchema, source.file));
    // Without a verified entry there is no boundary to fork at.
    expect(
      await f.adapter.invoke(h.session, f.permit("forkAtRound"), {
        kind: "nativeAction",
        capability: "forkAtRound",
        action: "fork",
        deliveryId: delivery(),
        target: null,
      }),
    ).toMatchObject({ kind: "rejected", reason: "unsupported" });
    expect(await fork(h, "x1", null)).toMatchObject({ kind: "rejected", reason: "unsupported" });
    // Keeping the second round means forking before the third round's user entry.
    const kept = ok(await fork(h, "u2", "u3"));
    if (kept.kind !== "nativeBinding") throw Error(JSON.stringify(kept));
    expect(await frames(f, "fork")).toMatchObject([{ entryId: "u3" }]);
    await f.adapter.close(h.session, "finished");
    const child = await f.open(kept.nativeSessionId);
    expect((await history(f, child)).rows).toMatchObject(
      ["u1", "a1", "u2", "a2"].map((id) => ({ id })),
    );
    await f.adapter.close(child.session, "finished");
    // The last round has no following user entry, so the current leaf is cloned.
    const again = await f.open(v.parse(NativeSessionIdSchema, source.file));
    const whole = ok(await fork(again, "u3", null));
    if (whole.kind !== "nativeBinding") throw Error(JSON.stringify(whole));
    expect(await frames(f, "clone")).toHaveLength(1);
    await f.adapter.close(again.session, "finished");
    const copy = await f.open(whole.nativeSessionId);
    expect((await history(f, copy)).rows).toHaveLength(6);
    expect(readFileSync(source.file, "utf8")).toBe(before);
  } finally {
    await f.close();
  }
}, 60_000);

test("A provided tool is signed by the adapter and answered with the listener's receipt.", async () => {
  const f = await piFixture(exe);
  const keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const seen: { method: string; payload: unknown; valid: boolean; sequence: number }[] = [];
  const request = v.looseObject({
    signature: v.string(),
    commandId: v.string(),
    method: v.string(),
    payload: v.unknown(),
    sequence: v.number(),
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (req, srv) => (srv.upgrade(req) ? undefined : new Response(null, { status: 400 })),
    websocket: {
      open(ws) {
        ws.send(
          JSON.stringify({
            environmentId: "environment",
            instanceId: "writer",
            connectionId: "connection",
            challengeId: "challenge-id",
            challenge: "challenge",
          }),
        );
      },
      message(ws, data) {
        const { signature, ...body } = v.parse(request, JSON.parse(String(data)));
        seen.push({
          method: body.method,
          payload: body.payload,
          sequence: body.sequence,
          valid: verify(
            "sha256",
            Buffer.from(canonicalJson(body)),
            { key: keys.publicKey, dsaEncoding: "ieee-p1363" },
            Buffer.from(signature, "base64url"),
          ),
        });
        ws.send(
          JSON.stringify({
            kind: "rejected",
            commandId: body.commandId,
            failure: { kind: "expired" },
          }),
        );
      },
    },
  });
  try {
    const h = await f.open();
    const configuration = {
      environmentId: "environment",
      instanceId: "writer",
      endpoint: `ws://127.0.0.1:${server.port}/tools`,
      attemptId: h.attemptId,
      signer: { kind: "executor", principalId: "executor-principal", keyId: "tool-key" },
      privateKey: keys.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    };
    const provide = (attemptId: string) =>
      f.adapter.invoke(h.session, f.permit("provideTools"), {
        kind: "service",
        capability: "provideTools",
        deliveryId: delivery(),
        request: {
          kind: "provideTools",
          tools: [{ name: "listBranches", configuration: { ...configuration, attemptId } }],
        },
      });
    // A grant for another attempt is not installed.
    expect(await provide(attempt())).toMatchObject({ kind: "rejected", reason: "unsupported" });
    expect(ok(await provide(h.attemptId))).toEqual({
      kind: "service",
      result: { tools: ["listBranches"] },
    });
    const call = (tool: string, commandId: string) =>
      `tool ${JSON.stringify({ tool, commandId, payload: {} })}`;
    ok(await h.prompt(call("listBranches", "command-1")));
    expect(await f.wait("toolResult", 1)).toMatchObject({
      tool: "kraka_tool",
      text: JSON.stringify({
        kind: "rejected",
        commandId: "command-1",
        failure: { kind: "expired" },
      }),
    });
    await until(h, "roundEnded");
    expect(seen).toEqual([{ method: "git.listBranches", payload: {}, sequence: 1, valid: true }]);
    // A tool this attempt was not given is refused without reaching the listener.
    const since = f.signals.items.length;
    ok(await h.prompt(call("launchChildren", "command-2"), attempt()));
    expect(await f.wait("toolResult", 1, since)).toMatchObject({
      error: expect.stringContaining("not answered"),
    });
    await until(h, "roundEnded");
    expect(seen).toHaveLength(1);
    // The bridge request never opened a host todo.
    expect(await drain(f, h)).not.toContain("requestOpened");
  } finally {
    await f.close();
    await server.stop(true);
  }
}, 60_000);

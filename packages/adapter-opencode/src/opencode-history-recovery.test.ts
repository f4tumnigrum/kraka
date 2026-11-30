import { afterEach, expect, test } from "bun:test";
import * as v from "valibot";
import {
  AttemptIdSchema,
  ContextOperationObservationSchema,
  ContextOperationSchema,
  ExecutorSessionObservationSchema,
  NativeObservationRelationshipSchema,
  type ContextOperation,
  type ContextOperationObservation,
  type NativeRootTurnId,
} from "@kraka/protocol";
import { promoteSessionObservation, transitionContextOperation } from "@kraka/environment";
import {
  fresh,
  nativeItem,
  openOpenCodeSite,
  type OpenCodeSite,
} from "../../../tools/fixtures/opencode-adapter-site";
import { recoverHistory } from "./recovery";

let site: OpenCodeSite | undefined;
afterEach(async () => {
  const open = site;
  site = undefined;
  await open?.close();
}, 60_000);
type Session = Awaited<ReturnType<OpenCodeSite["open"]>>;
async function deliver(s: Session, text = "Print seed and confirm the label.") {
  const deliveryId = fresh.delivery();
  const written = await s.invoke({
    kind: "deliverInput",
    capability: "submitTextInput",
    deliveryId,
    attemptId: s.attemptId,
    input: { id: fresh.message(), text, attachments: [], references: [] },
  });
  expect(written).toEqual({ kind: "ok", value: { kind: "written", deliveryId } });
  return { deliveryId, itemId: nativeItem(deliveryId) };
}
function apply(operation: ContextOperation, observation: ContextOperationObservation) {
  const next = transitionContextOperation(operation, observation);
  if (next.kind !== "ok") throw Error("Refused: " + next.reason);
  return next.value;
}
const accepted = (action: "compact" | "clear", threadId: string, deliveryId: string) =>
  v.parse(ContextOperationSchema, {
    action,
    threadId,
    deliveryId,
    version: "1",
    state: { kind: "accepted", acceptedAt: 0 },
  });

test("An update during a history read appears once", async () => {
  site = await openOpenCodeSite();
  const peer = site.peer,
    s = await site.open(await site.probe()),
    session = s.nativeSessionId;
  const input = await deliver(s);
  const reply = { id: "msg_sample_final", type: "assistant", parentID: input.itemId };
  await peer.set({ messages: { sessionID: session, append: true, rows: [reply] } });
  const part = { assistantMessageID: reply.id, ordinal: 0 };
  await peer.emit("session.text.delta", session, { ...part, delta: "The label" });
  expect(await s.kind("contentDelta", "first delta")).toMatchObject({
    text: "The label",
    finalText: null,
  });

  // The stream ends. The adapter resubscribes first, and only then opens the history page.
  const attached = site.control.journal.items.length;
  const page = site.control.hold((n) => n.kind === "history" && n.sessionID === session);
  await peer.control("drop-streams", {});
  await site.control.journal.until((n) => n.kind === "sseAttached", attached);
  await page.seen();
  expect((await peer.state()).streams).toBe(1);
  // The second delta was lost with the old stream. The final arrives on both paths.
  const final = "The label is seed.";
  await peer.set({
    messages: {
      sessionID: session,
      rows: [
        { id: input.itemId, type: "user", text: "Print seed and confirm the label." },
        { ...reply, parts: [{ type: "text", ordinal: 0, text: final }], time: { completed: 5 } },
      ],
    },
  });
  await peer.emit("session.text.ended", session, { ...part, text: final });
  const marker = await peer.emit("session.usage.updated", session, {});
  page.release();
  await s.until(
    (p): p is typeof p => p.kind === "sessionObservation" && p.sourceId === marker,
    "buffered tail",
  );
  const finals = s.payloads().filter((p) => p.kind === "contentDelta" && p.finalText !== null);
  expect<unknown>(finals).toEqual([
    {
      kind: "contentDelta",
      attemptId: s.attemptId,
      itemId: JSON.stringify([reply.id, 0, "text"]),
      role: "assistant",
      text: "",
      finalText: final,
    },
  ]);
  const gaps = s
    .payloads()
    .filter((p) => p.kind === "sessionObservation" && p.category === "history");
  expect(gaps).toHaveLength(1);
  expect(gaps[0]).toMatchObject({
    redactedSummary: expect.stringContaining("streamed progress was missed"),
  });
  // A replay of the same final after recovery publishes nothing more.
  await peer.emit("session.text.ended", session, { ...part, text: final });
  const after = await peer.emit("session.usage.updated", session, {});
  await s.until(
    (p): p is typeof p => p.kind === "sessionObservation" && p.sourceId === after,
    "replayed final consumed",
  );
  expect(s.payloads().filter((p) => p.kind === "contentDelta" && p.finalText !== null)).toEqual(
    finals,
  );
}, 60_000);

test("A history page that fails is a gap, and a higher row version replaces a lower one", async () => {
  const binding = {
    instanceId: "service-A",
    nativeSessionId: "ses_1",
    epoch: 2,
    directory: "/project",
  } as Parameters<typeof recoverHistory>[0]["binding"];
  const lease = { identity: "lease", database: "db", generation: 2 };
  const row = (version: number, text: string) => ({
    id: "msg_a",
    type: "assistant",
    parentID: "msg_user",
    version,
    parts: [{ type: "text", ordinal: 0, text }],
    time: { completed: 9 },
  });
  const pages: Record<string, { rows: unknown[]; next: string | null }> = {
    start: { rows: [row(1, "old"), { unreadable: true }], next: "1" },
    "1": { rows: [row(2, "new")], next: "2" },
  };
  const merged = await recoverHistory({
    lease,
    binding,
    installedCursor: { finals: new Map(), partials: new Map(), events: new Set(["evt_seen"]) },
    readPages: async (cursor) => {
      const page = pages[cursor ?? "start"];
      if (!page) throw Error("History page deadline exceeded");
      return page;
    },
    bufferedEvents: () => [
      { id: "evt_seen", type: "session.execution.started", data: { sessionID: "ses_1" } },
      { id: "evt_new", type: "session.execution.started", data: { sessionID: "ses_1" } },
      { id: "evt_new", type: "session.execution.started", data: { sessionID: "ses_1" } },
    ],
    overflowed: true,
  });
  expect(merged.items.map((i) => [i.text, i.publish])).toEqual([["new", true]]);
  expect(merged.events.map((e) => e.id)).toEqual(["evt_new"]);
  expect(merged.complete).toBe(false);
  expect(merged.gaps.map((g) => [g.kind, g.subject])).toEqual([
    ["page", "2"],
    ["overflow", "ses_1"],
    ["delta", JSON.stringify(["msg_a", 0, "text"])],
  ]);
  expect(merged.lease).toEqual(lease);
}, 30_000);

test("A manual summary from another writer cannot settle compact", async () => {
  site = await openOpenCodeSite();
  const peer = site.peer,
    s = await site.open(await site.probe()),
    session = s.nativeSessionId;
  await deliver(s);
  const threadId = fresh.thread(),
    deliveryId = fresh.delivery(),
    inputId = nativeItem(deliveryId);
  const compact = () =>
    s.invoke({
      kind: "service",
      capability: "compactContext",
      deliveryId,
      request: { kind: "compact", instructions: null, threadId },
    });
  // A custom instruction is refused before anything is written.
  expect(
    await s.invoke({
      kind: "service",
      capability: "compactContext",
      deliveryId: fresh.delivery(),
      request: { kind: "compact", instructions: "Keep the label.", threadId },
    }),
  ).toMatchObject({ kind: "rejected", reason: "unsupported" });
  expect((await peer.state()).writes["compact:" + session]).toBeUndefined();
  const receipt = await compact();
  if (receipt.kind !== "ok") throw Error("Compact was not accepted");
  expect(receipt.value.result.state.kind).toBe("accepted");
  expect((await peer.state()).compactions).toEqual([{ id: inputId, sessionID: session }]);
  let operation = accepted("compact", threadId, deliveryId);
  operation = apply(operation, receipt.value.result);
  expect<unknown>(operation.version).toBe("1");

  await peer.emit("session.compaction.started", session, { reason: "manual", inputID: inputId });
  // Another writer's manual compaction ends. The frame names only the session and the reason.
  const foreign = await peer.emit("session.compaction.ended", session, {
    reason: "manual",
    text: "A summary written for someone else.",
  });
  const unknown = await s.kind("contextOperation", "unlinked end");
  expect(unknown.result).toMatchObject({ deliveryId, threadId, state: { kind: "unknown" } });
  operation = apply(operation, unknown.result);
  expect(operation).toMatchObject({ version: "2", state: { kind: "unknown" } });
  const activity = await s.until(
    (p): p is Extract<typeof p, { kind: "sessionObservation" }> =>
      p.kind === "sessionObservation" && p.sourceId === foreign,
    "summary as session activity",
  );
  expect(activity).toMatchObject({
    category: "history",
    redactedSummary: "OpenCode manual compaction ended",
  });
  expect(s.payloads().filter((p) => p.kind === "contextOperation")).toHaveLength(1);

  // History names the original input. Only now does the requester's delivery settle.
  await peer.set({
    messages: {
      sessionID: session,
      append: true,
      rows: [
        {
          id: inputId,
          type: "compaction",
          summary: "The orchard label is amber.",
          firstKeptID: "msg_kept",
          time: { completed: Date.now() + 1000 },
        },
      ],
    },
  });
  await peer.emit("session.usage.updated", session, {});
  const linked = await s.kind("contextOperation", "linked completion", s.seen.length);
  operation = apply(operation, linked.result);
  expect(operation).toMatchObject({
    version: "3",
    state: {
      kind: "completed",
      summary: "The orchard label is amber.",
      firstKeptEntryId: "msg_kept",
      acceptedAt: 0,
    },
  });
  expect((await peer.state()).writes["compact:" + session]).toBe(1);
}, 60_000);

test("A late old-session event cannot alter fresh context", async () => {
  site = await openOpenCodeSite();
  const peer = site.peer,
    probe = await site.probe(),
    old = await site.open(probe);
  const input = await deliver(old, "Name a label for this saved orchard.");
  const threadId = fresh.thread(),
    deliveryId = fresh.delivery();
  const clear = () =>
    old.invoke({
      kind: "nativeAction",
      capability: "clearSession",
      action: "clear",
      target: null,
      threadId,
      deliveryId,
    });
  const cleared = await clear();
  if (cleared.kind !== "ok" || cleared.value.kind !== "contextOperation")
    throw Error("Clear did not complete");
  const state = cleared.value.result.state;
  if (state.kind !== "completed" || !("nativeSessionId" in state)) throw Error("No fresh session");
  const freshId = state.nativeSessionId;
  expect(freshId).toBe(nativeItem(deliveryId).replace("msg_", "ses_") as typeof freshId);
  // A retry finds the allocated session. It does not create a second one.
  const again = await clear();
  expect<unknown>(again).toMatchObject({
    kind: "ok",
    value: { result: { deliveryId, state: { kind: "completed", nativeSessionId: freshId } } },
  });
  expect((await peer.state()).writes["session:" + freshId]).toBe(1);

  const next = await site.open(probe, freshId, {}, 1);
  expect(next.session.epoch).toBe(2);
  const late = await peer.emit("session.execution.succeeded", old.nativeSessionId, {});
  const seen = await old.until(
    (p): p is Extract<typeof p, { kind: "sessionObservation" }> =>
      p.kind === "sessionObservation" && p.sourceId === late,
    "late end on the old session",
  );
  expect(seen.category).toBe("turn");
  const first = await deliver(next, "Start a fresh orchard list.");
  await next.kind("deliveryReceived", "fresh receipt");
  expect(next.payloads().some((p) => p.kind === "sessionObservation")).toBe(false);
  const read = async (s: Session) => {
    const history = await s.invoke({
      kind: "nativeAction",
      capability: "readHistory",
      action: "readHistory",
      target: null,
      deliveryId: fresh.delivery(),
    });
    if (history.kind !== "ok" || history.value.kind !== "history") throw Error("No history");
    return history.value.rows.map((row) => v.parse(v.looseObject({ id: v.string() }), row).id);
  };
  expect(await read(old)).toEqual([input.itemId]);
  expect(await read(next)).toEqual([first.itemId]);
  expect((await peer.ledger()).map((row) => [row.sessionID, row.payload.text])).toEqual([
    [old.nativeSessionId, "Name a label for this saved orchard."],
    [freshId, "Start a fresh orchard list."],
  ]);
}, 60_000);

test("Late evidence settles only the original operation", () => {
  for (const action of ["compact", "clear"] as const) {
    const success =
      action === "compact"
        ? { kind: "completed", completedAt: 30, summary: "Kept.", firstKeptEntryId: "msg_4" }
        : { kind: "completed", completedAt: 30, nativeSessionId: "ses_fresh" };
    const other =
      action === "compact"
        ? { ...success, summary: "Another summary." }
        : { ...success, nativeSessionId: "ses_other" };
    const failure = { kind: "failed", failedAt: 30, reason: "operationRejected" };
    const observe = (state: object, threadId = "thread", deliveryId = action + "-delivery") =>
      v.parse(ContextOperationObservationSchema, { action, threadId, deliveryId, state });
    for (const terminal of [success, failure]) {
      const start = accepted(action, "thread", action + "-delivery");
      expect<unknown>(start.version).toBe("1");
      const unknown = apply(start, observe({ kind: "unknown", observedAt: 10 }));
      expect(unknown).toMatchObject({ version: "2", state: { kind: "unknown", acceptedAt: 0 } });
      const settled = apply(unknown, observe(terminal));
      expect(settled).toMatchObject({
        version: "3",
        deliveryId: action + "-delivery",
        state: { ...terminal, acceptedAt: 0 },
      });
      // An identical replay keeps the first result and its version.
      expect(apply(settled, observe(terminal))).toBe(settled);
      expect(apply(settled, observe({ kind: "unknown", observedAt: 40 }))).toBe(settled);
      const conflicts =
        terminal === success
          ? [other, failure]
          : [success, { ...failure, reason: "notAuthenticated" }];
      for (const conflict of conflicts)
        expect(transitionContextOperation(settled, observe(conflict))).toEqual({
          kind: "rejected",
          reason: "idConflict",
        });
      for (const foreign of [
        observe(terminal, "another-thread"),
        observe(terminal, "thread", "another-delivery"),
      ])
        expect(transitionContextOperation(settled, foreign)).toEqual({
          kind: "rejected",
          reason: "wrongDelivery",
        });
      // After every refused update the one terminal result reads back unchanged.
      expect(v.parse(ContextOperationSchema, settled)).toEqual(settled);
      expect<unknown>(settled.version).toBe("3");
    }
    expect(
      transitionContextOperation(
        {
          ...accepted(action, "thread", action + "-delivery"),
          state: { kind: "accepted", acceptedAt: 50 },
        },
        observe(success),
      ),
    ).toEqual({ kind: "rejected", reason: "invalidState" });
  }
}, 30_000);

test("Promotion preserves the observed timeline item", async () => {
  site = await openOpenCodeSite();
  const peer = site.peer,
    s = await site.open(await site.probe()),
    session = s.nativeSessionId;
  const input = await deliver(s);
  // The end names only its session, so the adapter publishes a session row.
  const eventId = await peer.emit("session.execution.succeeded", session, {});
  const seen = await s.until(
    (p): p is Extract<typeof p, { kind: "sessionObservation" }> =>
      p.kind === "sessionObservation" && p.sourceId === eventId,
    "session row",
  );
  const envelope = s.seen.find((e) => e.payload === seen);
  if (!envelope) throw Error("Missing envelope");
  const row = v.parse(ExecutorSessionObservationSchema, {
    kind: "executorObservation",
    id: "timeline-item",
    threadId: "thread",
    source: {
      instanceId: envelope.instanceId,
      nativeSessionId: envelope.sessionId,
      epoch: envelope.epoch,
      eventId: envelope.eventId,
      sourceId: seen.sourceId,
    },
    category: seen.category,
    observedAt: seen.observedAt,
    redactedSummary: seen.redactedSummary,
    assignment: { kind: "session" },
    createdPosition: "18",
    version: "1",
  });
  // Native history then names the execution and the user item it answered.
  await peer.set({
    messages: {
      sessionID: session,
      append: true,
      rows: [
        {
          id: "msg_idle",
          type: "idle",
          parentID: input.itemId,
          sourceEventID: eventId,
          sourceID: eventId,
          executionID: "root-A",
        },
      ],
    },
  });
  await peer.emit("session.usage.updated", session, {});
  const linked = await s.kind("sessionObservationLinked", "native link");
  expect(linked.observation).toEqual({ eventId: envelope.eventId, sourceId: seen.sourceId });
  const link = {
    kind: "attempt" as const,
    source: { ...row.source, ...linked.observation },
    attemptId: linked.attemptId,
    relationship: linked.relationship,
  };
  const promoted = promoteSessionObservation(row, link);
  if (promoted.kind !== "ok") throw Error("Promotion refused");
  const { assignment, version, ...kept } = promoted.value;
  const { assignment: before, version: first, ...original } = row;
  expect(kept).toEqual(original);
  expect<unknown>([first, version, before.kind]).toEqual(["1", "2", "session"]);
  expect(assignment).toEqual({
    kind: "attempt",
    attemptId: s.attemptId,
    relationship: { kind: "root", nativeRootTurnId: "root-A" as NativeRootTurnId },
  });
  // A replay of the same link keeps the version and the single assignment.
  expect(promoteSessionObservation(promoted.value, link)).toEqual({
    kind: "ok",
    value: promoted.value,
  });
  const changed = {
    instanceId: "another-instance",
    nativeSessionId: "ses_other",
    epoch: row.source.epoch + 1,
    eventId: "another-event",
    sourceId: "another-source",
  };
  for (const [field, value] of Object.entries(changed)) {
    const source = v.parse(ExecutorSessionObservationSchema, {
      ...row,
      source: { ...row.source, [field]: value },
    }).source;
    expect(promoteSessionObservation(row, { ...link, source })).toEqual({
      kind: "rejected",
      reason: "wrongAttempt",
    });
    expect(promoteSessionObservation(promoted.value, { ...link, source })).toEqual({
      kind: "rejected",
      reason: "wrongAttempt",
    });
  }
  for (const other of [
    { ...link, attemptId: v.parse(AttemptIdSchema, "another-attempt") },
    {
      ...link,
      relationship: v.parse(NativeObservationRelationshipSchema, {
        kind: "root",
        nativeRootTurnId: "root-B",
      }),
    },
  ])
    expect(promoteSessionObservation(promoted.value, other)).toEqual({
      kind: "rejected",
      reason: "idConflict",
    });
  expect(v.parse(ExecutorSessionObservationSchema, row)).toEqual(row);
}, 60_000);

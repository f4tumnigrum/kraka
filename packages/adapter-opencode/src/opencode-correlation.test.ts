import { expect, test } from "bun:test";
import * as v from "valibot";
import {
  AttemptIdSchema,
  DeliveryIdSchema,
  MessageIdSchema,
  NativeItemIdSchema,
  NativeRootTurnIdSchema,
  ExecutorSessionObservationSchema,
  ExecutorInstanceIdSchema,
  NativeSessionIdSchema,
} from "@kraka/protocol";
import { promoteSessionObservation } from "@kraka/environment";
import type {
  FrozenPrompt,
  OpenCodeState,
  OpenCodeNativeFrame,
  OpenCodeHistoryLink,
} from "./native";
import { translateOpenCodeFrame } from "./translate";
const binding = {
  instanceId: v.parse(ExecutorInstanceIdSchema, "service-A"),
  nativeSessionId: v.parse(NativeSessionIdSchema, "ses_1"),
  directory: "/project",
  epoch: 1,
};
const prompt = (label: string): FrozenPrompt => ({
  itemId: v.parse(NativeItemIdSchema, "msg_" + label),
  messageId: v.parse(MessageIdSchema, label),
  deliveryId: v.parse(DeliveryIdSchema, "delivery-" + label),
  attemptId: v.parse(AttemptIdSchema, "attempt-" + label),
  subject: "input",
  text: "Continue",
});
const a = prompt("A"),
  b = prompt("B");
const initial = (): OpenCodeState => ({
  lease: "lease",
  binding,
  prompts: new Map([
    [a.itemId, a],
    [b.itemId, b],
  ]),
  sources: new Map(),
});
function frame(
  source: OpenCodeNativeFrame["source"],
  links: OpenCodeHistoryLink[] = [],
): OpenCodeNativeFrame {
  return { lease: "lease", binding, observedAt: 1000, source, historyLinks: links };
}
const receipt = (p: FrozenPrompt) => ({
  kind: "http" as const,
  frozenItemId: p.itemId,
  receipt: {
    type: "user",
    id: p.itemId,
    sessionID: binding.nativeSessionId,
    delivery: "steer",
    payload: { text: p.text },
  },
});
const end = {
  kind: "event" as const,
  event: {
    id: "evt_end",
    created: 999,
    type: "session.execution.succeeded",
    data: { sessionID: binding.nativeSessionId },
  },
};
const source = {
  instanceId: binding.instanceId,
  nativeSessionId: binding.nativeSessionId,
  epoch: 1,
  eventId: end.event.id,
  sourceId: end.event.id,
};
const link: OpenCodeHistoryLink = {
  source,
  userItemId: a.itemId,
  relationship: { kind: "root", nativeRootTurnId: v.parse(NativeRootTurnIdSchema, "root-A") },
};
test("Crossed receipts preserve both deliveries", () => {
  for (const [first, second] of [
    [a, b],
    [b, a],
  ] as const) {
    let state = initial();
    for (const p of [first, second]) {
      const res = translateOpenCodeFrame(frame(receipt(p)), state);
      expect(res.events.map((e) => e.payload)).toEqual([
        {
          kind: "deliveryReceived",
          deliveryId: p.deliveryId,
          attemptId: p.attemptId,
          receipt: { kind: "input", itemId: p.itemId, sessionId: binding.nativeSessionId },
        },
      ]);
      state = res.state;
    }
    expect(
      translateOpenCodeFrame(frame({ ...receipt(first), frozenItemId: second.itemId }), state)
        .events,
    ).toBeEmpty();
  }
}, 5000);
test("A third writer cannot finish the first turn", () => {
  const f = frame(end);
  expect(translateOpenCodeFrame(f, initial()).events[0]?.payload).toMatchObject({
    kind: "sessionObservation",
    category: "turn",
  });
  expect(
    translateOpenCodeFrame({ ...f, historyLinks: [link] }, initial()).events[0]?.payload,
  ).toMatchObject({ kind: "roundEnded", attemptId: a.attemptId, endedAt: 999 });
  expect(
    translateOpenCodeFrame(
      { ...f, historyLinks: [{ ...link, userItemId: prompt("foreign").itemId }] },
      initial(),
    ).events[0]?.payload.kind,
  ).toBe("sessionObservation");
}, 5000);
test("A duplicate source ID cannot replace an earlier fact", () => {
  const first = translateOpenCodeFrame(frame(end), initial());
  const replay = translateOpenCodeFrame({ ...frame(end), observedAt: 2000 }, first.state);
  expect(replay.conflict).toBe(false);
  expect(replay.events).toBeEmpty();
  const other = translateOpenCodeFrame(
    frame({ ...end, event: { ...end.event, created: 1001 } }),
    replay.state,
  );
  expect(other.conflict).toBe(true);
  expect(other.events).toBeEmpty();
  expect(other.state).toBe(first.state);
}, 5000);
test("Promotion preserves the observed timeline item", () => {
  const item = v.parse(ExecutorSessionObservationSchema, {
    id: "row",
    kind: "executorObservation",
    threadId: "thread",
    source,
    version: "1",
    observedAt: 1000,
    createdPosition: "17",
    category: "turn",
    redactedSummary: "OpenCode turn activity",
    assignment: { kind: "session" },
  });
  const proof = {
    kind: "attempt" as const,
    attemptId: a.attemptId,
    relationship: link.relationship,
    source,
  };
  const result = promoteSessionObservation(item, proof);
  if (result.kind !== "ok") throw Error(result.reason);
  expect(result.value).toMatchObject({
    ...item,
    version: "2",
    assignment: { kind: "attempt", attemptId: a.attemptId, relationship: link.relationship },
  });
  expect(promoteSessionObservation(result.value, proof)).toMatchObject({
    kind: "ok",
    value: result.value,
  });
  const differences = [
    { instanceId: v.parse(ExecutorInstanceIdSchema, "elsewhere") },
    { nativeSessionId: v.parse(NativeSessionIdSchema, "ses_other") },
    { epoch: 2 },
    { eventId: "other" },
    { sourceId: "other" },
  ];
  for (const change of differences)
    expect(
      promoteSessionObservation(result.value, { ...proof, source: { ...source, ...change } }),
    ).toEqual({ kind: "rejected", reason: "wrongAttempt" });
  expect(promoteSessionObservation(result.value, { ...proof, attemptId: b.attemptId })).toEqual({
    kind: "rejected",
    reason: "idConflict",
  });
  expect(String(result.value.version)).toBe("2");
  expect(result.value.assignment).toEqual({
    kind: "attempt",
    attemptId: a.attemptId,
    relationship: link.relationship,
  });
}, 5000);

import { expect, test } from "bun:test";
import * as v from "valibot";
import {
  MessageIdSchema,
  ObjectVersionSchema,
  QueuePositionSchema,
  RoundIdSchema,
  RoundSchema,
  type RoundPhase,
  MessageSchema,
  REQUEST_METHODS,
  type InputContent,
} from "@kraka/protocol";
import {
  planQueuedChange,
  transitionInputQueue,
  type EditableQueue,
  type InputQueue,
  type QueueEvent,
} from "./queue";
import {
  ticket,
  secondTicket,
  proof,
  messageId,
  threadId,
  cmd,
  nextAttempt,
  nextDelivery,
  phases,
  reports,
  accepted,
  roundDestinations,
} from "../../testing/round-fixtures";

function queue(phase: RoundPhase, source: "person" | "automation" = "person"): InputQueue {
  const row = {
    id: v.parse(RoundIdSchema, "r"),
    messageId,
    place: v.parse(QueuePositionSchema, "9"),
    source,
    attempt: { ...ticket, phase },
    previous: [],
  };
  return {
    threadId,
    decisions: [],
    rows: [
      {
        ...row,
        id: v.parse(RoundIdSchema, "s"),
        place: v.parse(QueuePositionSchema, "10"),
        messageId: v.parse(MessageIdSchema, "later"),
        attempt: { ...secondTicket, phase: phases.filed },
      },
      row,
    ],
  };
}
function step(q: InputQueue, event: QueueEvent) {
  return accepted(transitionInputQueue(q, event));
}
const claim = { kind: "claim", target: ticket.attemptId } as const;
const resend = {
  kind: "resend",
  commandId: cmd,
  target: ticket.attemptId,
  newAttemptId: nextAttempt,
  newDeliveryId: nextDelivery,
} as const;
const drop = { kind: "drop", commandId: cmd, target: ticket.attemptId } as const;
test("a human queue survives two restarts and can only dispatch after release", () => {
  let q = queue(phases.filed);
  const restart = { kind: "restart", capabilities: new Map() } satisfies QueueEvent;
  q = step(step(q, restart), restart);
  expect(
    q.rows.map((r) => ({
      place: String(r.place),
      phase: r.attempt.phase.kind === "filed" ? r.attempt.phase : r.attempt.phase.kind,
    })),
  ).toMatchObject([
    { place: "10", phase: { kind: "filed", gate: "held" } },
    { place: "9", phase: { kind: "filed", gate: "held" } },
  ]);
  expect(transitionInputQueue(q, claim)).toEqual({ kind: "rejected", reason: "queueHeld" });
  expect(step(step(q, { kind: "release" }), claim).rows[1]?.attempt.phase).toEqual(phases.armed);
}, 30000);
test("an unknown head blocks release and every later claim until a numbered drop", () => {
  const q = queue(phases.uncertain);
  expect(transitionInputQueue(q, { kind: "claim", target: secondTicket.attemptId })).toEqual({
    kind: "rejected",
    reason: "notQueueHead",
  });
  expect(transitionInputQueue(q, { kind: "release" })).toEqual({
    kind: "rejected",
    reason: "queueHeld",
  });
  const advanced = step(step(q, drop), { kind: "claim", target: secondTicket.attemptId });
  expect(advanced.rows[0]?.attempt.phase).toEqual(phases.armed);
  expect(step(advanced, drop)).toEqual(advanced);
  expect(transitionInputQueue(advanced, resend)).toEqual({
    kind: "rejected",
    reason: "idConflict",
  });
  expect(
    step(advanced, { kind: "report", report: reports.received }).rows[1]?.attempt.phase,
  ).toEqual({ kind: "notDelivered", reason: "userAbandoned", lateReceipt: proof });
}, 30000);
test("a retried resend returns the original decision after progress, and a late receipt touches only its original attempt", () => {
  const before = queue(phases.uncertain);
  const resent = step(before, resend);
  expect(resent.decisions).toEqual([resend]);
  expect(resent.rows[1]?.attempt).toEqual({
    attemptId: nextAttempt,
    deliveryId: nextDelivery,
    phase: phases.filed,
  });
  const claimed = step(resent, { kind: "claim", target: nextAttempt });
  const reconciled = step(claimed, { kind: "report", report: reports.received });
  expect(reconciled.rows[1]?.previous).toEqual([{ ...ticket, phase: phases.received }]);
  expect(reconciled.rows[1]?.attempt.phase).toEqual(phases.armed);
  expect(step(reconciled, resend)).toEqual(reconciled);
  expect(transitionInputQueue(reconciled, { ...resend, target: secondTicket.attemptId })).toEqual({
    kind: "rejected",
    reason: "idConflict",
  });
  expect(transitionInputQueue(before, { ...resend, newAttemptId: secondTicket.attemptId })).toEqual(
    { kind: "rejected", reason: "idConflict" },
  );
  expect(before.rows[1]?.previous).toEqual([]);
}, 30000);
test("query-only recovery cannot write again until the old sender is fenced and absence established", () => {
  const restart = {
    kind: "restart",
    capabilities: new Map([[ticket.attemptId, "query"]]),
  } satisfies QueueEvent;
  const q = step(queue(phases.handed, "automation"), restart);
  expect(transitionInputQueue(q, claim).kind).toBe("rejected");
  const found = step(q, { kind: "report", report: reports.received });
  expect(found.rows[1]?.attempt.phase).toEqual(phases.received);
  const absent = step(q, { kind: "report", report: reports.absentAfterFence });
  expect(step(absent, claim).rows[1]?.attempt).toEqual({ ...ticket, phase: phases.armed });
  const human = step(queue(phases.handed), restart);
  expect(
    transitionInputQueue(step(human, { kind: "report", report: reports.absentAfterFence }), claim)
      .kind,
  ).toBe("rejected");
}, 30000);
test("safe automated retry claims the same ticket, and the same human retry waits for release", () => {
  const restart = {
    kind: "restart",
    capabilities: new Map([[ticket.attemptId, "deduplicate"]]),
  } satisfies QueueEvent;
  const human = step(queue(phases.armed), restart);
  expect(transitionInputQueue(human, claim)).toEqual({ kind: "rejected", reason: "queueHeld" });
  expect(step(step(human, { kind: "release" }), claim).rows[1]?.attempt).toEqual({
    ...ticket,
    phase: phases.armed,
  });
  expect(step(step(queue(phases.armed, "automation"), restart), claim).rows[1]?.attempt).toEqual({
    ...ticket,
    phase: phases.armed,
  });
}, 30000);

test("every queue state handles every command and adapter report according to its current head", () => {
  const queuePhases: readonly RoundPhase[] = Object.values(phases);
  const commandEvents: readonly QueueEvent[] = [
    { kind: "restart", capabilities: new Map() },
    { kind: "release" },
    { kind: "claim", target: ticket.attemptId },
    resend,
    drop,
    ...Object.values(reports).map((report) => ({ kind: "report" as const, report })),
  ];
  for (const phase of queuePhases) {
    for (const event of commandEvents) {
      const completeQueue = queue(phase);
      const singleHeadQueue = {
        ...completeQueue,
        rows: completeQueue.rows.filter((row) => row.attempt.attemptId === ticket.attemptId),
      };
      const result = transitionInputQueue(singleHeadQueue, event);
      let expected: "ok" | "rejected";
      switch (event.kind) {
        case "restart":
          expected = "ok";
          break;
        case "release":
          expected = phase.kind === "uncertain" ? "rejected" : "ok";
          break;
        case "claim":
          expected =
            (phase.kind === "filed" && phase.gate === "eligible") ||
            (phase.kind === "recovering" &&
              phase.gate === "eligible" &&
              phase.action === "retrySameDelivery")
              ? "ok"
              : "rejected";
          break;
        case "resend":
        case "drop":
          expected = phase.kind === "uncertain" ? "ok" : "rejected";
          break;
        case "report":
          expected = roundDestinations[phase.kind][event.report.kind] ? "ok" : "rejected";
          break;
        default:
          expected = "rejected";
      }
      expect(result.kind, `${phase.kind} with ${event.kind}`).toBe(expected);
    }
  }
}, 30000);

const signed = {
  kind: "signedRequest",
  protocolVersion: { major: 1, minor: 0 },
  environmentId: "e",
  connectionId: "c",
  challengeId: "ch",
  challenge: "A".repeat(43),
  signature: "B".repeat(86),
  commandId: "change",
  sequence: 2,
  signer: { kind: "device", deviceId: "d", keyId: "k" },
};
function row(id: string, place: string) {
  return {
    ...v.parse(RoundSchema, {
      id,
      messageId: id,
      threadId: "t",
      place,
      version: "7",
      attempt: { deliveryId: id, attemptId: id, phase: { kind: "filed", gate: "eligible" } },
    }),
    source: "person" as const,
    previous: [],
  };
}
const first = row("first", "7"),
  second = row("second", "12");
const editable: EditableQueue = {
  rows: [first, second],
  decisions: [],
  threadId: first.threadId,
  version: first.version,
};
const message = v.parse(MessageSchema, {
  id: first.messageId,
  roundId: first.id,
  threadId: first.threadId,
  author: { kind: "person", id: "owner" },
  text: "before",
  attachments: [],
  references: [],
  version: "3",
});
const content: InputContent = { text: "draft", attachments: [], references: [] };
const target = { threadId: editable.threadId, roundId: first.id, baseVersion: "7" };
const edit = v.parse(REQUEST_METHODS.editQueued.schema, {
  ...signed,
  method: "input.editQueued",
  payload: { ...target, content },
});
test("a conditional edit keeps message identity and a losing editor receives a recoverable conflict", () => {
  const saved = planQueuedChange(editable, edit, message);
  expect(saved.message?.id).toBe(message.id);
  expect(saved.message?.text).toBe("draft");
  expect(saved.receipt.kind).toBe("accepted");
  const cancel = v.parse(REQUEST_METHODS.cancelQueued.schema, {
    ...signed,
    method: "input.cancelQueued",
    payload: target,
  });
  const cancelled = planQueuedChange(editable, cancel, null);
  const late = planQueuedChange(cancelled.queue, edit, message);
  expect(late.queue).toBe(cancelled.queue);
  expect(late.receipt).toMatchObject({
    kind: "rejected",
    failure: { kind: "queueConflict", reason: "leftQueue" },
  });
  expect(message.text).toBe("before");
});
test("a reorder checks the whole queue version and the exact set of waiting rows", () => {
  const reorder = (ids: string[]) =>
    v.parse(REQUEST_METHODS.reorderQueue.schema, {
      ...signed,
      method: "input.reorderQueue",
      payload: { threadId: editable.threadId, baseVersion: "7", roundIds: ids },
    });
  const moved = planQueuedChange(editable, reorder(["second", "first"]), null);
  expect(moved.queue.rows.map((r) => r.place.toString())).toEqual(["2", "1"]);
  expect(planQueuedChange(moved.queue, reorder(["second", "first"]), null).receipt.kind).toBe(
    "rejected",
  );
  expect(planQueuedChange(editable, reorder(["first", "first"]), null).receipt.kind).toBe(
    "rejected",
  );
});
test("send now moves a waiting round ahead of every waiting round without the queue version, and keeps the running round first", () => {
  const working = {
    ...row("working", "1"),
    attempt: { deliveryId: "working", attemptId: "working", phase: { kind: "working" } },
  } as unknown as EditableQueue["rows"][number];
  const green = row("green", "2");
  const red = {
    ...row("red", "3"),
    attempt: {
      deliveryId: "red",
      attemptId: "red",
      phase: { kind: "notDelivered", reason: "userCancelled", lateReceipt: null },
    },
  } as unknown as EditableQueue["rows"][number];
  const pale = row("pale", "4");
  const queue: EditableQueue = {
    ...editable,
    rows: [working, green, red, pale],
    version: v.parse(ObjectVersionSchema, "41"),
  };
  const sendNow = (roundId: string, baseVersion = "7") =>
    v.parse(REQUEST_METHODS.sendQueuedNow.schema, {
      ...signed,
      method: "input.sendQueuedNow",
      payload: { threadId: queue.threadId, roundId, baseVersion },
    });
  const sent = planQueuedChange(queue, sendNow("pale"), null);
  expect(sent.receipt).toMatchObject({
    kind: "accepted",
    result: {
      kind: "queueUpdated",
      update: {
        version: "42",
        change: {
          kind: "reordered",
          positions: [
            { roundId: "working", place: "1" },
            { roundId: "pale", place: "2" },
            { roundId: "green", place: "3" },
          ],
        },
      },
    },
  });
  const order = sent.queue.rows
    .filter((r) => r.attempt.phase.kind === "filed")
    .sort((a, b) => Number(a.place) - Number(b.place))
    .map((r) => r.id);
  expect(order.map(String)).toEqual(["pale", "green"]);
  const again = planQueuedChange(sent.queue, sendNow("pale", "8"), null);
  expect(again.receipt.kind).toBe("accepted");
  expect(planQueuedChange(sent.queue, sendNow("pale", "7"), null).receipt).toMatchObject({
    kind: "rejected",
    failure: { kind: "queueConflict", roundId: "pale", currentVersion: "8", reason: "changed" },
  });
  expect(planQueuedChange(queue, sendNow("red"), null).receipt).toMatchObject({
    kind: "rejected",
    failure: { kind: "queueConflict", roundId: "red", reason: "leftQueue" },
  });
});
test("send now releases a held queue, and refuses while the head's delivery is uncertain", () => {
  const held = (id: string, place: string) =>
    ({
      ...row(id, place),
      attempt: { deliveryId: id, attemptId: id, phase: { kind: "filed", gate: "held" } },
    }) as unknown as EditableQueue["rows"][number];
  const sendNow = (queue: EditableQueue, roundId: string) =>
    planQueuedChange(
      queue,
      v.parse(REQUEST_METHODS.sendQueuedNow.schema, {
        ...signed,
        method: "input.sendQueuedNow",
        payload: { threadId: queue.threadId, roundId, baseVersion: "7" },
      }),
      null,
    );
  const paused: EditableQueue = { ...editable, rows: [held("first", "1"), held("second", "2")] };
  const released = sendNow(paused, "second");
  expect(released.receipt.kind).toBe("accepted");
  expect(
    released.queue.rows.map((r): unknown[] => [
      r.id,
      r.place,
      r.attempt.phase.kind === "filed" && r.attempt.phase.gate,
    ]),
  ).toEqual([
    ["first", "2", "eligible"],
    ["second", "1", "eligible"],
  ]);
  const uncertain = {
    ...row("unsure", "1"),
    attempt: { deliveryId: "unsure", attemptId: "unsure", phase: { kind: "uncertain" } },
  } as unknown as EditableQueue["rows"][number];
  const blocked: EditableQueue = { ...editable, rows: [uncertain, held("second", "2")] };
  expect(sendNow(blocked, "second").receipt).toMatchObject({
    kind: "rejected",
    failure: { kind: "queueHeld" },
  });
});

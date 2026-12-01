import { expect, test } from "bun:test";
import * as v from "valibot";
import {
  CheckpointCaptureSchema,
  NativeRequestIdSchema,
  PrincipalIdSchema,
  RoundSchema,
  TodoRequestSchema,
  WorkNodeIdSchema,
  WorktreeIdSchema,
  type AnswerArrival,
  type AnswerProof,
  type TodoAnswer,
  type TodoRoute,
  type TodoState,
} from "@kraka/protocol";
import { transitionTodo, type AnswerEvent, type TodoEvent } from "./todo";
import {
  ticket,
  sessionId,
  liveTarget,
  messageId,
  cmd,
  nextAttempt,
  nextDelivery,
  phases,
  accepted,
  type Destinations,
} from "../../testing/round-fixtures";

const nodeId = v.parse(WorkNodeIdSchema, "node");
const live = {
  kind: "live",
  subject: "approval",
  ...liveTarget,
  fallback: { kind: "expire" },
} satisfies TodoRoute;
const question = {
  ...live,
  subject: "question",
  fallback: { kind: "asMessage", nodeId, questions: [messageId] },
} satisfies TodoRoute;
const content = { kind: "message", messageId } as const;
const answer = {
  ...ticket,
  authorId: v.parse(PrincipalIdSchema, "owner"),
  at: 11,
  content,
} satisfies TodoAnswer;
const answerProof = { ...liveTarget } satisfies AnswerProof;
const arrivals = {
  viaMessage: { kind: "viaMessage" },
  recorded: { kind: "recorded" },
  armed: { kind: "armed" },
  handed: { kind: "handed", wroteAt: 12 },
  uncertain: { kind: "uncertain", next: "inspectAnswer" },
  received: { kind: "received", proof: answerProof },
  rejected: { kind: "rejected", reason: "gone" },
} satisfies Record<AnswerArrival["kind"], AnswerArrival>;
const answers = {
  claim: { ...ticket, kind: "claim" },
  written: { ...ticket, kind: "written", at: 12 },
  received: { ...ticket, kind: "received", proof: answerProof },
  unknown: { ...ticket, kind: "unknown" },
  refused: { ...ticket, kind: "refused", reason: "gone" },
  redeliver: {
    ...ticket,
    kind: "redeliver",
    request: liveTarget,
    oldPathClosed: true,
    newAttemptId: nextAttempt,
    newDeliveryId: nextDelivery,
  },
} satisfies Record<AnswerEvent["kind"], AnswerEvent>;
const answerDestinations: Destinations<AnswerArrival["kind"], AnswerEvent["kind"]> = {
  viaMessage: {},
  recorded: { claim: "armed" },
  armed: { written: "handed", received: "received", unknown: "uncertain", refused: "rejected" },
  handed: { written: "handed", received: "received", unknown: "uncertain", refused: "rejected" },
  uncertain: {
    received: "received",
    unknown: "uncertain",
    refused: "rejected",
    redeliver: "recorded",
  },
  received: { received: "received" },
  rejected: {},
};
for (const arrival of Object.values(arrivals)) {
  test(`recorded answer accepts only matching delivery updates from ${arrival.kind}`, () => {
    const state = {
      kind: "answered",
      route: live,
      answer,
      arrival,
      previousAttempts: [],
    } satisfies TodoState;
    for (const event of Object.values(answers)) {
      const result = transitionTodo(state, { kind: "delivery", event });
      const destination =
        result.kind === "ok" && result.value.kind === "answered"
          ? result.value.arrival.kind
          : "refusal";
      expect(destination, event.kind).toBe(
        answerDestinations[arrival.kind][event.kind] ?? "refusal",
      );
      if (result.kind === "ok" && result.value.kind === "answered") {
        expect(result.value.answer.content).toEqual(content);
        if (result.value.arrival.kind === "received")
          expect(result.value.arrival.proof).toEqual(answerProof);
      }
    }
  }, 30000);
}
const lost = {
  kind: "sessionLost",
  sessionId,
  reason: "gone",
  messageFallback: { nodeId, questions: [{ id: messageId, text: "Continue?" }] },
} satisfies TodoEvent;
test("the first answer wins on both devices and session loss preserves its outcome", () => {
  const open = { kind: "open", route: live } satisfies TodoState;
  const accept = { kind: "answer", answer, target: liveTarget } satisfies TodoEvent;
  const winner = accepted(transitionTodo(open, accept));
  expect(winner).toEqual({
    kind: "answered",
    route: live,
    answer,
    arrival: arrivals.recorded,
    previousAttempts: [],
  });
  expect(transitionTodo(winner, accept)).toEqual({ kind: "rejected", reason: "alreadyAnswered" });
  expect(transitionTodo(winner, lost)).toMatchObject({
    kind: "ok",
    value: {
      kind: "answered",
      answer,
      arrival: { kind: "rejected", reason: "session-lost-before-delivery" },
    },
  });
  const claimed = accepted(transitionTodo(winner, { kind: "delivery", event: answers.claim }));
  const inFlight = accepted(transitionTodo(claimed, lost));
  expect(inFlight).toMatchObject({
    kind: "answered",
    answer,
    arrival: { kind: "uncertain", next: "inspectAnswer" },
  });
  const expired = accepted(transitionTodo(open, lost));
  expect(expired).toEqual({ kind: "expired", reason: "gone" });
  expect(transitionTodo(expired, accept).kind).toBe("rejected");
  expect(transitionTodo(open, { ...accept, target: null }).kind).toBe("rejected");
  expect(transitionTodo(open, { kind: "delivery", event: answers.claim }).kind).toBe("rejected");
  expect(transitionTodo(expired, { kind: "delivery", event: answers.claim }).kind).toBe("rejected");
  expect(accepted(transitionTodo(expired, lost))).toEqual(expired);
}, 30000);

test("redelivery keeps attempt history and applies a late receipt only to the old attempt", () => {
  const open = { kind: "open", route: live } satisfies TodoState;
  const winner = accepted(transitionTodo(open, { kind: "answer", answer, target: liveTarget }));
  const claimed = accepted(transitionTodo(winner, { kind: "delivery", event: answers.claim }));
  const unknown = accepted(transitionTodo(claimed, lost));
  expect(accepted(transitionTodo(unknown, lost))).toEqual(unknown);
  const redeliverEvent = { kind: "delivery", event: answers.redeliver } satisfies TodoEvent;
  const redelivered = accepted(transitionTodo(unknown, redeliverEvent));

  expect(redelivered).toMatchObject({
    kind: "answered",
    answer: { attemptId: nextAttempt, deliveryId: nextDelivery },
    arrival: { kind: "recorded" },
    previousAttempts: [
      {
        attemptId: ticket.attemptId,
        deliveryId: ticket.deliveryId,
        arrival: { kind: "uncertain" },
      },
    ],
  });
  expect(accepted(transitionTodo(redelivered, redeliverEvent))).toEqual(redelivered);

  const lateReceipt = { ...answers.received };
  const reconciled = accepted(
    transitionTodo(redelivered, {
      kind: "delivery",
      event: { ...lateReceipt, attemptId: ticket.attemptId, deliveryId: ticket.deliveryId },
    }),
  );
  expect(reconciled).toMatchObject({
    kind: "answered",
    answer: { attemptId: nextAttempt, deliveryId: nextDelivery },
    arrival: { kind: "recorded" },
    previousAttempts: [{ arrival: { kind: "received", proof: answerProof } }],
  });
}, 30000);
test("only a readable question on the same node can fall back to an ordinary message", () => {
  const open = { kind: "open", route: question } satisfies TodoState;
  for (const messageFallback of [
    null,
    { nodeId, questions: [] },
    { nodeId, questions: [{ id: messageId, text: " " }] },
    { nodeId: v.parse(WorkNodeIdSchema, "other"), questions: lost.messageFallback.questions },
  ]) {
    expect(accepted(transitionTodo(open, { ...lost, messageFallback })).kind).toBe("expired");
  }
  const converted = accepted(transitionTodo(open, lost));
  expect(converted).toEqual({
    kind: "open",
    route: { kind: "message", subject: "question", nodeId, questions: [messageId] },
  });
  expect(accepted(transitionTodo(converted, lost))).toEqual(converted);
  const recorded = accepted(transitionTodo(converted, { kind: "answer", answer, target: null }));
  expect(recorded).toMatchObject({
    kind: "answered",
    arrival: { kind: "viaMessage" },
    answer: { content },
  });
  expect(transitionTodo(recorded, { kind: "delivery", event: answers.claim })).toEqual({
    kind: "rejected",
    reason: "routeUnavailable",
  });
}, 30000);
test("secret requests accept only an opaque secret-storage receipt", () => {
  const open = { kind: "open", route: { ...live, subject: "secret" } } satisfies TodoState;
  expect(transitionTodo(open, { kind: "answer", target: liveTarget, answer }).kind).toBe(
    "rejected",
  );
  const stored = accepted(
    transitionTodo(open, {
      kind: "answer",
      target: liveTarget,
      answer: { ...answer, content: { kind: "secretReceipt", commandId: cmd } },
    }),
  );
  expect(stored).toMatchObject({
    kind: "answered",
    answer: { content: { kind: "secretReceipt", commandId: cmd } },
  });
}, 30000);
test("wrong tickets, attempts and native requests cannot confirm an answer", () => {
  const state = {
    kind: "answered",
    route: live,
    answer,
    arrival: arrivals.armed,
    previousAttempts: [],
  } satisfies TodoState;
  for (const event of [
    { ...answers.received, attemptId: nextAttempt },
    { ...answers.received, deliveryId: nextDelivery },
    {
      ...answers.received,
      proof: { ...answerProof, requestId: v.parse(NativeRequestIdSchema, "other") },
    },
  ]) {
    expect(transitionTodo(state, { kind: "delivery", event }).kind).toBe("rejected");
  }
}, 30000);
test("a client can decode the round's actual current phase and the accepted answer's delivery status", () => {
  const base = {
    id: "round",
    threadId: "thread",
    version: "9007199254740993",
    messageId: "body",
    place: "9",
  };
  for (const phase of Object.values(phases)) {
    const wire = JSON.parse(JSON.stringify({ ...base, attempt: { ...ticket, phase } }));
    expect(v.parse(RoundSchema, wire).attempt.phase).toEqual(phase);
  }
  const captureResults: Array<v.InferOutput<typeof CheckpointCaptureSchema>["result"]> = [
    { kind: "ready", worktreeId: v.parse(WorktreeIdSchema, "worktree") },
    { kind: "missing" },
    { kind: "error", reason: "workspace unavailable" },
  ];
  for (const result of captureResults) {
    expect(
      v.parse(CheckpointCaptureSchema, {
        id: "capture",
        roundId: "round",
        attemptId: "first",
        result,
        version: "1",
      }).result,
    ).toEqual(result);
  }
  expect(
    v.safeParse(RoundSchema, { ...base, attempt: { ...ticket, phase: { kind: "futurePhase" } } })
      .success,
  ).toBe(false);
  for (const arrival of Object.values(arrivals)) {
    const state = {
      kind: "answered",
      route: live,
      answer,
      arrival,
      previousAttempts: [],
    } satisfies TodoState;
    expect(
      v.parse(TodoRequestSchema, {
        id: "todo",
        roundId: "round",
        threadId: "thread",
        version: "10",
        body: { kind: "approval", tool: "command", choices: [] },
        state,
      }).state,
    ).toEqual(state);
  }
}, 30000);

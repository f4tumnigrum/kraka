// The round phases, the adapter reports and the table of where each report leads, shared by the
// tests of the round, the queue and the to-do state machines.
import * as v from "valibot";
import {
  AttemptIdSchema,
  CaptureIdSchema,
  CommandIdSchema,
  DeliveryIdSchema,
  MessageIdSchema,
  NativeItemIdSchema,
  NativeRequestIdSchema,
  NativeRootTurnIdSchema,
  NativeSessionIdSchema,
  ObjectVersionSchema,
  RoundIdSchema,
  ThreadIdSchema,
  WorktreeIdSchema,
  type RoundPhase,
} from "@kraka/protocol";
import type { TransitionResult } from "../src/store/result";
import type { RoundReport } from "../src/thread/round";

export const ticket = {
  attemptId: v.parse(AttemptIdSchema, "first"),
  deliveryId: v.parse(DeliveryIdSchema, "first-ticket"),
};
export const secondTicket = {
  attemptId: v.parse(AttemptIdSchema, "second"),
  deliveryId: v.parse(DeliveryIdSchema, "second-ticket"),
};
export const sessionId = v.parse(NativeSessionIdSchema, "session");
export const proof = { sessionId, itemId: v.parse(NativeItemIdSchema, "item") };
export const root = { sessionId, id: v.parse(NativeRootTurnIdSchema, "root"), beganAt: 10 };
export const captureId = v.parse(CaptureIdSchema, "capture");
export const liveTarget = { sessionId, requestId: v.parse(NativeRequestIdSchema, "request") };
export const messageId = v.parse(MessageIdSchema, "message");
export const threadId = v.parse(ThreadIdSchema, "thread");
export const cmd = v.parse(CommandIdSchema, "decision");
export const nextAttempt = v.parse(AttemptIdSchema, "retry");
export const nextDelivery = v.parse(DeliveryIdSchema, "retry-ticket");
const execution = { root, receipt: proof },
  closed = { ...execution, endedAt: 20 };
export const phases = {
  filed: { kind: "filed", gate: "eligible" },
  armed: { kind: "armed" },
  handed: { kind: "handed", wroteAt: 9 },
  recovering: {
    kind: "recovering",
    gate: "eligible",
    action: "inspectInput",
    prior: { kind: "handed", wroteAt: 9 },
  },
  uncertain: { kind: "uncertain", next: "inspectInput" },
  received: { kind: "received", proof },
  working: { kind: "working", ...execution },
  unobserved: { kind: "unobserved", seen: { kind: "root", ...execution }, next: "inspectRoot" },
  closing: { kind: "closing", ...closed, captureId },
  finished: { kind: "finished", ...closed, captureId },
  endedEarly: { kind: "endedEarly", ...closed, reason: "failed" },
  handled: { kind: "handled", handledAt: 10 },
  interrupted: {
    kind: "interrupted",
    ...execution,
    observedAt: 11,
    failure: { kind: "unexpectedExit", code: 7, signal: null },
  },
  notDelivered: { kind: "notDelivered", reason: "userAbandoned", lateReceipt: null },
} satisfies Record<RoundPhase["kind"], RoundPhase>;
export const reports = {
  handled: { ...ticket, kind: "handled", at: 10 },
  sessionLost: {
    ...ticket,
    kind: "sessionLost",
    at: 11,
    failure: { kind: "unexpectedExit", code: 7, signal: null },
  },
  written: { ...ticket, kind: "written", at: 9 },
  received: { ...ticket, kind: "received", proof },
  unknown: { ...ticket, kind: "unknown" },
  refused: { ...ticket, kind: "refused", reason: "refused" },
  absentAfterFence: { ...ticket, kind: "absentAfterFence" },
  observationLost: { ...ticket, kind: "observationLost" },
  rootStarted: { ...ticket, kind: "rootStarted", root },
  rootEnded: { ...ticket, kind: "rootEnded", root, endedAt: 20, outcome: "completed", captureId },
  captureSettled: {
    ...ticket,
    kind: "captureSettled",
    capture: {
      id: captureId,
      roundId: v.parse(RoundIdSchema, "round"),
      attemptId: ticket.attemptId,
      result: { kind: "ready", worktreeId: v.parse(WorktreeIdSchema, "worktree") },
      version: v.parse(ObjectVersionSchema, "1"),
    },
  },
} satisfies Record<RoundReport["kind"], RoundReport>;

export function accepted<T>(result: TransitionResult<T>): T {
  if (result.kind === "rejected") throw Error(`Unexpected refusal: ${result.reason}`);
  return result.value;
}
export type Destinations<S extends string, E extends string> = Record<S, Partial<Record<E, S>>>;
// Empty cells are business refusals. Each entry names the observable destination.
export const roundDestinations: Destinations<RoundPhase["kind"], RoundReport["kind"]> = {
  filed: {},
  armed: {
    handled: "handled",
    written: "handed",
    received: "received",
    unknown: "uncertain",
    refused: "notDelivered",
    rootStarted: "working",
    rootEnded: "closing",
  },
  handed: {
    handled: "handled",
    written: "handed",
    received: "received",
    unknown: "uncertain",
    refused: "notDelivered",
    rootStarted: "working",
    rootEnded: "closing",
  },
  recovering: {
    received: "received",
    unknown: "uncertain",
    refused: "notDelivered",
    absentAfterFence: "filed",
    rootStarted: "working",
    rootEnded: "closing",
  },
  uncertain: {
    received: "received",
    unknown: "uncertain",
    refused: "notDelivered",
    rootStarted: "working",
    rootEnded: "closing",
  },
  received: {
    received: "received",
    rootStarted: "working",
    rootEnded: "closing",
    observationLost: "unobserved",
  },
  working: {
    sessionLost: "interrupted",
    received: "working",
    observationLost: "unobserved",
    rootStarted: "working",
    rootEnded: "closing",
  },
  unobserved: {
    sessionLost: "interrupted",
    received: "unobserved",
    unknown: "unobserved",
    observationLost: "unobserved",
    rootStarted: "working",
    rootEnded: "closing",
  },
  closing: { received: "closing", rootEnded: "closing", captureSettled: "finished" },
  finished: { received: "finished", rootEnded: "finished", captureSettled: "finished" },
  endedEarly: { received: "endedEarly" },
  handled: { handled: "handled" },
  interrupted: { sessionLost: "interrupted" },
  notDelivered: { received: "notDelivered" },
};

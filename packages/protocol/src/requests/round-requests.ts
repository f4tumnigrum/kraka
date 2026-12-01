import * as v from "valibot";
import { unixMilliseconds } from "../common-fields";
import {
  AttemptIdSchema,
  CommandIdSchema,
  ExecutorInstanceIdSchema,
  NativeRootTurnIdSchema,
  NativeSessionIdSchema,
  RoundIdSchema,
  ThreadIdSchema,
} from "../ids";
import { type RequestMethodDefinition, defineRequestMethod } from "./define";

export const RoundTargetPayloadSchema = v.strictObject({
  threadId: ThreadIdSchema,
  attemptId: AttemptIdSchema,
});

export const roundMethods = {
  readStop: defineRequestMethod(
    "round.readStop",
    "thread.view",
    "thread",
    v.strictObject({ threadId: ThreadIdSchema, stopCommandId: CommandIdSchema }),
  ),
  stopRound: defineRequestMethod("round.stop", "thread.send", "thread", RoundTargetPayloadSchema),
  forceStopRound: defineRequestMethod(
    "round.forceStop",
    "thread.send",
    "thread",
    v.pipe(
      v.strictObject({
        threadId: ThreadIdSchema,
        roundId: RoundIdSchema,
        attemptId: AttemptIdSchema,
        stopCommandId: CommandIdSchema,
      }),
      v.description(
        "Names the ordinary stop that timed out. The envelope command ID identifies this force operation.",
      ),
    ),
  ),
  readForceStop: defineRequestMethod(
    "round.forceStopStatus",
    "thread.view",
    "thread",
    v.strictObject({ threadId: ThreadIdSchema, forceCommandId: CommandIdSchema }),
  ),
} as const satisfies Readonly<Record<string, RequestMethodDefinition>>;

export const StopResultSchema = v.strictObject({
  kind: v.literal("stopResult"),
  stopCommandId: CommandIdSchema,
  threadId: ThreadIdSchema,
  roundId: RoundIdSchema,
  attemptId: AttemptIdSchema,
  instanceId: ExecutorInstanceIdSchema,
  epoch: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
  sessionId: NativeSessionIdSchema,
  rootId: NativeRootTurnIdSchema,
  requestedAt: unixMilliseconds,
  dispatchedAt: v.nullable(unixMilliseconds),
  reachedAt: v.nullable(unixMilliseconds),
  timedOutAt: v.nullable(unixMilliseconds),
  disposition: v.picklist(["pending", "unconfirmed", "stopped", "alreadyEnded"]),
});

export type StopResult = v.InferOutput<typeof StopResultSchema>;

export const ForceStopOutcomeSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("releasing") }),
  v.strictObject({ kind: v.literal("released"), releasedAt: unixMilliseconds }),
  v.strictObject({ kind: v.literal("killed"), exitedAt: unixMilliseconds }),
  v.strictObject({
    kind: v.literal("shared"),
    sharedWithThreadIds: v.array(ThreadIdSchema),
  }),
]);

export type ForceStopOutcome = v.InferOutput<typeof ForceStopOutcomeSchema>;

export const ForceStopViewSchema = v.pipe(
  v.strictObject({
    kind: v.literal("forceStop"),
    forceCommandId: CommandIdSchema,
    stopCommandId: CommandIdSchema,
    threadId: ThreadIdSchema,
    roundId: RoundIdSchema,
    attemptId: AttemptIdSchema,
    instanceId: ExecutorInstanceIdSchema,
    epoch: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
    sessionId: NativeSessionIdSchema,
    rootId: NativeRootTurnIdSchema,
    requestedAt: unixMilliseconds,
    dispatchedAt: v.nullable(unixMilliseconds),
    outcome: v.nullable(ForceStopOutcomeSchema),
  }),
  v.description(
    "Progress of one force operation on the native process, kept apart from the round phase. The outcome is null until the process owner answers. Only a confirmed exit after the targeted action reads killed. A shared process keeps running and lists the other threads the reader may view.",
  ),
);

export type ForceStopView = v.InferOutput<typeof ForceStopViewSchema>;

export const roundRequestResults = [StopResultSchema, ForceStopViewSchema] as const;

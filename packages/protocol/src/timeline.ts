import * as v from "valibot";
import {
  AttemptIdSchema,
  ExecutorInstanceIdSchema,
  NativeItemIdSchema,
  NativeRequestIdSchema,
  NativeRootTurnIdSchema,
  NativeSessionIdSchema,
  ObjectVersionSchema,
  RoundIdSchema,
  SyncPositionSchema,
  ThreadIdSchema,
  TimelineItemIdSchema,
} from "./ids";

export const TIMELINE_DETAIL_MINOR = 5;
export const TOOL_FACTS_MINOR = 8;

const time = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const epoch = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
const source = {
  instanceId: ExecutorInstanceIdSchema,
  nativeSessionId: NativeSessionIdSchema,
  epoch,
  eventId: v.pipe(v.string(), v.minLength(1)),
  sourceId: v.pipe(v.string(), v.minLength(1)),
};
export const NativeObservationRelationshipSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("root"), nativeRootTurnId: NativeRootTurnIdSchema }),
  v.strictObject({ kind: v.literal("item"), nativeItemId: NativeItemIdSchema }),
  v.strictObject({ kind: v.literal("request"), nativeRequestId: NativeRequestIdSchema }),
]);
const assignment = v.variant("kind", [
  v.strictObject({ kind: v.literal("session") }),
  v.strictObject({
    kind: v.literal("attempt"),
    attemptId: AttemptIdSchema,
    relationship: NativeObservationRelationshipSchema,
  }),
]);

export const ExecutorSessionObservationPayloadSchema = v.strictObject({
  category: v.picklist(["turn", "content", "toolActivity", "request", "history", "other"]),
  observedAt: time,
  redactedSummary: v.string(),
});
export const ExecutorSessionObservationSchema = v.strictObject({
  kind: v.literal("executorObservation"),
  id: TimelineItemIdSchema,
  threadId: ThreadIdSchema,
  source: v.strictObject(source),
  ...ExecutorSessionObservationPayloadSchema.entries,
  assignment,
  createdPosition: SyncPositionSchema,
  version: ObjectVersionSchema,
});
export const ToolKindSchema = v.picklist([
  "read",
  "search",
  "edit",
  "command",
  "fetch",
  "webSearch",
  "agent",
  "plan",
  "other",
]);
export const ToolIdentitySchema = v.strictObject({
  name: v.pipe(v.string(), v.minLength(1)),
  kind: ToolKindSchema,
  subject: v.nullable(v.string()),
});
const factCount = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const factText = v.nullable(v.string());
const ToolFactsSchema = v.variant("kind", [
  v.strictObject({
    kind: v.literal("command"),
    cwd: factText,
    background: v.boolean(),
    durationMs: v.nullable(factCount),
  }),
  v.strictObject({
    kind: v.literal("edit"),
    insertions: v.nullable(factCount),
    deletions: v.nullable(factCount),
  }),
  v.strictObject({
    kind: v.literal("read"),
    path: factText,
    startLine: v.nullable(factCount),
    lineCount: v.nullable(factCount),
  }),
  v.strictObject({
    kind: v.literal("search"),
    pattern: factText,
    scope: factText,
    matches: v.nullable(factCount),
  }),
  v.strictObject({
    kind: v.literal("webSearch"),
    query: factText,
    sources: v.nullable(factCount),
  }),
  v.strictObject({
    kind: v.literal("fetch"),
    url: factText,
    status: v.nullable(factCount),
  }),
  v.strictObject({
    kind: v.literal("agent"),
    childThreadId: v.nullable(ThreadIdSchema),
    taskId: factText,
  }),
]);
export const ToolActivityHistoryItemSchema = v.strictObject({
  kind: v.literal("toolActivity"),
  id: TimelineItemIdSchema,
  threadId: ThreadIdSchema,
  source: v.strictObject({ ...source, callId: NativeItemIdSchema }),
  assignment,
  phase: v.picklist(["started", "progress", "ended"]),
  inputSummary: v.nullable(v.string()),
  outputSummary: v.nullable(v.string()),
  tool: v.optional(ToolIdentitySchema),
  status: v.optional(v.picklist(["running", "completed", "failed", "unknown"])),
  exitCode: v.optional(v.nullable(v.pipe(v.number(), v.safeInteger()))),
  changedFiles: v.optional(v.pipe(v.number(), v.safeInteger(), v.minValue(0))),
  endedAt: v.optional(v.nullable(time)),
  facts: v.optional(
    v.pipe(
      ToolFactsSchema,
      v.description(
        "What is known about the call beyond its subject, in the variant of the tool's kind; a plan or other tool has none. Each text is at most 240 characters. A count is null until the call ends and stays null when it cannot be read from the call's result. durationMs is the time the executor reports, never a measured one. Sent from protocol minor 8.",
      ),
    ),
  ),
  parentItemId: v.optional(
    v.pipe(
      v.nullable(TimelineItemIdSchema),
      v.description(
        "Present only on a call a sub-agent made: the timeline item of the agent call that started the sub-agent, or null when that call was never recorded. An item that has it is sent only from protocol minor 8.",
      ),
    ),
  ),
  createdAt: time,
  createdPosition: SyncPositionSchema,
  version: ObjectVersionSchema,
});
export const ReasoningHistoryItemSchema = v.strictObject({
  kind: v.literal("reasoning"),
  id: TimelineItemIdSchema,
  threadId: ThreadIdSchema,
  source: v.strictObject({ ...source, itemId: NativeItemIdSchema }),
  assignment,
  text: v.string(),
  state: v.picklist(["streaming", "final"]),
  truncated: v.boolean(),
  createdAt: time,
  createdPosition: SyncPositionSchema,
  version: ObjectVersionSchema,
});
export const PlanHistoryItemSchema = v.strictObject({
  kind: v.literal("plan"),
  id: TimelineItemIdSchema,
  threadId: ThreadIdSchema,
  roundId: RoundIdSchema,
  attemptId: AttemptIdSchema,
  steps: v.array(
    v.strictObject({
      id: v.string(),
      text: v.string(),
      state: v.picklist(["pending", "active", "complete"]),
    }),
  ),
  createdAt: time,
  updatedAt: time,
  createdPosition: SyncPositionSchema,
  version: ObjectVersionSchema,
});
export const TimelineItemSchema = v.variant("kind", [
  ExecutorSessionObservationSchema,
  ToolActivityHistoryItemSchema,
  ReasoningHistoryItemSchema,
  PlanHistoryItemSchema,
]);
export type ExecutorSessionObservationPayload = v.InferOutput<
  typeof ExecutorSessionObservationPayloadSchema
>;
export type ExecutorSessionObservation = v.InferOutput<typeof ExecutorSessionObservationSchema>;
export type ToolActivityHistoryItem = v.InferOutput<typeof ToolActivityHistoryItemSchema>;
export type ReasoningHistoryItem = v.InferOutput<typeof ReasoningHistoryItemSchema>;
export type PlanHistoryItem = v.InferOutput<typeof PlanHistoryItemSchema>;
export type TimelineItem = v.InferOutput<typeof TimelineItemSchema>;
export function sendsTimelineItem(item: TimelineItem, minor: number) {
  if (item.kind === "toolActivity")
    return minor >= TOOL_FACTS_MINOR || item.parentItemId === undefined;
  return minor >= TIMELINE_DETAIL_MINOR || (item.kind !== "reasoning" && item.kind !== "plan");
}
export type ToolKind = v.InferOutput<typeof ToolKindSchema>;
export type ToolIdentity = v.InferOutput<typeof ToolIdentitySchema>;
export type ToolFacts = v.InferOutput<typeof ToolFactsSchema>;
export function toolActivityForProtocol(
  item: ToolActivityHistoryItem,
  minor: number,
): ToolActivityHistoryItem {
  if (minor >= TOOL_FACTS_MINOR) return item;
  const { facts, parentItemId, ...known } = item;
  const sent = facts === undefined && parentItemId === undefined ? item : known;
  if (minor >= TIMELINE_DETAIL_MINOR) return sent;
  const { tool, status, exitCode, changedFiles, endedAt, ...legacy } = sent;
  return legacy;
}
export type NativeObservationRelationship = v.InferOutput<
  typeof NativeObservationRelationshipSchema
>;
export const timelineSchemas = {
  ExecutorSessionObservationPayload: ExecutorSessionObservationPayloadSchema,
  ExecutorSessionObservation: ExecutorSessionObservationSchema,
  ToolKind: ToolKindSchema,
  ToolIdentity: ToolIdentitySchema,
  ToolFacts: ToolFactsSchema,
  ToolActivityHistoryItem: ToolActivityHistoryItemSchema,
  ReasoningHistoryItem: ReasoningHistoryItemSchema,
  PlanHistoryItem: PlanHistoryItemSchema,
  TimelineItem: TimelineItemSchema,
};

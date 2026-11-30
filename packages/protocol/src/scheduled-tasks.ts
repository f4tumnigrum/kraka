import * as v from "valibot";
import { PermissionModeSchema } from "./access";
import { ChildModelSchema } from "./executor-tools";
import {
  AttemptIdSchema,
  CommandIdSchema,
  DeliveryIdSchema,
  ExecutorInstanceIdSchema,
  MessageIdSchema,
  ObjectVersionSchema,
  PrincipalIdSchema,
  ProjectIdSchema,
  QueuePositionSchema,
  RoundIdSchema,
  ScheduledTaskIdSchema,
  SubscriptionIdSchema,
  SyncPositionSchema,
  ThreadIdSchema,
} from "./ids";

const unixMilliseconds = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const counter = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const title = v.pipe(v.string(), v.minLength(1), v.maxLength(512));
const prompt = v.pipe(v.string(), v.minLength(1), v.maxLength(262_144));

/** The environment owns these values. A client shows them and never schedules from its own clock. */
export const SCHEDULE_LIMITS = {
  minimumIntervalMs: 60_000,
  lateGraceMs: 600_000,
  scanIntervalMs: 5_000,
  dueHintMs: 600_000,
  observeRoundMs: 86_400_000,
} as const;
export const SCHEDULE_RULE_FORMAT = 1;

const hour = v.pipe(v.number(), v.safeInteger(), v.minValue(0), v.maxValue(23));
const minute = v.pipe(v.number(), v.safeInteger(), v.minValue(0), v.maxValue(59));
const weekdays = v.pipe(
  v.array(v.pipe(v.number(), v.safeInteger(), v.minValue(0), v.maxValue(6))),
  v.minLength(1),
  v.maxLength(7),
  v.check((days) => new Set(days).size === days.length, "Weekdays must be distinct"),
  v.description("Sunday is 0. An omitted list means every day."),
);
const interval = v.strictObject({
  kind: v.literal("interval"),
  everyMs: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
});
const localTime = { hour, minute, weekdays: v.optional(weekdays) };

/** A caller names a local time or an instant. The environment freezes its own zone and stores UTC. */
export const ScheduleRuleInputSchema = v.variant("kind", [
  interval,
  v.strictObject({ kind: v.literal("calendar"), ...localTime }),
  v.strictObject({
    kind: v.literal("once"),
    at: v.pipe(
      v.string(),
      v.regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/),
      v.description("An instant with an explicit UTC offset."),
    ),
  }),
]);
export type ScheduleRuleInput = v.InferOutput<typeof ScheduleRuleInputSchema>;

export const ScheduleRuleSchema = v.variant("kind", [
  interval,
  v.strictObject({
    kind: v.literal("calendar"),
    zone: v.pipe(v.string(), v.minLength(1), v.maxLength(128)),
    ...localTime,
  }),
  v.strictObject({ kind: v.literal("once"), at: unixMilliseconds }),
  v.pipe(
    v.strictObject({
      kind: v.literal("unavailable"),
      format: counter,
      reason: v.picklist(["unrecognizedFormat", "unresolvedZone"]),
    }),
    v.description(
      "The stored rule is kept for inspection. This reader cannot schedule from it, so the task has no next time.",
    ),
  ),
]);
export type ScheduleRule = v.InferOutput<typeof ScheduleRuleSchema>;

export const ScheduleTargetSchema = v.variant("kind", [
  v.pipe(
    v.strictObject({ kind: v.literal("continueThread"), threadId: v.nullable(ThreadIdSchema) }),
    v.description(
      "A null thread is created and bound by the first successful dispatch, then reused.",
    ),
  ),
  v.strictObject({ kind: v.literal("newThread") }),
]);
export type ScheduleTarget = v.InferOutput<typeof ScheduleTargetSchema>;

export const ScheduleSelectionSchema = v.strictObject({
  instanceId: v.nullable(ExecutorInstanceIdSchema),
  model: v.nullable(ChildModelSchema),
  workspace: v.picklist(["projectRoot", "isolated"]),
  mode: v.nullable(PermissionModeSchema),
});
export type ScheduleSelection = v.InferOutput<typeof ScheduleSelectionSchema>;

export const ScheduleTriggerKeySchema = v.variant("kind", [
  v.strictObject({
    kind: v.literal("scheduled"),
    scheduleRevision: ObjectVersionSchema,
    dueAt: unixMilliseconds,
  }),
  v.strictObject({ kind: v.literal("manual"), commandId: CommandIdSchema }),
]);
export type ScheduleTriggerKey = v.InferOutput<typeof ScheduleTriggerKeySchema>;

/** Queue acceptance is a dispatch outcome. What the round did afterwards is read from the round state. */
export const ScheduleDispatchSchema = v.variant("kind", [
  v.strictObject({
    kind: v.literal("queued"),
    commandId: CommandIdSchema,
    threadId: ThreadIdSchema,
    messageId: MessageIdSchema,
    roundId: RoundIdSchema,
    attemptId: AttemptIdSchema,
    deliveryId: DeliveryIdSchema,
    createdThread: v.boolean(),
  }),
  v.strictObject({
    kind: v.literal("coalesced"),
    threadId: ThreadIdSchema,
    messageId: MessageIdSchema,
    roundId: RoundIdSchema,
  }),
  v.strictObject({ kind: v.literal("missed"), lateByMs: unixMilliseconds }),
  v.strictObject({ kind: v.literal("unauthorized") }),
  v.strictObject({
    kind: v.literal("failed"),
    commandId: CommandIdSchema,
    reason: v.pipe(v.string(), v.minLength(1), v.maxLength(256)),
  }),
]);
export type ScheduleDispatch = v.InferOutput<typeof ScheduleDispatchSchema>;

export const ScheduleRoundStateSchema = v.picklist([
  "queued",
  "working",
  "succeeded",
  "failed",
  "stopped",
  "notDelivered",
  "unknown",
  "unconfirmed",
]);
export type ScheduleRoundState = v.InferOutput<typeof ScheduleRoundStateSchema>;

export const ScheduledRoundSchema = v.pipe(
  v.strictObject({
    state: ScheduleRoundStateSchema,
    place: QueuePositionSchema,
    held: v.boolean(),
    attemptId: AttemptIdSchema,
    deliveryId: DeliveryIdSchema,
    startedAt: v.nullable(unixMilliseconds),
    endedAt: v.nullable(unixMilliseconds),
  }),
  v.description(
    "The last committed observation of the round this trigger queued. A start time appears only with native root evidence.",
  ),
);
export type ScheduledRound = v.InferOutput<typeof ScheduledRoundSchema>;

export const ScheduledTriggerSchema = v.strictObject({
  taskId: ScheduledTaskIdSchema,
  key: ScheduleTriggerKeySchema,
  source: v.picklist(["timer", "manual"]),
  creator: PrincipalIdSchema,
  actor: v.nullable(PrincipalIdSchema),
  dueAt: unixMilliseconds,
  recordedAt: unixMilliseconds,
  dispatch: ScheduleDispatchSchema,
  selection: v.nullable(ScheduleSelectionSchema),
  round: v.nullable(ScheduledRoundSchema),
  changed: SyncPositionSchema,
});
export type ScheduledTrigger = v.InferOutput<typeof ScheduledTriggerSchema>;

/** The version counts changes to the definition and state. Dispatch bookkeeping is ordered by `changed`. */
export const ScheduledTaskSchema = v.strictObject({
  id: ScheduledTaskIdSchema,
  projectId: ProjectIdSchema,
  title,
  prompt,
  enabled: v.boolean(),
  target: ScheduleTargetSchema,
  rule: ScheduleRuleSchema,
  selection: ScheduleSelectionSchema,
  resolved: v.nullable(ScheduleSelectionSchema),
  creator: PrincipalIdSchema,
  version: ObjectVersionSchema,
  scheduleRevision: ObjectVersionSchema,
  nextDueAt: v.nullable(unixMilliseconds),
  dispatchCount: counter,
  lastTrigger: v.nullable(ScheduleTriggerKeySchema),
  lastResult: v.nullable(ScheduleRoundStateSchema),
  state: v.picklist(["active", "retired", "deleted"]),
  createdAt: unixMilliseconds,
  changed: SyncPositionSchema,
});
export type ScheduledTask = v.InferOutput<typeof ScheduledTaskSchema>;

const selectionInput = v.strictObject({
  instanceId: v.optional(v.nullable(ExecutorInstanceIdSchema)),
  model: v.optional(v.nullable(ChildModelSchema)),
  workspace: v.optional(v.picklist(["projectRoot", "isolated"])),
  mode: v.optional(v.nullable(PermissionModeSchema)),
});
const taskVersion = { taskId: ScheduledTaskIdSchema, expectedVersion: ObjectVersionSchema };
export const ScheduleCreateSchema = v.strictObject({
  projectId: ProjectIdSchema,
  title,
  prompt,
  enabled: v.boolean(),
  target: ScheduleTargetSchema,
  rule: ScheduleRuleInputSchema,
  selection: v.optional(selectionInput),
});
export const ScheduleEditSchema = v.strictObject({
  ...taskVersion,
  title: v.optional(title),
  prompt: v.optional(prompt),
  target: v.optional(ScheduleTargetSchema),
  rule: v.optional(ScheduleRuleInputSchema),
  selection: v.optional(selectionInput),
});
export const ScheduleListSchema = v.pipe(
  v.strictObject({
    projectId: v.nullable(ProjectIdSchema),
    inactive: v.optional(v.boolean()),
    after: v.optional(SyncPositionSchema),
  }),
  v.description(
    "Without a position this lists active tasks and each one's latest trigger. With one it returns every task and trigger changed after it, including deleted tasks.",
  ),
);
export const ScheduleSubscribeSchema = v.strictObject({
  subscriptionId: SubscriptionIdSchema,
  projectId: v.nullable(ProjectIdSchema),
});
export const ScheduleReadTriggerSchema = v.strictObject({
  taskId: ScheduledTaskIdSchema,
  key: ScheduleTriggerKeySchema,
});
export const SchedulePauseSchema = v.strictObject(taskVersion);
export const ScheduleResumeSchema = v.pipe(
  v.strictObject({ ...taskVersion, rule: v.optional(ScheduleRuleInputSchema) }),
  v.description("A one-time task resumes only with a new future instant."),
);
export const ScheduleRunNowSchema = v.strictObject({ taskId: ScheduledTaskIdSchema });
export const ScheduleDeleteSchema = v.strictObject(taskVersion);

const pageFields = {
  position: SyncPositionSchema,
  tasks: v.array(ScheduledTaskSchema),
  triggers: v.array(ScheduledTriggerSchema),
};
/**
 * A subscriber is told that rows it may read changed up to this position. It reads them with
 * `schedule.list` after its installed position, so every page comes from one committed view.
 */
export const ScheduledTasksChangedSchema = v.strictObject({
  kind: v.literal("schedule.changed"),
  subscriptionId: SubscriptionIdSchema,
  position: SyncPositionSchema,
});
export type ScheduledTasksChanged = v.InferOutput<typeof ScheduledTasksChangedSchema>;
export const scheduleResults = [
  v.strictObject({
    kind: v.literal("scheduledTask"),
    task: ScheduledTaskSchema,
    position: SyncPositionSchema,
  }),
  v.strictObject({
    kind: v.literal("scheduledTaskPage"),
    subscriptionId: v.nullable(SubscriptionIdSchema),
    ...pageFields,
  }),
  v.strictObject({
    kind: v.literal("scheduledTrigger"),
    trigger: ScheduledTriggerSchema,
    task: ScheduledTaskSchema,
    position: SyncPositionSchema,
  }),
] as const;
export const ScheduleFailureSchema = v.variant("kind", [
  v.pipe(
    v.strictObject({
      kind: v.literal("scheduleConflict"),
      taskId: ScheduledTaskIdSchema,
      current: ScheduledTaskSchema,
    }),
    v.description("The expected version is stale. The current visible task is returned."),
  ),
  v.strictObject({ kind: v.literal("scheduleBusy"), taskId: ScheduledTaskIdSchema }),
  v.strictObject({
    kind: v.literal("scheduleRefused"),
    reason: v.picklist([
      "intervalTooShort",
      "instantNotFuture",
      "zoneUnresolved",
      "targetUnavailable",
      "selectionUnavailable",
      "ruleUnavailable",
    ]),
  }),
]);
export type ScheduleFailure = v.InferOutput<typeof ScheduleFailureSchema>;

export const scheduledTaskSchemas = {
  ScheduleRuleInput: ScheduleRuleInputSchema,
  ScheduleRule: ScheduleRuleSchema,
  ScheduleTarget: ScheduleTargetSchema,
  ScheduleSelection: ScheduleSelectionSchema,
  ScheduleTriggerKey: ScheduleTriggerKeySchema,
  ScheduleDispatch: ScheduleDispatchSchema,
  ScheduledRound: ScheduledRoundSchema,
  ScheduledTrigger: ScheduledTriggerSchema,
  ScheduledTask: ScheduledTaskSchema,
  ScheduledTasksChanged: ScheduledTasksChangedSchema,
  ScheduleFailure: ScheduleFailureSchema,
};

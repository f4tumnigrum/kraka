import * as v from "valibot";
import {
  AttemptIdSchema,
  CommandIdSchema,
  DeliveryIdSchema,
  NativeRootTurnIdSchema,
  ObjectVersionSchema,
  RoundIdSchema,
  ThreadIdSchema,
} from "./ids";

const text = v.pipe(v.string(), v.minLength(1));
const time = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const revision = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const observed = v.picklist(["active", "completed", "failed", "stopped"]);

/** A member changes only on its own native evidence. A stop request never changes it. */
export const WorkflowMemberSchema = v.strictObject({
  memberId: NativeRootTurnIdSchema,
  run: v.nullable(text),
  state: observed,
});
/** The request is recorded apart from what the executor later reports for the run. */
export const WorkflowStopSchema = v.strictObject({
  commandId: CommandIdSchema,
  deliveryId: DeliveryIdSchema,
  requestedAt: time,
  delivery: v.variant("kind", [
    v.strictObject({ kind: v.picklist(["requested", "accepted", "unknown"]) }),
    v.strictObject({ kind: v.literal("refused"), reason: text }),
  ]),
});
const activity = {
  threadId: ThreadIdSchema,
  roundId: RoundIdSchema,
  attemptId: AttemptIdSchema,
  version: ObjectVersionSchema,
};
/** The native task and run identify one coordinator. Display names can repeat. */
export const WorkflowActivitySchema = v.strictObject({
  ...activity,
  coordinatorId: NativeRootTurnIdSchema,
  run: text,
  name: v.nullable(text),
  state: v.picklist(["running", "completed", "failed", "stopped"]),
  stop: v.nullable(WorkflowStopSchema),
  members: v.array(WorkflowMemberSchema),
});
/** An ordinary native subtask. A workflow stop cannot address it. */
export const NativeTaskActivitySchema = v.strictObject({
  ...activity,
  taskId: NativeRootTurnIdSchema,
  run: v.nullable(text),
  state: observed,
});
export const WorkflowTargetSchema = v.strictObject({
  threadId: ThreadIdSchema,
  attemptId: AttemptIdSchema,
  coordinatorId: NativeRootTurnIdSchema,
  expectedRun: text,
});
/** A positive wait returns at the first committed revision after the one the caller holds. */
export const WorkflowReadSchema = v.strictObject({
  threadId: ThreadIdSchema,
  attemptId: AttemptIdSchema,
  afterRevision: v.nullable(revision),
  waitMs: v.pipe(revision, v.maxValue(45000)),
});
export const WorkflowStopResultSchema = v.strictObject({
  kind: v.literal("workflowStop"),
  workflow: WorkflowActivitySchema,
});
export const WorkflowActivityResultSchema = v.strictObject({
  kind: v.literal("workflowActivity"),
  threadId: ThreadIdSchema,
  attemptId: AttemptIdSchema,
  revision,
  workflows: v.array(WorkflowActivitySchema),
  nativeTasks: v.array(NativeTaskActivitySchema),
});
export type WorkflowMember = v.InferOutput<typeof WorkflowMemberSchema>;
export type WorkflowStop = v.InferOutput<typeof WorkflowStopSchema>;
export type WorkflowActivity = v.InferOutput<typeof WorkflowActivitySchema>;
export type NativeTaskActivity = v.InferOutput<typeof NativeTaskActivitySchema>;
export type WorkflowTarget = v.InferOutput<typeof WorkflowTargetSchema>;
export type WorkflowActivityResult = v.InferOutput<typeof WorkflowActivityResultSchema>;

export const workflowSchemas = {
  WorkflowMember: WorkflowMemberSchema,
  WorkflowStop: WorkflowStopSchema,
  WorkflowActivity: WorkflowActivitySchema,
  NativeTaskActivity: NativeTaskActivitySchema,
  WorkflowTarget: WorkflowTargetSchema,
  WorkflowRead: WorkflowReadSchema,
};

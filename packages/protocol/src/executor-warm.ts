import * as v from "valibot";
import { PermissionModeSchema } from "./access";
import { ChildModelSchema } from "./executor-tools";
import { ExecutorInstanceIdSchema, ProjectIdSchema } from "./ids";

export const EXECUTOR_WARM_MINOR = 21;

export const ExecutorWarmRequestSchema = v.strictObject({
  projectId: ProjectIdSchema,
  instanceId: ExecutorInstanceIdSchema,
  model: v.pipe(
    v.nullable(ChildModelSchema),
    v.description("The model thread.start would name, or null for the instance's own choice."),
  ),
  mode: v.pipe(
    PermissionModeSchema,
    v.description("The permission mode thread.start would request."),
  ),
});
export type ExecutorWarmRequest = v.InferOutput<typeof ExecutorWarmRequestSchema>;

export const ExecutorWarmedSchema = v.pipe(
  v.strictObject({ kind: v.literal("executorWarmed") }),
  v.description(
    "The environment took note of the hint. It says nothing about whether a process was started.",
  ),
);

export const executorWarmSchemas = {
  ExecutorWarmRequest: ExecutorWarmRequestSchema,
  ExecutorWarmed: ExecutorWarmedSchema,
} as const;

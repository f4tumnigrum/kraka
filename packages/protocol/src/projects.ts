import * as v from "valibot";
import { CommandIdSchema, ProjectIdSchema, WorktreeGenerationSchema } from "./ids";
import { ProjectSchema } from "./objects";

const text = v.pipe(v.string(), v.minLength(1));
const count = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const hostPath = v.pipe(v.string(), v.regex(/^(?:\/|[A-Za-z]:[\\/]|\\\\[^\\]+\\[^\\]+)/));

export const ProjectInitializeSchema = v.strictObject({
  projectId: ProjectIdSchema,
  directoryId: text,
  generation: WorktreeGenerationSchema,
});
export const STARTER_FILE_LIMIT = 256;
export const StarterFileSchema = v.strictObject({ path: text, text: v.string() });
export const ProjectCreateSchema = v.strictObject({
  parentPath: hostPath,
  name: text,
  files: v.pipe(v.array(StarterFileSchema), v.maxLength(STARTER_FILE_LIMIT)),
});
export const ProjectCloneSchema = v.strictObject({ source: text, destination: hostPath });
export const PROJECT_CREATION_WAIT_LIMIT_MS = 45_000;
export const ProjectCreationReadSchema = v.strictObject({
  operationId: CommandIdSchema,
  after: v.nullable(count),
  waitMs: v.pipe(count, v.maxValue(PROJECT_CREATION_WAIT_LIMIT_MS)),
});
export const ProjectCreationCancelSchema = v.strictObject({ operationId: CommandIdSchema });

export const ProjectCreationStageSchema = v.picklist([
  "validating",
  "writing",
  "cloning",
  "verifying",
  "registering",
]);
export const ProjectCreationFailureSchema = v.picklist([
  "invalidName",
  "parentUnavailable",
  "absolutePath",
  "traversal",
  "duplicatePath",
  "existingFile",
  "writeFailed",
  "sourceUnavailable",
  "destinationOccupied",
  "gitFailed",
  "verificationFailed",
  "ownershipUnconfirmed",
  "interrupted",
]);
export const ProjectCreationProgressSchema = v.strictObject({
  phase: text,
  percent: v.nullable(v.pipe(count, v.maxValue(100))),
  completed: v.nullable(count),
  total: v.nullable(count),
});
export const ProjectCreationStateSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("queued") }),
  v.strictObject({
    kind: v.literal("started"),
    stage: ProjectCreationStageSchema,
    progress: v.nullable(ProjectCreationProgressSchema),
  }),
  v.strictObject({ kind: v.literal("completed"), project: ProjectSchema }),
  v.strictObject({
    kind: v.literal("failed"),
    stage: ProjectCreationStageSchema,
    reason: ProjectCreationFailureSchema,
    path: v.optional(text),
  }),
  v.strictObject({ kind: v.literal("cancelled"), stage: ProjectCreationStageSchema }),
]);
export const ProjectCreationSchema = v.strictObject({
  operationId: CommandIdSchema,
  operation: v.picklist(["initialize", "create", "clone"]),
  sequence: count,
  state: ProjectCreationStateSchema,
});
export type StarterFile = v.InferOutput<typeof StarterFileSchema>;
export type ProjectCreationStage = v.InferOutput<typeof ProjectCreationStageSchema>;
export type ProjectCreationFailure = v.InferOutput<typeof ProjectCreationFailureSchema>;
export type ProjectCreationProgress = v.InferOutput<typeof ProjectCreationProgressSchema>;
export type ProjectCreationState = v.InferOutput<typeof ProjectCreationStateSchema>;
export type ProjectCreation = v.InferOutput<typeof ProjectCreationSchema>;
export function isSettledProjectCreation(state: ProjectCreationState) {
  return state.kind === "completed" || state.kind === "failed" || state.kind === "cancelled";
}
export const projectSchemas = {
  ProjectCreation: ProjectCreationSchema,
  ProjectCreationState: ProjectCreationStateSchema,
  ProjectCreationProgress: ProjectCreationProgressSchema,
  StarterFile: StarterFileSchema,
};

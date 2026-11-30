import * as v from "valibot";
import {
  AttemptIdSchema,
  CommandIdSchema,
  EnvironmentIdSchema,
  ProjectIdSchema,
  ThreadIdSchema,
  WorktreeGenerationSchema,
  WorktreeIdSchema,
} from "./ids";
import { GitObjectIdSchema } from "./checkpoints";
import {
  WorktreeBranchNamingSchema,
  WorktreeLocationSchema,
  WorktreeSubmodulesSchema,
} from "./settings";
import { ProcessIdentitySchema } from "./terminal";

const name = v.pipe(v.string(), v.minLength(1));
const prior = v.variant("kind", [
  v.strictObject({ kind: v.literal("first") }),
  v.strictObject({
    kind: v.literal("rebuild"),
    previousHead: v.nullable(GitObjectIdSchema),
    oldFiles: v.literal("notRestored"),
  }),
]);
export const WorktreeOriginSchema = v.union([
  v.strictObject({
    kind: v.picklist(["selected", "localBranch", "remoteTracking", "projectHead"]),
    ref: name,
    commit: GitObjectIdSchema,
    prior,
  }),
  v.strictObject({ kind: v.literal("empty"), prior }),
]);
export type WorktreeOrigin = v.InferOutput<typeof WorktreeOriginSchema>;
export const WorktreeSetupSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("queued") }),
  v.strictObject({ kind: v.literal("started"), attemptId: AttemptIdSchema }),
  v.strictObject({ kind: v.literal("unknown"), attemptId: AttemptIdSchema }),
  v.strictObject({ kind: v.literal("failed"), attemptId: AttemptIdSchema, reason: name }),
]);
const origin = WorktreeOriginSchema;
const ready = v.strictObject({
  kind: v.literal("ready"),
  origin,
  setup: v.picklist(["passed", "skipped"]),
});
export const WorktreePhaseSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("absent"), previousHead: v.nullable(GitObjectIdSchema) }),
  v.strictObject({ kind: v.literal("building"), origin }),
  v.strictObject({ kind: v.literal("preparing"), origin, script: WorktreeSetupSchema }),
  ready,
  v.strictObject({
    kind: v.literal("removing"),
    saved: ready,
    checkedHead: v.nullable(GitObjectIdSchema),
  }),
]);
export type WorktreePhase = v.InferOutput<typeof WorktreePhaseSchema>;
export const WorktreeAddressSchema = v.strictObject({
  environmentId: EnvironmentIdSchema,
  projectId: ProjectIdSchema,
  worktreeId: WorktreeIdSchema,
  threadId: ThreadIdSchema,
});
export type WorktreeAddress = v.InferOutput<typeof WorktreeAddressSchema>;
export const WorktreeStatusSchema = v.strictObject({
  ...WorktreeAddressSchema.entries,
  branch: name,
  generation: WorktreeGenerationSchema,
  operationId: CommandIdSchema,
  phase: WorktreePhaseSchema,
});
export type WorktreeStatus = v.InferOutput<typeof WorktreeStatusSchema>;
export const WorktreeViewSchema = v.strictObject({
  status: WorktreeStatusSchema,
  availability: v.picklist(["usable", "unavailable", "needsInspection"]),
});
export type WorktreeView = v.InferOutput<typeof WorktreeViewSchema>;
export const WorktreeRetainedSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("occupied") }),
  v.strictObject({ kind: v.literal("files"), paths: v.tupleWithRest([name], name) }),
  v.strictObject({ kind: v.literal("unpublished") }),
  v.strictObject({ kind: v.literal("uncertain") }),
]);
export type WorktreeRetained = v.InferOutput<typeof WorktreeRetainedSchema>;
const existingTask = v.strictObject({
  projectId: ProjectIdSchema,
  threadId: ThreadIdSchema,
  worktreeId: WorktreeIdSchema,
  branch: name,
  baseRef: v.nullable(name),
});
export const WorktreePrepareSchema = v.union([
  existingTask,
  v.strictObject({
    projectId: ProjectIdSchema,
    worktreeId: WorktreeIdSchema,
    /** Null leaves the name to the branch naming setting read with the claim. */
    branch: v.nullable(name),
    baseRef: name,
  }),
]);
export const WorktreeSelectionSchema = v.strictObject({
  kind: v.literal("worktreeBaseSelected"),
  projectId: ProjectIdSchema,
  worktreeId: WorktreeIdSchema,
  branch: v.nullable(name),
  baseRef: name,
  commit: GitObjectIdSchema,
});
/** The checkout a new claim is started from. The generation is the one the client last verified. */
export const WorktreeSourceSchema = v.strictObject({
  worktreeId: WorktreeIdSchema,
  generation: WorktreeGenerationSchema,
});
export type WorktreeSource = v.InferOutput<typeof WorktreeSourceSchema>;
const fromCheckout = {
  projectId: ProjectIdSchema,
  worktreeId: WorktreeIdSchema,
  /** Null leaves the name to the branch naming setting read with the claim. */
  branch: v.nullable(name),
  /** Null starts from the project HEAD. Either choice resolves to one commit at first acceptance. */
  baseRef: v.nullable(name),
  source: WorktreeSourceSchema,
};
/** Names the source checkout whose settings the next thread.start for this worktree ID reads. */
export const WorktreePrepareFromCheckoutSchema = v.strictObject(fromCheckout);
export const WorktreeSourceSelectionSchema = v.strictObject({
  kind: v.literal("worktreeSourceSelected"),
  ...fromCheckout,
});
export const WorktreeCleanSchema = v.strictObject({
  projectId: ProjectIdSchema,
  threadId: ThreadIdSchema,
  worktreeId: WorktreeIdSchema,
  generation: WorktreeGenerationSchema,
});
export const WorktreeRetrySchema = v.strictObject({
  ...WorktreeCleanSchema.entries,
  previousAttemptId: AttemptIdSchema,
});
/** A stopped or replaced attempt is not cancelled. The attempt ID selects one launched setup process. */
export const WorktreeCancelSetupSchema = v.strictObject({
  ...WorktreeCleanSchema.entries,
  attemptId: AttemptIdSchema,
});
/** The host resolves a path to its managed claim. Clients then address cleanup by identity and generation. */
export const WorktreeInspectSchema = v.strictObject({
  projectId: ProjectIdSchema,
  target: v.variant("kind", [
    v.strictObject({ kind: v.literal("worktree"), worktreeId: WorktreeIdSchema }),
    v.strictObject({ kind: v.literal("path"), path: name }),
  ]),
});
/** One Git or setup child of this generation. An unknown exit keeps the checkout unavailable. */
export const WorktreeChildSchema = v.strictObject({
  step: v.picklist(["branch", "registration", "checkout", "submodules", "setup", "removal"]),
  attemptId: v.nullable(AttemptIdSchema),
  process: ProcessIdentitySchema,
  exit: v.variant("kind", [
    v.strictObject({ kind: v.literal("running") }),
    v.strictObject({ kind: v.literal("exited"), code: v.pipe(v.number(), v.safeInteger()) }),
    v.strictObject({ kind: v.literal("cancelled"), reason: v.picklist(["requested", "deadline"]) }),
    v.strictObject({ kind: v.literal("unknown") }),
  ]),
});
export type WorktreeChild = v.InferOutput<typeof WorktreeChildSchema>;
/** What a removal attempt could not do. The message is the tail of what Git or the host reported. */
const removalError = v.strictObject({
  code: name,
  path: v.nullable(name),
  message: v.optional(v.pipe(v.string(), v.maxLength(1024))),
});
export const WorktreeCleanupSchema = v.variant("kind", [
  v.strictObject({
    kind: v.literal("pending"),
    /** Removal attempts so far. Absent before the first one. */
    attempts: v.optional(v.pipe(v.number(), v.safeInteger(), v.minValue(1))),
    /** Why the last attempt left the directory behind. The next start of the environment tries again. */
    lastError: v.optional(removalError),
  }),
  v.strictObject({
    kind: v.literal("retained"),
    reason: WorktreeRetainedSchema,
    /** Present when Git itself refused the removal and changed nothing. */
    lastError: v.optional(removalError),
  }),
  v.strictObject({ kind: v.literal("removed"), previousHead: v.nullable(GitObjectIdSchema) }),
]);
export type WorktreeCleanup = v.InferOutput<typeof WorktreeCleanupSchema>;
/** Null settings mean the claim predates recorded settings. Current settings do not describe it. */
export const WorktreeDetailSchema = v.strictObject({
  path: name,
  settings: v.nullable(
    v.strictObject({
      worktreeLocation: WorktreeLocationSchema,
      worktreeBranchNaming: WorktreeBranchNamingSchema,
      worktreeSubmodules: WorktreeSubmodulesSchema,
    }),
  ),
  users: v.array(ThreadIdSchema),
  children: v.array(WorktreeChildSchema),
  /** The tail of the latest setup attempt's combined output. Later attempts replace it. */
  output: v.nullable(
    v.strictObject({ attemptId: AttemptIdSchema, truncated: v.boolean(), text: v.string() }),
  ),
  cleanup: v.nullable(WorktreeCleanupSchema),
});
export type WorktreeDetail = v.InferOutput<typeof WorktreeDetailSchema>;
export const worktreeSchemas = {
  WorktreeView: WorktreeViewSchema,
  WorktreeGeneration: WorktreeGenerationSchema,
  WorktreeOrigin: WorktreeOriginSchema,
  WorktreePhase: WorktreePhaseSchema,
  WorktreeAddress: WorktreeAddressSchema,
  WorktreeStatus: WorktreeStatusSchema,
  WorktreeRetained: WorktreeRetainedSchema,
  WorktreeChild: WorktreeChildSchema,
  WorktreeCleanup: WorktreeCleanupSchema,
  WorktreeDetail: WorktreeDetailSchema,
};

import * as v from "valibot";
import {
  CommandIdSchema,
  ProjectIdSchema,
  ThreadIdSchema,
  WorktreeGenerationSchema,
  WorktreeIdSchema,
} from "./ids";
import { GitObjectIdSchema } from "./git-types";
import { DirectoryBindingSchema } from "./workspace";

const name = v.pipe(v.string(), v.minLength(1));
const source = v.strictObject({ directoryId: name, generation: WorktreeGenerationSchema });
export const WorkspaceMoveRequestSchema = v.strictObject({
  threadId: ThreadIdSchema,
  source,
  worktreeId: WorktreeIdSchema,
  branch: v.nullable(name),
});
export type WorkspaceMoveRequest = v.InferOutput<typeof WorkspaceMoveRequestSchema>;
export const WorkspaceMoveReadSchema = v.strictObject({
  threadId: ThreadIdSchema,
  operationId: CommandIdSchema,
});
export const WorkspaceMoveStatusSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("preparing") }),
  v.strictObject({ kind: v.literal("moved"), binding: DirectoryBindingSchema, path: name }),
  v.strictObject({
    kind: v.literal("superseded"),
    binding: v.nullable(DirectoryBindingSchema),
  }),
  v.strictObject({
    kind: v.literal("failed"),
    reason: v.picklist([
      "setupFailed",
      "setupUnknown",
      "ownershipUnconfirmed",
      "targetUnavailable",
    ]),
  }),
]);
export type WorkspaceMoveStatus = v.InferOutput<typeof WorkspaceMoveStatusSchema>;
export const WorkspaceMoveSchema = v.strictObject({
  operationId: CommandIdSchema,
  threadId: ThreadIdSchema,
  projectId: ProjectIdSchema,
  source,
  worktreeId: WorktreeIdSchema,
  generation: WorktreeGenerationSchema,
  branch: name,
  commit: GitObjectIdSchema,
  status: WorkspaceMoveStatusSchema,
});
export type WorkspaceMove = v.InferOutput<typeof WorkspaceMoveSchema>;
export const workspaceMoveSchemas = {
  WorkspaceMoveRequest: WorkspaceMoveRequestSchema,
  WorkspaceMoveRead: WorkspaceMoveReadSchema,
  WorkspaceMoveStatus: WorkspaceMoveStatusSchema,
  WorkspaceMove: WorkspaceMoveSchema,
};

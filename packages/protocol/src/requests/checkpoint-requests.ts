import * as v from "valibot";
import {
  DialogueRollbackTargetSchema,
  DiffRequestSchema,
  DiffResultSchema,
  RollbackProgressSchema,
  RollbackTargetSchema,
} from "../checkpoints";
import { positiveCounter } from "../common-fields";
import { CommandIdSchema, ThreadIdSchema } from "../ids";
import { InputContentSchema } from "../input-content";
import { type RequestMethodDefinition, defineRequestMethod } from "./define";

const originalRollback = { threadId: ThreadIdSchema, operationId: CommandIdSchema };

const retryPart = v.strictObject({ ...originalRollback, expectedExecution: positiveCounter });

export const checkpointMethods = {
  previewRollback: defineRequestMethod(
    "checkpoint.previewRollback",
    "thread.view",
    "thread",
    v.strictObject({
      target: DialogueRollbackTargetSchema,
      mode: v.picklist(["dialogue", "files", "both"]),
    }),
  ),
  inspectRollback: defineRequestMethod(
    "checkpoint.readRollbackPart",
    "thread.view",
    "thread",
    v.strictObject({ ...originalRollback, part: v.picklist(["dialogue", "files"]) }),
  ),
  retryRollbackDialogue: defineRequestMethod(
    "checkpoint.retryDialogue",
    "thread.send",
    "thread",
    retryPart,
  ),
  retryRollbackFiles: defineRequestMethod(
    "checkpoint.retryFiles",
    "workspace.change",
    "thread",
    retryPart,
  ),
  readDiff: defineRequestMethod(
    "checkpoint.diff",
    "thread.view",
    "thread",
    v.strictObject({ query: DiffRequestSchema, cursor: v.nullable(v.string()) }),
  ),
  rollbackDialogue: defineRequestMethod(
    "checkpoint.rollbackDialogue",
    "thread.send",
    "thread",
    DialogueRollbackTargetSchema,
  ),
  restoreFiles: defineRequestMethod(
    "checkpoint.restoreFiles",
    "workspace.change",
    "thread",
    RollbackTargetSchema,
  ),
  rollbackBoth: defineRequestMethod(
    "checkpoint.rollback",
    "thread.send",
    "thread",
    RollbackTargetSchema,
    ["workspace.change"],
  ),
} as const satisfies Readonly<Record<string, RequestMethodDefinition>>;

export const checkpointRequestResults = [
  v.strictObject({ kind: v.literal("checkpointDiff"), diff: DiffResultSchema }),
  v.strictObject({
    kind: v.literal("rollbackPreview"),
    rewind: v.picklist(["verified", "unsupported", "unknown"]),
    restoreFiles: v.boolean(),
    maySubmit: v.boolean(),
  }),
  v.strictObject({
    kind: v.literal("checkpointRollback"),
    progress: RollbackProgressSchema,
    draft: v.optional(InputContentSchema),
  }),
] as const;

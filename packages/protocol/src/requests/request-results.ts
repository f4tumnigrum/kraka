import * as v from "valibot";
import { AuthorizationFailureSchema } from "../access";
import { UsageWindowTooWideSchema } from "../account-usage";
import { AttachmentRefusalSchema } from "../attachments";
import { ExecutorDisabledSchema, ExecutorRefusedSchema } from "../executor-setup";
import { BranchOperationRefusalSchema } from "../git-branches";
import {
  CommandIdSchema,
  ObjectVersionSchema,
  ThreadIdSchema,
  WorktreeGenerationSchema,
  WorktreeIdSchema,
} from "../ids";
import { TodoRequestSchema } from "../objects";
import { PreviewRefusalSchema } from "../preview";
import { ProjectRefusalSchema } from "../projects";
import { QueueConflictSchema } from "../queue-changes";
import { ScheduleFailureSchema } from "../scheduled-tasks";
import { SettingWriteFailureSchema } from "../settings";
import { ModeLimitedSchema } from "../thread-mode";
import { WorkspaceRefusalSchema } from "../workspace";
import { WorktreeViewSchema } from "../worktrees";
import { accessRequestResults } from "./access-requests";
import { appRequestResults } from "./app-requests";
import { attachmentRequestResults } from "./attachment-requests";
import { checkpointRequestResults } from "./checkpoint-requests";
import { deviceRequestResults } from "./device-requests";
import { executorRequestResults } from "./executor-requests";
import { forgeRequestResults } from "./forge-requests";
import { gitRequestResults } from "./git-requests";
import { inputRequestResults } from "./input-requests";
import { previewRequestResults } from "./preview-requests";
import { projectRequestResults } from "./project-requests";
import { roundRequestResults } from "./round-requests";
import { scheduleRequestResults } from "./schedule-requests";
import { settingsRequestResults } from "./settings-requests";
import { subscriptionRequestResults } from "./subscription-requests";
import { terminalRequestResults } from "./terminal-requests";
import { threadRequestResults } from "./thread-requests";
import { todoRequestResults } from "./todo-requests";
import { workspaceRequestResults } from "./workspace-requests";
import { worktreeRequestResults } from "./worktree-requests";

export const RequestResultSchema = v.variant("kind", [
  ...accessRequestResults,
  ...appRequestResults,
  ...attachmentRequestResults,
  ...checkpointRequestResults,
  ...deviceRequestResults,
  ...executorRequestResults,
  ...forgeRequestResults,
  ...gitRequestResults,
  ...inputRequestResults,
  ...previewRequestResults,
  ...projectRequestResults,
  ...roundRequestResults,
  ...scheduleRequestResults,
  ...settingsRequestResults,
  ...subscriptionRequestResults,
  ...terminalRequestResults,
  ...threadRequestResults,
  ...todoRequestResults,
  ...workspaceRequestResults,
  ...worktreeRequestResults,
  v.strictObject({
    kind: v.literal("actionAccepted"),
    supportedFields: v.optional(v.array(v.string())),
  }),
]);

export type RequestResult = v.InferOutput<typeof RequestResultSchema>;

export const CommandReceiptSchema = v.variant("kind", [
  v.strictObject({
    kind: v.literal("accepted"),
    commandId: CommandIdSchema,
    result: RequestResultSchema,
  }),
  v.strictObject({
    kind: v.literal("rejected"),
    commandId: CommandIdSchema,
    failure: v.union([
      AuthorizationFailureSchema,
      QueueConflictSchema,
      v.strictObject({
        kind: v.literal("worktreeRestoreFailed"),
        threadId: ThreadIdSchema,
        worktreeId: WorktreeIdSchema,
        generation: WorktreeGenerationSchema,
        reason: v.picklist(["sourceUnavailable", "ownershipUnconfirmed", "setupFailed"]),
        view: WorktreeViewSchema,
      }),
      v.strictObject({
        kind: v.literal("threadVersionConflict"),
        threadId: ThreadIdSchema,
        currentVersion: ObjectVersionSchema,
      }),
      SettingWriteFailureSchema,
      AttachmentRefusalSchema,
      PreviewRefusalSchema,
      ...ScheduleFailureSchema.options,
      v.strictObject({ kind: v.literal("todoChanged"), current: TodoRequestSchema }),
      v.strictObject({
        kind: v.picklist([
          "unsupported",
          "notFound",
          "crossRepository",
          "invalidState",
          "idConflict",
          "expired",
          "queueHeld",
          "notQueueHead",
          "unsafeToRetry",
          "cursorExpired",
          "staleSequence",
          "invalidProof",
          "sizeMismatch",
        ]),
      }),
      BranchOperationRefusalSchema,
      WorkspaceRefusalSchema,
      UsageWindowTooWideSchema,
      ProjectRefusalSchema,
      ExecutorDisabledSchema,
      ExecutorRefusedSchema,
      ModeLimitedSchema,
    ]),
  }),
  v.strictObject({
    kind: v.literal("programError"),
    commandId: CommandIdSchema,
    code: v.literal("internalError"),
  }),
]);

export type CommandReceipt = v.InferOutput<typeof CommandReceiptSchema>;

export const requestResultSchemas = { CommandReceipt: CommandReceiptSchema } as const;

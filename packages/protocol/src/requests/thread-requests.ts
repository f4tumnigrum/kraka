import * as v from "valibot";
import { PermissionModeSchema } from "../access";
import { UsageReadSchema } from "../account-usage";
import {
  AttentionFactsSchema,
  AttentionHistoryResultSchema,
  AttentionObjectResultSchema,
  AttentionReadSchema,
} from "../attention";
import { safeCounter } from "../common-fields";
import { ContextOperationReceiptSchema } from "../context-operations";
import {
  CheckoutResultSchema,
  ChildLaunchSchema,
  ChildModelSchema,
  ChildReceiptSchema,
  ChildResultTransferSchema,
  ChildStatusSchema,
} from "../executor-tools";
import { TextReturnResultSchema } from "../handoffs";
import {
  AttemptIdSchema,
  ChildTaskIdSchema,
  CommandIdSchema,
  DeliveryIdSchema,
  ExecutorInstanceIdSchema,
  HistoryAnchorIdSchema,
  MessageIdSchema,
  ObjectVersionSchema,
  ProjectIdSchema,
  RoundIdSchema,
  SubscriptionIdSchema,
  SyncCursorSchema,
  ThreadIdSchema,
  WorktreeGenerationSchema,
  WorktreeIdSchema,
} from "../ids";
import { InputContentSchema } from "../input-content";
import {
  SessionBindingSchema,
  SessionPreviewIdSchema,
  sessionResults,
} from "../session-transitions";
import {
  EarlierSettledPageSchema,
  EarlierSettledRequestSchema,
  ThreadChangeSchema,
  ThreadSummarySchema,
} from "../thread-list";
import { ThreadModeRequestSchema, ThreadModeSetSchema } from "../thread-mode";
import { ThreadPageRequestSchema, ThreadPageSchema } from "../thread-pages";
import {
  SearchLocateRequestSchema,
  SearchLocationSchema,
  SearchPageSchema,
  SearchRequestSchema,
} from "../thread-search";
import {
  WorkflowActivityResultSchema,
  WorkflowReadSchema,
  WorkflowStopResultSchema,
  WorkflowTargetSchema,
} from "../workflows";
import {
  WorkspaceMoveReadSchema,
  WorkspaceMoveRequestSchema,
  WorkspaceMoveSchema,
} from "../workspace-moves";
import { WorktreeCleanupSchema } from "../worktrees";
import { WritingGenerateSchema, WritingResultSchema } from "../writing";
import { type RequestMethodDefinition, defineRequestMethod } from "./define";

const ThreadStartPayloadSchema = v.strictObject({
  projectId: ProjectIdSchema,
  worktreeId: v.nullable(WorktreeIdSchema),
  requestedMode: v.optional(PermissionModeSchema),
  instanceId: v.optional(ExecutorInstanceIdSchema),
  permission: v.optional(PermissionModeSchema),
  model: v.optional(ChildModelSchema),
  content: InputContentSchema,
});

export const parent = { threadId: ThreadIdSchema };

const childTask = { ...parent, taskId: ChildTaskIdSchema };

export const threadMethods = {
  readEarlierSettled: defineRequestMethod(
    "thread.readEarlierSettled",
    "thread.view",
    "authorizationTarget",
    EarlierSettledRequestSchema,
  ),
  readThreadPage: defineRequestMethod(
    "thread.readPage",
    "thread.view",
    "authorizationTarget",
    ThreadPageRequestSchema,
  ),
  searchThreads: defineRequestMethod(
    "thread.search",
    "thread.view",
    "authorizationTarget",
    SearchRequestSchema,
  ),
  locateSearchHit: defineRequestMethod(
    "thread.locateHit",
    "thread.view",
    "thread",
    SearchLocateRequestSchema,
  ),
  changeThreadLifecycle: defineRequestMethod(
    "thread.changeLifecycle",
    "thread.send",
    "thread",
    v.strictObject({ ...parent, baseVersion: ObjectVersionSchema, change: ThreadChangeSchema }),
    ["thread.view"],
  ),
  previewSession: defineRequestMethod(
    "thread.previewSession",
    "thread.view",
    "thread",
    v.strictObject({
      threadId: ThreadIdSchema,
      sourceRoundId: v.nullable(RoundIdSchema),
      targetInstanceId: ExecutorInstanceIdSchema,
      model: ChildModelSchema,
      proposedInput: InputContentSchema,
      expectedBinding: v.nullable(SessionBindingSchema),
    }),
  ),
  switchSession: defineRequestMethod(
    "thread.switchSession",
    "thread.send",
    "thread",
    v.strictObject({ previewId: SessionPreviewIdSchema }),
  ),
  readSessionTransition: defineRequestMethod(
    "thread.readSessionTransition",
    "thread.view",
    "thread",
    v.strictObject({ threadId: ThreadIdSchema, operationId: CommandIdSchema }),
  ),
  forkThread: defineRequestMethod(
    "thread.fork",
    "thread.send",
    "thread",
    v.strictObject({ sourceThreadId: ThreadIdSchema, sourceRoundId: RoundIdSchema }),
    ["thread.view"],
  ),
  readRelationships: defineRequestMethod(
    "thread.readRelationships",
    "thread.view",
    "thread",
    v.strictObject({ threadId: ThreadIdSchema }),
  ),
  compactThread: defineRequestMethod(
    "thread.compact",
    "thread.send",
    "thread",
    v.strictObject({ threadId: ThreadIdSchema, instructions: v.nullable(v.string()) }),
  ),
  clearThread: defineRequestMethod(
    "thread.clear",
    "thread.send",
    "thread",
    v.strictObject({ threadId: ThreadIdSchema }),
  ),
  inspectCheckout: defineRequestMethod(
    "thread.inspectCheckout",
    "thread.view",
    "thread",
    v.strictObject(parent),
  ),
  moveCheckout: defineRequestMethod(
    "thread.moveCheckout",
    "workspace.change",
    "thread",
    WorkspaceMoveRequestSchema,
    ["thread.view"],
  ),
  readCheckoutMove: defineRequestMethod(
    "thread.readCheckoutMove",
    "thread.view",
    "thread",
    WorkspaceMoveReadSchema,
  ),
  launchChildren: defineRequestMethod(
    "thread.launchChildren",
    "thread.send",
    "thread",
    v.strictObject({
      ...parent,
      mode: v.picklist(["topLevel", "delegate"]),
      items: v.tupleWithRest([ChildLaunchSchema], ChildLaunchSchema),
    }),
  ),
  readChild: defineRequestMethod(
    "thread.readChild",
    "thread.view",
    "thread",
    v.strictObject({ ...childTask, waitMs: v.pipe(safeCounter, v.maxValue(45000)) }),
  ),
  cancelChild: defineRequestMethod(
    "thread.cancelChild",
    "thread.send",
    "thread",
    v.strictObject(childTask),
  ),
  stopChildren: defineRequestMethod(
    "thread.stopChildren",
    "thread.send",
    "thread",
    v.pipe(
      v.strictObject(parent),
      v.description(
        "Stops every unfinished delegated child of the thread, and their own children, and leaves the thread's own round running. Accepted from protocol minor 9.",
      ),
    ),
  ),
  stopWorkflow: defineRequestMethod(
    "thread.stopWorkflow",
    "thread.send",
    "thread",
    WorkflowTargetSchema,
  ),
  readWorkflows: defineRequestMethod(
    "thread.readWorkflows",
    "thread.view",
    "thread",
    WorkflowReadSchema,
  ),
  readAttention: defineRequestMethod(
    "attention.read",
    "thread.view",
    "thread",
    v.pipe(
      AttentionReadSchema,
      v.description(
        "Answers the current selection with the thread's attentionFacts as the list subscription would carry them for this reader: the thread as root and its descendants the reader may view. The object and since selections are rejected with unsupported.",
      ),
    ),
  ),
  readUsage: defineRequestMethod(
    "thread.readUsage",
    "thread.view",
    "thread",
    v.strictObject({ threadId: ThreadIdSchema }),
  ),
  generateWriting: defineRequestMethod(
    "writing.generate",
    "thread.send",
    "project",
    v.pipe(
      WritingGenerateSchema,
      v.description(
        "Requires thread.send on the named thread, or on the project when no thread is named. A purpose with no selected model is rejected with invalidState.",
      ),
    ),
  ),
  deleteThread: defineRequestMethod(
    "thread.delete",
    "thread.send",
    "thread",
    v.strictObject({ threadId: ThreadIdSchema, baseVersion: ObjectVersionSchema }),
  ),
  setThreadMode: defineRequestMethod(
    "thread.setMode",
    "thread.send",
    "thread",
    v.pipe(
      ThreadModeRequestSchema,
      v.description(
        "From protocol minor 20. Changes the permission mode the thread's rounds start in: the thread object's requestedMode, which every later round, every scheduled run of the thread and every device reading the thread sees. baseVersion is the thread object's version; a stale one is refused with threadVersionConflict. A mode above the lowest of the requester's grant ceiling, the bound executor instance's ceiling and the modes its session policy supports is refused with modeLimited; a lower mode than the current one is always accepted. A delegated child thread keeps the mode it was given. A running round whose executor can change permission during a run is asked to take the new mode as the executor declares and effectiveAt says when; otherwise, or while an approval of the round waits for an answer, the round keeps its mode and effectiveAt is nextTurn. Answers threadModeSet.",
      ),
    ),
    ["thread.view"],
  ),
  renameThread: defineRequestMethod(
    "thread.rename",
    "thread.send",
    "thread",
    v.strictObject({ threadId: ThreadIdSchema, title: v.pipe(v.string(), v.minLength(1)) }),
  ),
  startThread: defineRequestMethod(
    "thread.start",
    "thread.send",
    "project",
    ThreadStartPayloadSchema,
  ),
  markThreadRead: defineRequestMethod(
    "thread.markRead",
    "thread.view",
    "thread",
    v.strictObject({
      threadId: ThreadIdSchema,
      subscriptionId: SubscriptionIdSchema,
      cursor: SyncCursorSchema,
    }),
  ),
  readHistoryPage: defineRequestMethod(
    "thread.readHistory",
    "thread.view",
    "thread",
    v.strictObject({
      threadId: ThreadIdSchema,
      anchor: v.nullable(HistoryAnchorIdSchema),
      streamId: v.pipe(v.number(), v.safeInteger(), v.minValue(1), v.maxValue(2_147_483_647)),
    }),
  ),
} as const satisfies Readonly<Record<string, RequestMethodDefinition>>;

export const threadRequestResults = [
  UsageReadSchema,
  ...sessionResults,
  ContextOperationReceiptSchema,
  ThreadModeSetSchema,
  v.strictObject({
    kind: v.literal("threadRenamed"),
    threadId: ThreadIdSchema,
    version: ObjectVersionSchema,
  }),
  TextReturnResultSchema,
  WritingResultSchema,
  v.strictObject({ kind: v.literal("earlierSettled"), page: EarlierSettledPageSchema }),
  v.strictObject({ kind: v.literal("threadPage"), page: ThreadPageSchema }),
  v.strictObject({ kind: v.literal("threadSearch"), page: SearchPageSchema }),
  v.strictObject({ kind: v.literal("threadHitLocated"), location: SearchLocationSchema }),
  v.strictObject({ kind: v.literal("threadChanged"), summary: ThreadSummarySchema }),
  v.strictObject({ kind: v.literal("checkoutObserved"), checkout: CheckoutResultSchema }),
  v.strictObject({ kind: v.literal("workspaceMove"), move: WorkspaceMoveSchema }),
  v.strictObject({ kind: v.literal("childrenAccepted"), items: v.array(ChildReceiptSchema) }),
  v.strictObject({ kind: v.literal("childStatus"), child: ChildStatusSchema }),
  v.strictObject({
    kind: v.literal("childrenStopped"),
    threadId: ThreadIdSchema,
    stopped: v.pipe(
      safeCounter,
      v.description("How many unfinished delegated children were cancelled or asked to stop."),
    ),
  }),
  v.strictObject({ kind: v.literal("childResultTransfer"), transfer: ChildResultTransferSchema }),
  WorkflowStopResultSchema,
  WorkflowActivityResultSchema,
  v.strictObject({
    kind: v.literal("threadDeleted"),
    threadId: ThreadIdSchema,
    version: ObjectVersionSchema,
    deletedAt: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
    cancelledRounds: v.array(RoundIdSchema),
    stoppingRounds: v.array(RoundIdSchema),
    worktree: v.nullable(
      v.strictObject({
        worktreeId: WorktreeIdSchema,
        generation: WorktreeGenerationSchema,
        cleanup: WorktreeCleanupSchema,
      }),
    ),
  }),
  AttentionHistoryResultSchema,
  AttentionObjectResultSchema,
  v.strictObject({ kind: v.literal("attentionFacts"), facts: AttentionFactsSchema }),
  v.strictObject({
    kind: v.literal("threadStarted"),
    threadId: ThreadIdSchema,
    messageId: MessageIdSchema,
    roundId: RoundIdSchema,
    attemptId: AttemptIdSchema,
    deliveryId: DeliveryIdSchema,
  }),
  v.strictObject({
    kind: v.literal("historyReadStarted"),
    streamId: v.pipe(v.number(), v.safeInteger(), v.minValue(1), v.maxValue(2_147_483_647)),
  }),
] as const;

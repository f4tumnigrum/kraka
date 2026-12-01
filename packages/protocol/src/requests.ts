import { PermissionModeSchema } from "./access";
import { RegistrationInputSchema, ExecutorRefreshedSchema } from "./executor-instance";
import {
  ThreadChangeSchema,
  EarlierSettledRequestSchema,
  EarlierSettledPageSchema,
  ThreadSummarySchema,
} from "./thread-list";
import { ThreadPageRequestSchema, ThreadPageSchema } from "./thread-pages";
import {
  SearchLocateRequestSchema,
  SearchLocationSchema,
  SearchPageSchema,
  SearchRequestSchema,
} from "./thread-search";
import {
  SessionBindingSchema,
  SessionPreviewIdSchema,
  sessionResults,
} from "./session-transitions";
import { TextReturnResultSchema } from "./handoffs";
import { WritingGenerateSchema, WritingResultSchema } from "./writing";
import {
  ImportNativeSessionPayloadSchema,
  ListNativeSessionsPayloadSchema,
  nativeSessionResults,
} from "./native-sessions";
import { AccountQuotaSnapshotSchema, UsageReadSchema } from "./account-usage";
import { ContextOperationReceiptSchema } from "./context-operations";
import { ToolActivityReadResultSchema } from "./tool-activity";
import {
  WorkflowActivityResultSchema,
  WorkflowReadSchema,
  WorkflowStopResultSchema,
  WorkflowTargetSchema,
} from "./workflows";
import {
  AccessPageRequestSchema,
  AccessChangeSchema,
  UnusedInviteSchema,
} from "./access-management";
import {
  ForgeIssueReadRequestSchema,
  ForgeIssueResultSchema,
  ForgeIssueSearchRequestSchema,
  IssueThreadsRequestSchema,
  ThreadIssueTargetSchema,
  ThreadIssuesRequestSchema,
} from "./forge-issues";
import {
  QueueOrderSchema,
  QueuedTargetSchema,
  QueueUpdateSchema,
  QueueConflictSchema,
} from "./queue-changes";
import { PrivateSecretSubmissionSchema, SecretReceiptSchema } from "./private-secrets";
import { DialogueRollbackTargetSchema } from "./checkpoints";
import {
  AppNoteKeySchema,
  AppNoteSchema,
  AppCallbackSchema,
  AppCallbackResultSchema,
  AppConfirmationSchema,
  CheckoutResultSchema,
  ChildModelSchema,
  ChildLaunchSchema,
  ChildReceiptSchema,
  ChildStatusSchema,
  ChildResultTransferSchema,
} from "./executor-tools";
import {
  GitStatusRequestSchema,
  GitSubscribeSchema,
  GitStatusSchema,
  BrowseWorkspaceSchema,
  ReadWorkspaceFileSchema,
  WorkspaceDirectorySchema,
  WorkspaceFileReadSchema,
  SearchWorkspaceSchema,
  WorkspaceSearchResultSchema,
  WriteWorkspaceFileSchema,
  WorkspaceWriteResultSchema,
  OpenWorkspaceEditorSchema,
  WorkspaceEditorLaunchSchema,
  WorkspaceRefusalSchema,
} from "./workspace";
import {
  BranchCheckoutSchema,
  BranchCreateSchema,
  BranchListSchema,
  BranchOperationResultSchema,
  BranchOperationRefusalSchema,
  BranchPullFastForwardSchema,
} from "./git-branches";
import { UpgradeViewSchema, EnvironmentDescriptionSchema, UpgradeRequestSchema } from "./upgrades";
import {
  ForgeAccountViewSchema,
  ForgeRepositorySchema,
  RepositorySourceSchema,
  ForgePublishSchema,
  ForgeProgressSchema,
  ForgeMarkRequestSchema,
  ForgeWatchSchema,
  ForgeHistorySchema,
  ForgeEditPullSchema,
  ForgeEditProgressSchema,
} from "./forge";
import {
  ForgePullCheckoutRequestSchema,
  ForgePullFileRequestSchema,
  ForgePullListRequestSchema,
  ForgePullLookupRequestSchema,
  ForgePullPageRequestSchema,
  ForgePullResultSchema,
  ForgePullRevisionRequestSchema,
} from "./forge-pulls";
import {
  ForgeFileReadingRequestSchema,
  ForgeFileReadingSchema,
  ForgeReviewWriteRequestSchema,
  ForgeReviewWriteSchema,
} from "./forge-review";
import {
  ForgeCheckLookupRequestSchema,
  ForgeFailedLogRequestSchema,
  ForgeLinkStackRequestSchema,
  ForgeLinksRequestSchema,
  ForgeUnlinkRequestSchema,
  ForgeWatchRequestSchema,
  ForgeWatchResultSchema,
} from "./forge-watch";
import {
  ScheduleCreateSchema,
  ScheduleDeleteSchema,
  ScheduleEditSchema,
  ScheduleFailureSchema,
  ScheduleListSchema,
  SchedulePauseSchema,
  ScheduleReadTriggerSchema,
  ScheduleResumeSchema,
  ScheduleRunNowSchema,
  ScheduleSubscribeSchema,
  scheduleResults,
} from "./scheduled-tasks";
import {
  DiffRequestSchema,
  DiffResultSchema,
  RollbackTargetSchema,
  RollbackProgressSchema,
} from "./checkpoints";
import {
  TerminalOpenSchema,
  TerminalAttachSchema,
  TerminalResizeSchema,
  TerminalControlSchema,
  TerminalControlRequestSchema,
  TerminalWriteSchema,
  TerminalDetachSchema,
  TerminalAckSchema,
  TerminalAddressSchema,
  TerminalSessionSchema,
  TerminalInputReceiptSchema,
} from "./terminal";
import {
  PreviewActSchema,
  PreviewActionResultSchema,
  PreviewListSchema,
  PreviewNavigateSchema,
  PreviewObservationSchema,
  PreviewReadSchema,
  PreviewRefusalSchema,
  PreviewWaitResultSchema,
  PreviewWaitSchema,
  PreviewOpenSchema,
  PreviewReleaseControlSchema,
  PreviewResizeSchema,
  PreviewTakeControlSchema,
  PreviewWatchSchema,
  PreviewFrameAckSchema,
  PreviewTabSnapshotSchema,
} from "./preview";
import { DevelopmentUrlSchema, PortObservationResultSchema } from "./ports";
import {
  WorkspaceMoveReadSchema,
  WorkspaceMoveRequestSchema,
  WorkspaceMoveSchema,
} from "./workspace-moves";
import {
  WorktreePrepareSchema,
  WorktreePrepareFromCheckoutSchema,
  WorktreeSelectionSchema,
  WorktreeSourceSelectionSchema,
  WorktreeRetrySchema,
  WorktreeCleanSchema,
  WorktreeCancelSetupSchema,
  WorktreeInspectSchema,
  WorktreeDetailSchema,
  WorktreeCleanupSchema,
  WorktreeViewSchema,
  WorktreeRetainedSchema,
} from "./worktrees";
import {
  ProjectCloneSchema,
  ProjectCreateSchema,
  ProjectCreationCancelSchema,
  ProjectCreationReadSchema,
  ProjectCreationSchema,
  ProjectInitializeSchema,
} from "./projects";
import * as v from "valibot";
import { StartLoginSchema, LoginTargetSchema, InstanceLoginResultSchema } from "./instance-login";
import {
  RemoteSettingTargetSchema,
  SettingCheckoutSchema,
  remoteSettings,
  uniqueActionIds,
  SettingReadSchema,
  SettingWriteSchema,
  SettingReadResultSchema,
  SettingSavedSchema,
  SettingWriteFailureSchema,
} from "./settings";
import {
  AttentionFactsSchema,
  AttentionReadSchema,
  AttentionHistoryResultSchema,
  AttentionObjectResultSchema,
} from "./attention";
import {
  AuthorizationFailureSchema,
  SessionRejectionReasonSchema,
  AuthorizationTargetSchema,
  DeviceKeySchema,
  PermissionGrantSchema,
  PermissionSetSchema,
  P256PublicKeySchema,
  P256SignatureSchema,
  ActivePrincipalSchema,
  DevicePrincipalSchema,
  ExecutorPrincipalSchema,
  DEFAULT_DEVICE_PERMISSIONS,
  type PermissionItem,
} from "./access";
import {
  AccessGrantIdSchema,
  ChildTaskIdSchema,
  AttemptIdSchema,
  AttachmentIdSchema,
  CommandIdSchema,
  ConnectionChallengeIdSchema,
  ConnectionIdSchema,
  ContentTransferIdSchema,
  DeliveryIdSchema,
  DeviceIdSchema,
  DeviceKeyIdSchema,
  ExecutorInstanceIdSchema,
  NativeSessionIdSchema,
  NativeRootTurnIdSchema,
  ExecutorKeyIdSchema,
  PrincipalIdSchema,
  EnvironmentIdSchema,
  EnvironmentSessionIdSchema,
  HistoryAnchorIdSchema,
  MessageIdSchema,
  ObjectVersionSchema,
  PairingClaimIdSchema,
  PairingInviteIdSchema,
  PairingRequestIdSchema,
  ProjectIdSchema,
  RoundIdSchema,
  SubscriptionIdSchema,
  SyncCursorSchema,
  SyncPassIdSchema,
  TimelineItemIdSchema,
  ThreadIdSchema,
  TodoRequestIdSchema,
  WorktreeIdSchema,
  WorktreeGenerationSchema,
} from "./ids";
import {
  AttachmentReferenceSchema,
  EnvironmentSchema,
  ProjectSchema,
  MessageReferenceSchema,
  ObjectKeySchema,
  TodoRequestSchema,
} from "./objects";
import {
  AttachmentDigestSchema,
  AttachmentDownloadSourceSchema,
  MAX_ATTACHMENT_BYTES,
  AttachmentTargetSchema,
  AttachmentRefusalSchema,
  AttachmentUploadStatusSchema,
  UploadedAttachmentSchema,
} from "./attachments";
import { ExecutorCapabilitiesSchema } from "./executor-capabilities";
import { TransportLimitsSchema } from "./wire/transport-limits";

const unixMilliseconds = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const safeCounter = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const positiveCounter = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
export const ConnectionChallengeSchema = v.pipe(
  v.string(),
  v.minLength(43),
  v.maxLength(43),
  v.regex(/^[A-Za-z0-9_-]+$/),
  v.description("32 random bytes encoded as unpadded base64url."),
);

export const ProtocolVersionSchema = v.strictObject({
  major: v.pipe(v.number(), v.safeInteger(), v.minValue(0), v.maxValue(65_535)),
  minor: v.pipe(v.number(), v.safeInteger(), v.minValue(0), v.maxValue(65_535)),
});
export type ProtocolVersion = v.InferOutput<typeof ProtocolVersionSchema>;

export const PROTOCOL_FEATURES = [
  "strictSchemas",
  "signedRequests",
  "objectReplacementSync",
  "perStreamFlowControl",
  "binaryContentChunks",
  "privateSecretSubmission",
  "queueEditing",
  "timelineItems",
  "directoryDiff",
  "attachmentTransfers",
  "startFromCheckout",
  "forgeConflictHistory",
  "scheduledTasks",
] as const;
export const ProtocolFeatureSchema = v.picklist(PROTOCOL_FEATURES);
export const ProtocolFeatureSetSchema = v.pipe(
  v.array(ProtocolFeatureSchema),
  v.maxLength(PROTOCOL_FEATURES.length),
);

/** Keys identify a registered device or a signer dedicated to one executor invocation. */
export const RequestSignerSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("device"), deviceId: DeviceIdSchema, keyId: DeviceKeyIdSchema }),
  v.strictObject({
    kind: v.literal("executor"),
    principalId: PrincipalIdSchema,
    keyId: ExecutorKeyIdSchema,
  }),
]);

/** The signer signs canonical UTF-8 JSON of all fields except signature. */
export const ClientAuthenticationSchema = v.pipe(
  v.strictObject({
    kind: v.literal("client.authenticate"),
    protocolVersion: ProtocolVersionSchema,
    environmentId: EnvironmentIdSchema,
    connectionId: ConnectionIdSchema,
    challengeId: ConnectionChallengeIdSchema,
    challenge: ConnectionChallengeSchema,
    clientNonce: ConnectionChallengeSchema,
    signer: RequestSignerSchema,
    sequence: positiveCounter,
    features: ProtocolFeatureSetSchema,
    method: v.literal("session.authenticate"),
    signature: P256SignatureSchema,
  }),
  v.description(
    "Signs the UTF-8 canonical JSON of every field except signature. The server must verify the challenge and client nonce on this connection.",
  ),
);
export type ClientAuthentication = v.InferOutput<typeof ClientAuthenticationSchema>;

export const SessionAuthorizedSchema = v.strictObject({
  kind: v.literal("session.authorized"),
  environmentId: EnvironmentIdSchema,
  connectionId: ConnectionIdSchema,
  environmentSessionId: EnvironmentSessionIdSchema,
  principal: ActivePrincipalSchema,
  signer: RequestSignerSchema,
  authorizedAt: unixMilliseconds,
  protocolVersion: ProtocolVersionSchema,
  features: ProtocolFeatureSetSchema,
});
export type SessionAuthorized = v.InferOutput<typeof SessionAuthorizedSchema>;

export const SessionConfigurationSchema = v.strictObject({
  kind: v.literal("session.configuration"),
  upgrade: v.optional(UpgradeViewSchema),
  description: v.optional(EnvironmentDescriptionSchema),
  connectionId: ConnectionIdSchema,
  environmentSessionId: EnvironmentSessionIdSchema,
  environment: EnvironmentSchema,
  version: ObjectVersionSchema,
  transportLimits: TransportLimitsSchema,
  executors: v.array(ExecutorCapabilitiesSchema),
});
export type SessionConfiguration = v.InferOutput<typeof SessionConfigurationSchema>;

export const SessionRejectedSchema = v.strictObject({
  kind: v.literal("session.rejected"),
  reason: SessionRejectionReasonSchema,
});
export type SessionRejected = v.InferOutput<typeof SessionRejectedSchema>;

export const InputContentSchema = v.strictObject({
  text: v.string(),
  references: v.array(MessageReferenceSchema),
  attachments: v.array(AttachmentReferenceSchema),
});
export type InputContent = v.InferOutput<typeof InputContentSchema>;

export const QuestionAnswerSchema = v.strictObject({
  questionKey: v.pipe(v.string(), v.minLength(1), v.maxLength(256)),
  answer: v.pipe(v.string(), v.maxLength(8_192)),
  attachments: v.optional(v.array(AttachmentReferenceSchema)),
});

export const TodoDecisionSchema = v.variant("kind", [
  v.strictObject({
    kind: v.literal("approval"),
    choiceKey: v.pipe(v.string(), v.minLength(1), v.maxLength(256)),
    decision: v.picklist(["allow", "deny", "allowEdited"]),
    scope: v.picklist(["once", "session", "project", "persistent"]),
  }),
  v.strictObject({ kind: v.literal("secret"), receiptCommandId: CommandIdSchema }),
]);

export const TodoReplyContentSchema = v.variant("kind", [
  v.strictObject({
    kind: v.literal("question"),
    answers: v.tupleWithRest([QuestionAnswerSchema], QuestionAnswerSchema),
  }),
  TodoDecisionSchema.options[0],
]);
export type TodoReplyContent = v.InferOutput<typeof TodoReplyContentSchema>;
const DeviceReplyRecordSchema = v.strictObject({
  kind: v.literal("todoAnswerRead"),
  todoRequestId: TodoRequestIdSchema,
  messageId: MessageIdSchema,
  authorId: PrincipalIdSchema,
  deviceId: DeviceIdSchema,
  at: unixMilliseconds,
  content: TodoReplyContentSchema,
});
const ExecutorReplyRecordSchema = v.strictObject({
  kind: v.literal("executorAnswerRead"),
  todoRequestId: TodoRequestIdSchema,
  messageId: MessageIdSchema,
  executor: ExecutorPrincipalSchema,
  at: unixMilliseconds,
  content: TodoReplyContentSchema.options[0],
});
export const TodoReplyRecordSchema = v.variant("kind", [
  DeviceReplyRecordSchema,
  ExecutorReplyRecordSchema,
]);
export type TodoReplyRecord = v.InferOutput<typeof TodoReplyRecordSchema>;

export const MethodTargetSchema = v.picklist([
  "environment",
  "project",
  "thread",
  "authorizationTarget",
  "workspace",
  "subscription",
  "attachment",
]);
export type MethodTarget = v.InferOutput<typeof MethodTargetSchema>;

export type RequestMethodDefinition = {
  readonly method: string;
  readonly permission: PermissionItem;
  readonly additionalPermissions?: readonly PermissionItem[];
  readonly target: MethodTarget;
  readonly schema: v.GenericSchema;
};

/** The caller resolves the signed target first; a combined effect must have every listed right on it. */
export function hasMethodPermissions(
  method: RequestMethodDefinition,
  granted: ReadonlySet<PermissionItem>,
): boolean {
  return (
    granted.has(method.permission) &&
    (method.additionalPermissions ?? []).every((right) => granted.has(right))
  );
}

function defineRequestMethod<
  const TMethod extends string,
  const TPermission extends PermissionItem,
  const TTarget extends MethodTarget,
  TPayload extends v.GenericSchema,
>(
  method: TMethod,
  permission: TPermission,
  target: TTarget,
  payload: TPayload,
  additionalPermissions: readonly PermissionItem[] = [],
) {
  const schema = v.pipe(
    v.strictObject({
      kind: v.literal("signedRequest"),
      protocolVersion: ProtocolVersionSchema,
      environmentId: EnvironmentIdSchema,
      connectionId: ConnectionIdSchema,
      challengeId: ConnectionChallengeIdSchema,
      challenge: ConnectionChallengeSchema,
      signer: RequestSignerSchema,
      sequence: positiveCounter,
      commandId: CommandIdSchema,
      method: v.literal(method),
      payload,
      signature: P256SignatureSchema,
    }),
    v.description(
      `Requires ${[permission, ...additionalPermissions].join(" and ")} on ${target}. Sign the UTF-8 JCS canonical JSON of every field except signature with ECDSA P-256 and SHA-256. Reconnect with a fresh challenge and sequence and retain the command ID.`,
    ),
  );
  return { method, permission, additionalPermissions, target, schema } as const;
}

const ThreadStartPayloadSchema = v.strictObject({
  projectId: ProjectIdSchema,
  worktreeId: v.nullable(WorktreeIdSchema),
  requestedMode: v.optional(PermissionModeSchema),
  instanceId: v.optional(ExecutorInstanceIdSchema),
  permission: v.optional(PermissionModeSchema),
  model: v.optional(ChildModelSchema),
  content: InputContentSchema,
});
const UploadTargetSchema = AttachmentTargetSchema;
const attachmentDownloadAddress = {
  transferId: ContentTransferIdSchema,
  threadId: ThreadIdSchema,
};
const SendInputPayloadSchema = v.strictObject({
  threadId: ThreadIdSchema,
  content: InputContentSchema,
});
const SteerInputPayloadSchema = v.strictObject({
  threadId: ThreadIdSchema,
  attemptId: AttemptIdSchema,
  mode: v.picklist(["queueNext", "insertCurrent", "restartCurrent"]),
  content: InputContentSchema,
});
const RoundTargetPayloadSchema = v.strictObject({
  threadId: ThreadIdSchema,
  attemptId: AttemptIdSchema,
});
const TodoTargetPayloadSchema = v.strictObject({
  threadId: ThreadIdSchema,
  todoRequestId: TodoRequestIdSchema,
});
const subscriptionBase = {
  after: v.nullable(SyncCursorSchema),
  recheckTodos: v.array(TodoRequestIdSchema),
};
const ThreadSubscriptionPayloadSchema = v.strictObject({
  subscriptionId: SubscriptionIdSchema,
  streamId: v.pipe(v.number(), v.safeInteger(), v.minValue(1), v.maxValue(2_147_483_647)),
  threadId: ThreadIdSchema,
  knownWindow: v.array(v.strictObject({ key: ObjectKeySchema, version: ObjectVersionSchema })),
  ...subscriptionBase,
});
const ListSubscriptionPayloadSchema = v.strictObject({
  subscriptionId: SubscriptionIdSchema,
  streamId: v.pipe(v.number(), v.safeInteger(), v.minValue(1), v.maxValue(2_147_483_647)),
  ...subscriptionBase,
  projectId: v.nullable(ProjectIdSchema),
  windowShapeVersion: v.pipe(v.number(), v.safeInteger(), v.minValue(1), v.maxValue(65_535)),
  knownThreads: v.array(v.strictObject({ threadId: ThreadIdSchema, version: ObjectVersionSchema })),
});
const SubscriptionTargetPayloadSchema = v.strictObject({ subscriptionId: SubscriptionIdSchema });

const confirmationCode = v.pipe(v.string(), v.regex(/^\d{6}$/));
const pageNext = v.nullable(v.pipe(v.string(), v.minLength(1)));
const originalRollback = { threadId: ThreadIdSchema, operationId: CommandIdSchema };
const retryPart = v.strictObject({ ...originalRollback, expectedExecution: positiveCounter });
const parent = { threadId: ThreadIdSchema };
const childTask = { ...parent, taskId: ChildTaskIdSchema };
const appNoteEdit = v.strictObject({
  key: AppNoteKeySchema,
  baseVersion: v.nullable(ObjectVersionSchema),
  text: v.string(),
});

export const REQUEST_METHODS = {
  listGrants: defineRequestMethod(
    "access.listGrants",
    "access.give",
    "authorizationTarget",
    AccessPageRequestSchema,
  ),
  listAccessChanges: defineRequestMethod(
    "access.listChanges",
    "access.give",
    "authorizationTarget",
    AccessPageRequestSchema,
  ),
  grantAccess: defineRequestMethod(
    "access.grant",
    "access.give",
    "authorizationTarget",
    v.omit(PermissionGrantSchema, ["grantedBy", "id"]),
  ),
  revokeAccess: defineRequestMethod(
    "access.revoke",
    "access.give",
    "authorizationTarget",
    v.strictObject({ grantId: AccessGrantIdSchema }),
  ),
  listSessions: defineRequestMethod(
    "access.listSessions",
    "access.give",
    "environment",
    v.strictObject({}),
  ),
  appCallback: defineRequestMethod("app.callback", "thread.view", "thread", AppCallbackSchema),
  confirmAppCallback: defineRequestMethod(
    "app.confirm",
    "owner.decide",
    "thread",
    v.strictObject({ callback: AppCallbackSchema, callbackCommandId: CommandIdSchema }),
  ),
  editAppNote: defineRequestMethod("app.updateNote", "thread.send", "thread", appNoteEdit),
  beginAttachmentUpload: defineRequestMethod(
    "attachment.upload",
    "thread.send",
    "authorizationTarget",
    v.strictObject({
      transferId: ContentTransferIdSchema,
      attachmentId: AttachmentIdSchema,
      target: UploadTargetSchema,
      byteLength: v.pipe(safeCounter, v.maxValue(MAX_ATTACHMENT_BYTES)),
      mediaType: v.pipe(v.string(), v.minLength(1), v.maxLength(128)),
      digest: v.optional(AttachmentDigestSchema),
    }),
  ),
  readAttachmentStatus: defineRequestMethod(
    "attachment.status",
    "thread.send",
    "attachment",
    v.strictObject({ attachmentId: AttachmentIdSchema }),
  ),
  releaseAttachment: defineRequestMethod(
    "attachment.release",
    "thread.send",
    "attachment",
    v.strictObject({ attachmentId: AttachmentIdSchema }),
  ),
  beginAttachmentDownload: defineRequestMethod(
    "attachment.download",
    "thread.view",
    "attachment",
    v.union([
      v.strictObject({ ...attachmentDownloadAddress, source: AttachmentDownloadSourceSchema }),
      v.strictObject({
        ...attachmentDownloadAddress,
        attachment: AttachmentReferenceSchema,
        streamId: v.pipe(v.number(), v.safeInteger(), v.minValue(1), v.maxValue(2_147_483_647)),
      }),
    ]),
  ),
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
  listInvites: defineRequestMethod(
    "device.pairing.listInvites",
    "access.give",
    "authorizationTarget",
    AccessPageRequestSchema,
  ),
  listApplications: defineRequestMethod(
    "device.pairing.listApplications",
    "access.give",
    "authorizationTarget",
    v.strictObject({ ...AccessPageRequestSchema.entries, inviteId: PairingInviteIdSchema }),
  ),
  cancelInvite: defineRequestMethod(
    "device.pairing.cancel",
    "access.give",
    "authorizationTarget",
    v.strictObject({ inviteId: PairingInviteIdSchema }),
  ),
  inviteDevice: defineRequestMethod(
    "device.pairing.invite",
    "access.give",
    "project",
    v.strictObject({ projectId: ProjectIdSchema }),
  ),
  approveDevicePairing: defineRequestMethod(
    "device.pairing.approve",
    "access.give",
    "project",
    v.strictObject({
      requestId: PairingRequestIdSchema,
      confirmationCode,
      permissions: PermissionSetSchema,
    }),
  ),
  revokeDevice: defineRequestMethod(
    "device.revoke",
    "access.give",
    "environment",
    v.strictObject({ deviceId: DeviceIdSchema, deviceKeyId: DeviceKeyIdSchema }),
  ),
  readQuota: defineRequestMethod(
    "executor.readQuota",
    "thread.view",
    "environment",
    v.strictObject({ instanceId: ExecutorInstanceIdSchema, subscribe: v.optional(v.boolean()) }),
  ),
  refreshQuota: defineRequestMethod(
    "executor.refreshQuota",
    "thread.view",
    "environment",
    v.strictObject({ instanceId: ExecutorInstanceIdSchema }),
  ),
  startLogin: defineRequestMethod(
    "executor.startLogin",
    "settings.change",
    "environment",
    StartLoginSchema,
  ),
  readLogin: defineRequestMethod(
    "executor.readLogin",
    "settings.change",
    "environment",
    LoginTargetSchema,
  ),
  cancelLogin: defineRequestMethod(
    "executor.cancelLogin",
    "settings.change",
    "environment",
    LoginTargetSchema,
  ),
  configureExecutor: defineRequestMethod(
    "executor.configure",
    "settings.change",
    "environment",
    v.strictObject({
      expectedVersion: v.nullable(ObjectVersionSchema),
      registration: RegistrationInputSchema,
    }),
  ),
  refreshExecutor: defineRequestMethod(
    "executor.refresh",
    "thread.view",
    "project",
    v.strictObject({
      projectId: ProjectIdSchema,
      instanceId: ExecutorInstanceIdSchema,
      force: v.optional(v.boolean()),
    }),
  ),
  listNativeSessions: defineRequestMethod(
    "executor.listNativeSessions",
    "thread.view",
    "project",
    ListNativeSessionsPayloadSchema,
  ),
  importNativeSession: defineRequestMethod(
    "executor.importNativeSession",
    "thread.send",
    "project",
    ImportNativeSessionPayloadSchema,
  ),
  readForgeAccount: defineRequestMethod(
    "forge.account",
    "thread.view",
    "environment",
    v.strictObject({ host: ForgeRepositorySchema.entries.host }),
  ),
  searchForgeIssues: defineRequestMethod(
    "forge.issues.search",
    "thread.view",
    "project",
    ForgeIssueSearchRequestSchema,
  ),
  readForgeIssue: defineRequestMethod(
    "forge.issue.read",
    "thread.view",
    "project",
    ForgeIssueReadRequestSchema,
  ),
  linkForgeIssue: defineRequestMethod(
    "forge.issue.link",
    "thread.send",
    "thread",
    ThreadIssueTargetSchema,
  ),
  unlinkForgeIssue: defineRequestMethod(
    "forge.issue.unlink",
    "thread.send",
    "thread",
    ThreadIssueTargetSchema,
  ),
  readThreadIssues: defineRequestMethod(
    "forge.threadIssues",
    "thread.view",
    "thread",
    ThreadIssuesRequestSchema,
  ),
  readIssueThreads: defineRequestMethod(
    "forge.issueThreads",
    "thread.view",
    "project",
    IssueThreadsRequestSchema,
  ),
  publishForge: defineRequestMethod(
    "forge.publish",
    "workspace.change",
    "thread",
    ForgePublishSchema,
  ),
  readForgeOperation: defineRequestMethod(
    "forge.operation",
    "thread.view",
    "thread",
    v.strictObject({ threadId: ThreadIdSchema, operationId: CommandIdSchema }),
  ),
  editForgePull: defineRequestMethod(
    "forge.editPull",
    "workspace.change",
    "thread",
    ForgeEditPullSchema,
  ),
  readForgeEdit: defineRequestMethod(
    "forge.editOperation",
    "thread.view",
    "thread",
    v.strictObject({ threadId: ThreadIdSchema, operationId: CommandIdSchema }),
  ),
  readForgeFileMark: defineRequestMethod(
    "forge.fileReading",
    "thread.view",
    "thread",
    ForgeFileReadingRequestSchema,
  ),
  markForgeFile: defineRequestMethod(
    "forge.markFile",
    "thread.view",
    "thread",
    ForgeMarkRequestSchema,
  ),
  writeForgeReview: defineRequestMethod(
    "forge.reviewWrite",
    "workspace.change",
    "thread",
    ForgeReviewWriteRequestSchema,
    ["thread.view"],
  ),
  readForgeHistory: defineRequestMethod(
    "forge.history",
    "thread.view",
    "thread",
    v.strictObject({ watch: ForgeWatchSchema, from: unixMilliseconds, through: unixMilliseconds }),
  ),
  linkForgePulls: defineRequestMethod(
    "forge.linkPulls",
    "thread.send",
    "thread",
    ForgeLinkStackRequestSchema,
  ),
  unlinkForgePulls: defineRequestMethod(
    "forge.unlinkPulls",
    "thread.send",
    "thread",
    ForgeUnlinkRequestSchema,
  ),
  readForgeLinks: defineRequestMethod(
    "forge.links",
    "thread.view",
    "thread",
    ForgeLinksRequestSchema,
  ),
  lookupForgeCheck: defineRequestMethod(
    "forge.checkLookup",
    "thread.view",
    "thread",
    ForgeCheckLookupRequestSchema,
  ),
  readForgeFailedLog: defineRequestMethod(
    "forge.failedLog",
    "thread.view",
    "thread",
    ForgeFailedLogRequestSchema,
  ),
  startForgeWatch: defineRequestMethod(
    "forge.watch",
    "thread.send",
    "thread",
    ForgeWatchRequestSchema,
  ),
  stopForgeWatch: defineRequestMethod(
    "forge.stopWatch",
    "thread.send",
    "thread",
    ForgeWatchRequestSchema,
  ),
  readForgeWatch: defineRequestMethod(
    "forge.watchStatus",
    "thread.view",
    "thread",
    ForgeWatchRequestSchema,
  ),
  listForgePulls: defineRequestMethod(
    "forge.pulls",
    "thread.view",
    "project",
    ForgePullListRequestSchema,
  ),
  readForgePull: defineRequestMethod(
    "forge.pull",
    "thread.view",
    "project",
    ForgePullLookupRequestSchema,
  ),
  readForgePullChecks: defineRequestMethod(
    "forge.pullChecks",
    "thread.view",
    "project",
    ForgePullRevisionRequestSchema,
  ),
  readForgePullPage: defineRequestMethod(
    "forge.pullPage",
    "thread.view",
    "project",
    ForgePullPageRequestSchema,
  ),
  readForgePullFile: defineRequestMethod(
    "forge.pullFile",
    "thread.view",
    "project",
    ForgePullFileRequestSchema,
  ),
  checkoutForgePull: defineRequestMethod(
    "forge.checkoutPull",
    "workspace.change",
    "thread",
    ForgePullCheckoutRequestSchema,
    ["thread.view"],
  ),
  readGitStatus: defineRequestMethod(
    "git.readStatus",
    "thread.view",
    "workspace",
    GitStatusRequestSchema,
  ),
  subscribeGitStatus: defineRequestMethod(
    "git.subscribeStatus",
    "thread.view",
    "workspace",
    GitSubscribeSchema,
  ),
  listBranches: defineRequestMethod(
    "git.listBranches",
    "thread.view",
    "workspace",
    BranchListSchema,
  ),
  createBranch: defineRequestMethod(
    "git.createBranch",
    "workspace.change",
    "workspace",
    BranchCreateSchema,
  ),
  checkoutBranch: defineRequestMethod(
    "git.checkoutBranch",
    "workspace.change",
    "workspace",
    BranchCheckoutSchema,
  ),
  pullFastForward: defineRequestMethod(
    "git.pullFastForward",
    "workspace.change",
    "workspace",
    BranchPullFastForwardSchema,
  ),
  editQueued: defineRequestMethod(
    "input.editQueued",
    "thread.send",
    "thread",
    v.strictObject({ ...QueuedTargetSchema.entries, content: InputContentSchema }),
  ),
  cancelQueued: defineRequestMethod(
    "input.cancelQueued",
    "thread.send",
    "thread",
    QueuedTargetSchema,
  ),
  reorderQueue: defineRequestMethod(
    "input.reorderQueue",
    "thread.send",
    "thread",
    QueueOrderSchema,
  ),
  sendInput: defineRequestMethod("input.send", "thread.send", "thread", SendInputPayloadSchema),
  steerInput: defineRequestMethod("input.steer", "thread.send", "thread", SteerInputPayloadSchema),
  releaseQueue: defineRequestMethod(
    "input.releaseQueue",
    "thread.send",
    "thread",
    v.strictObject({ threadId: ThreadIdSchema }),
  ),
  resendUnknownInput: defineRequestMethod(
    "input.resendUnknown",
    "thread.send",
    "thread",
    RoundTargetPayloadSchema,
  ),
  dropUnknownInput: defineRequestMethod(
    "input.dropUnknown",
    "thread.send",
    "thread",
    RoundTargetPayloadSchema,
  ),
  observePorts: defineRequestMethod(
    "port.observe",
    "thread.view",
    "thread",
    v.strictObject({ threadId: ThreadIdSchema }),
  ),
  listPreviews: defineRequestMethod("preview.list", "thread.view", "thread", PreviewListSchema),
  openPreview: defineRequestMethod("preview.open", "thread.view", "thread", PreviewOpenSchema, [
    "workspace.change",
  ]),
  navigatePreview: defineRequestMethod(
    "preview.navigate",
    "thread.view",
    "thread",
    PreviewNavigateSchema,
    ["workspace.change"],
  ),
  resizePreview: defineRequestMethod(
    "preview.resize",
    "thread.view",
    "thread",
    PreviewResizeSchema,
    ["workspace.change"],
  ),
  takePreviewControl: defineRequestMethod(
    "preview.takeControl",
    "thread.view",
    "thread",
    PreviewTakeControlSchema,
    ["workspace.change"],
  ),
  releasePreviewControl: defineRequestMethod(
    "preview.releaseControl",
    "thread.view",
    "thread",
    PreviewReleaseControlSchema,
    ["workspace.change"],
  ),
  watchPreview: defineRequestMethod("preview.watch", "thread.view", "thread", PreviewWatchSchema),
  ackPreviewFrame: defineRequestMethod(
    "preview.ackFrame",
    "thread.view",
    "thread",
    PreviewFrameAckSchema,
  ),
  /** Samples text, controls, diagnostics and a screenshot of one navigation. */
  readPreview: defineRequestMethod("preview.read", "thread.view", "thread", PreviewReadSchema),
  /** A write by the tab's current controller at the control epoch it names. */
  actOnPreview: defineRequestMethod("preview.act", "thread.view", "thread", PreviewActSchema, [
    "workspace.change",
  ]),
  /** The payload's command ID is the request's own. */
  waitForPreview: defineRequestMethod("preview.wait", "thread.view", "thread", PreviewWaitSchema),
  readRepositorySource: defineRequestMethod(
    "project.repositorySource",
    "thread.view",
    "project",
    v.strictObject({ projectId: ProjectIdSchema }),
  ),
  registerProject: defineRequestMethod(
    "project.register",
    "workspace.change",
    "environment",
    v.strictObject({
      realPath: v.pipe(v.string(), v.regex(/^(?:\/|[A-Za-z]:[\\/]|\\\\[^\\]+\\[^\\]+)/)),
    }),
  ),
  initializeProject: defineRequestMethod(
    "project.initialize",
    "workspace.change",
    "environment",
    ProjectInitializeSchema,
  ),
  createProject: defineRequestMethod(
    "project.create",
    "workspace.change",
    "environment",
    ProjectCreateSchema,
  ),
  cloneProject: defineRequestMethod(
    "project.clone",
    "workspace.change",
    "environment",
    ProjectCloneSchema,
  ),
  readProjectCreation: defineRequestMethod(
    "project.creation",
    "thread.view",
    "environment",
    ProjectCreationReadSchema,
  ),
  cancelProjectCreation: defineRequestMethod(
    "project.cancelCreation",
    "workspace.change",
    "environment",
    ProjectCreationCancelSchema,
  ),
  listProjects: defineRequestMethod(
    "project.list",
    "thread.view",
    "environment",
    v.strictObject({}),
  ),
  openScratchProject: defineRequestMethod(
    "project.scratch",
    "thread.send",
    "environment",
    v.strictObject({}),
  ),
  readStop: defineRequestMethod(
    "round.readStop",
    "thread.view",
    "thread",
    v.strictObject({ threadId: ThreadIdSchema, stopCommandId: CommandIdSchema }),
  ),
  stopRound: defineRequestMethod("round.stop", "thread.send", "thread", RoundTargetPayloadSchema),
  forceStopRound: defineRequestMethod(
    "round.forceStop",
    "thread.send",
    "thread",
    v.pipe(
      v.strictObject({
        threadId: ThreadIdSchema,
        roundId: RoundIdSchema,
        attemptId: AttemptIdSchema,
        stopCommandId: CommandIdSchema,
      }),
      v.description(
        "Names the ordinary stop that timed out. The envelope command ID identifies this force operation.",
      ),
    ),
  ),
  readForceStop: defineRequestMethod(
    "round.forceStopStatus",
    "thread.view",
    "thread",
    v.strictObject({ threadId: ThreadIdSchema, forceCommandId: CommandIdSchema }),
  ),
  createSchedule: defineRequestMethod(
    "schedule.create",
    "thread.send",
    "authorizationTarget",
    ScheduleCreateSchema,
  ),
  editSchedule: defineRequestMethod(
    "schedule.edit",
    "thread.send",
    "authorizationTarget",
    ScheduleEditSchema,
  ),
  listSchedules: defineRequestMethod(
    "schedule.list",
    "thread.view",
    "authorizationTarget",
    ScheduleListSchema,
  ),
  subscribeSchedules: defineRequestMethod(
    "schedule.subscribe",
    "thread.view",
    "authorizationTarget",
    ScheduleSubscribeSchema,
  ),
  readScheduleTrigger: defineRequestMethod(
    "schedule.readTrigger",
    "thread.view",
    "authorizationTarget",
    ScheduleReadTriggerSchema,
  ),
  pauseSchedule: defineRequestMethod(
    "schedule.pause",
    "thread.send",
    "authorizationTarget",
    SchedulePauseSchema,
  ),
  resumeSchedule: defineRequestMethod(
    "schedule.resume",
    "thread.send",
    "authorizationTarget",
    ScheduleResumeSchema,
  ),
  runScheduleNow: defineRequestMethod(
    "schedule.runNow",
    "thread.send",
    "authorizationTarget",
    ScheduleRunNowSchema,
  ),
  deleteSchedule: defineRequestMethod(
    "schedule.delete",
    "thread.send",
    "authorizationTarget",
    ScheduleDeleteSchema,
  ),
  upgradeEnvironment: defineRequestMethod(
    "environment.upgrade",
    "environment.upgrade",
    "environment",
    UpgradeRequestSchema,
  ),
  readSetting: defineRequestMethod(
    "settings.read",
    "thread.view",
    "authorizationTarget",
    SettingReadSchema,
  ),
  writeSetting: defineRequestMethod(
    "settings.write",
    "settings.change",
    "authorizationTarget",
    SettingWriteSchema,
  ),
  openThreadSubscription: defineRequestMethod(
    "subscription.openThread",
    "thread.view",
    "thread",
    ThreadSubscriptionPayloadSchema,
  ),
  openListSubscription: defineRequestMethod(
    "subscription.openList",
    "thread.view",
    "environment",
    ListSubscriptionPayloadSchema,
  ),
  readToolActivity: defineRequestMethod(
    "tool.readActivity",
    "thread.view",
    "thread",
    v.strictObject({
      threadId: ThreadIdSchema,
      itemId: TimelineItemIdSchema,
      expectedVersion: v.nullable(ObjectVersionSchema),
      subscriptionId: SubscriptionIdSchema,
      streamId: v.pipe(v.number(), v.safeInteger(), v.minValue(1), v.maxValue(2_147_483_647)),
    }),
  ),
  acknowledgeHistoryPage: defineRequestMethod(
    "history.pageSaved",
    "thread.view",
    "thread",
    v.strictObject({
      threadId: ThreadIdSchema,
      anchor: HistoryAnchorIdSchema,
      pageNumber: safeCounter,
    }),
  ),
  closeSubscription: defineRequestMethod(
    "subscription.close",
    "thread.view",
    "subscription",
    SubscriptionTargetPayloadSchema,
  ),
  acknowledgeSavedPage: defineRequestMethod(
    "subscription.pageSaved",
    "thread.view",
    "subscription",
    v.strictObject({
      subscriptionId: SubscriptionIdSchema,
      passId: SyncPassIdSchema,
      pageNumber: safeCounter,
    }),
  ),
  acknowledgeInstalledSnapshot: defineRequestMethod(
    "subscription.installed",
    "thread.view",
    "subscription",
    v.strictObject({
      subscriptionId: SubscriptionIdSchema,
      passId: SyncPassIdSchema,
      cursor: SyncCursorSchema,
    }),
  ),
  reportSubscriptionGap: defineRequestMethod(
    "subscription.gap",
    "thread.view",
    "subscription",
    v.strictObject({ subscriptionId: SubscriptionIdSchema, after: v.nullable(SyncCursorSchema) }),
  ),
  listTerminals: defineRequestMethod(
    "terminal.list",
    "term.view",
    "thread",
    v.strictObject({ threadId: ThreadIdSchema }),
    ["thread.view"],
  ),
  openTerminal: defineRequestMethod("terminal.open", "term.input", "thread", TerminalOpenSchema),
  attachTerminal: defineRequestMethod(
    "terminal.attach",
    "term.view",
    "thread",
    TerminalAttachSchema,
  ),
  requestTerminalControl: defineRequestMethod(
    "terminal.control",
    "term.input",
    "thread",
    TerminalControlRequestSchema,
  ),
  writeTerminal: defineRequestMethod("terminal.write", "term.input", "thread", TerminalWriteSchema),
  resizeTerminal: defineRequestMethod(
    "terminal.resize",
    "term.view",
    "thread",
    TerminalResizeSchema,
  ),
  ackTerminal: defineRequestMethod("terminal.ack", "term.view", "thread", TerminalAckSchema),
  detachTerminal: defineRequestMethod(
    "terminal.detach",
    "term.view",
    "thread",
    TerminalDetachSchema,
  ),
  closeTerminal: defineRequestMethod(
    "terminal.close",
    "term.input",
    "thread",
    TerminalAddressSchema,
  ),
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
    AttentionReadSchema,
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
  readSecretReceipt: defineRequestMethod(
    "todo.readSecretReceipt",
    "owner.decide",
    "thread",
    v.strictObject({
      ...parent,
      todoRequestId: TodoRequestIdSchema,
      receiptCommandId: CommandIdSchema,
    }),
  ),
  readAnswer: defineRequestMethod(
    "todo.readAnswer",
    "thread.view",
    "thread",
    TodoTargetPayloadSchema,
  ),
  answerTodo: defineRequestMethod(
    "todo.answer",
    "thread.reply",
    "thread",
    v.strictObject({
      ...TodoTargetPayloadSchema.entries,
      answers: v.tupleWithRest([QuestionAnswerSchema], QuestionAnswerSchema),
    }),
  ),
  decideTodo: defineRequestMethod(
    "todo.decide",
    "owner.decide",
    "thread",
    v.strictObject({ ...TodoTargetPayloadSchema.entries, decision: TodoDecisionSchema }),
  ),
  browseWorkspace: defineRequestMethod(
    "workspace.list",
    "thread.view",
    "workspace",
    BrowseWorkspaceSchema,
  ),
  readWorkspaceFile: defineRequestMethod(
    "workspace.readFile",
    "thread.view",
    "workspace",
    ReadWorkspaceFileSchema,
  ),
  writeWorkspaceFile: defineRequestMethod(
    "workspace.writeFile",
    "workspace.change",
    "workspace",
    WriteWorkspaceFileSchema,
    ["thread.view"],
  ),
  searchWorkspace: defineRequestMethod(
    "workspace.search",
    "thread.view",
    "workspace",
    SearchWorkspaceSchema,
  ),
  browseHost: defineRequestMethod(
    "host.listDirectory",
    "thread.view",
    "environment",
    v.strictObject({ directory: v.string(), after: pageNext }),
  ),
  openWorkspaceEditor: defineRequestMethod(
    "workspace.openEditor",
    "workspace.change",
    "workspace",
    OpenWorkspaceEditorSchema,
    ["thread.view"],
  ),
  prepareWorktree: defineRequestMethod(
    "worktree.prepare",
    "workspace.change",
    "project",
    WorktreePrepareSchema,
  ),
  prepareWorktreeFromCheckout: defineRequestMethod(
    "worktree.prepareFromCheckout",
    "workspace.change",
    "project",
    WorktreePrepareFromCheckoutSchema,
  ),
  retryWorktreeSetup: defineRequestMethod(
    "worktree.retrySetup",
    "workspace.change",
    "project",
    WorktreeRetrySchema,
  ),
  cleanWorktree: defineRequestMethod(
    "worktree.clean",
    "workspace.change",
    "project",
    WorktreeCleanSchema,
  ),
  cancelWorktreeSetup: defineRequestMethod(
    "worktree.cancelSetup",
    "workspace.change",
    "project",
    WorktreeCancelSetupSchema,
  ),
  inspectWorktree: defineRequestMethod(
    "worktree.inspect",
    "thread.view",
    "project",
    WorktreeInspectSchema,
  ),
} as const satisfies Readonly<Record<string, RequestMethodDefinition>>;

/** Resolve the target and every required permission through the business method, inside the active attempt. */
export const EXECUTOR_TOOL_METHODS = {
  listBranches: REQUEST_METHODS.listBranches,
  inspectCheckout: REQUEST_METHODS.inspectCheckout,
  moveCheckout: REQUEST_METHODS.moveCheckout,
  readCheckoutMove: REQUEST_METHODS.readCheckoutMove,
  sendInput: REQUEST_METHODS.sendInput,
  answerQuestion: REQUEST_METHODS.answerTodo,
  prepareAttachment: REQUEST_METHODS.beginAttachmentUpload,
  attachmentStatus: REQUEST_METHODS.readAttachmentStatus,
  releaseAttachment: REQUEST_METHODS.releaseAttachment,
  launchChildren: REQUEST_METHODS.launchChildren,
  readChild: REQUEST_METHODS.readChild,
  cancelChild: REQUEST_METHODS.cancelChild,
  stopWorkflow: REQUEST_METHODS.stopWorkflow,
  "port.observe": REQUEST_METHODS.observePorts,
  "preview.list": REQUEST_METHODS.listPreviews,
  "preview.open": REQUEST_METHODS.openPreview,
  "preview.navigate": REQUEST_METHODS.navigatePreview,
  "preview.resize": REQUEST_METHODS.resizePreview,
  "preview.read": REQUEST_METHODS.readPreview,
  "preview.act": REQUEST_METHODS.actOnPreview,
  "preview.wait": REQUEST_METHODS.waitForPreview,
  "forge.links": REQUEST_METHODS.readForgeLinks,
  "forge.linkPulls": REQUEST_METHODS.linkForgePulls,
  "forge.unlinkPulls": REQUEST_METHODS.unlinkForgePulls,
  "forge.checkLookup": REQUEST_METHODS.lookupForgeCheck,
  "forge.failedLog": REQUEST_METHODS.readForgeFailedLog,
  "forge.watch": REQUEST_METHODS.startForgeWatch,
  "forge.stopWatch": REQUEST_METHODS.stopForgeWatch,
  "forge.watchStatus": REQUEST_METHODS.readForgeWatch,
  "forge.history": REQUEST_METHODS.readForgeHistory,
} as const;

const privateSubmit = defineRequestMethod(
  "todo.submitSecret",
  "owner.decide",
  "thread",
  PrivateSecretSubmissionSchema,
);
export const PrivateSecretRequestSchema = v.pipe(
  v.strictObject({
    ...privateSubmit.schema.entries,
    signer: RequestSignerSchema.options[0],
  }),
  v.description(
    "Requires owner.decide on the thread and the negotiated privateSecretSubmission feature. Accepted only by the confidential device handler. Never record or echo its payload in public receipts.",
  ),
);
export const PRIVATE_SECRET_METHOD = {
  ...privateSubmit,
  schema: PrivateSecretRequestSchema,
  requiredFeature: "privateSecretSubmission",
} as const;
export type PrivateSecretRequest = v.InferOutput<typeof PrivateSecretRequestSchema>;
export const requestSchemas = Object.fromEntries(
  Object.values(REQUEST_METHODS).map(({ method, schema }) => [method, schema]),
);

export const SignedRequestSchema = v.variant(
  "method",
  Object.values(REQUEST_METHODS).map((definition) => definition.schema),
);
// Authenticate the intact envelope before classifying a future field or malformed edit.
export const InboundSettingWriteSchema = v.strictObject({
  ...REQUEST_METHODS.writeSetting.schema.entries,
  payload: v.unknown(),
});
export type InboundSettingWrite = v.InferOutput<typeof InboundSettingWriteSchema>;
export type SignedRequest = v.InferOutput<typeof SignedRequestSchema>;

export const PairingRequestSchema = v.pipe(
  v.strictObject({
    kind: v.literal("pairing.request"),
    environmentId: EnvironmentIdSchema,
    inviteId: PairingInviteIdSchema,
    requestId: PairingRequestIdSchema,
    deviceId: DeviceIdSchema,
    publicKey: P256PublicKeySchema,
    target: AuthorizationTargetSchema,
    requestedPermissions: v.optional(PermissionSetSchema, () => [...DEFAULT_DEVICE_PERMISSIONS]),
  }),
  v.description(
    "The default request asks for the nine default permissions. The owner reviews the target and permission list before approval.",
  ),
);
export type PairingRequest = v.InferOutput<typeof PairingRequestSchema>;

/** The environment shows this same summary to the owner and the applicant before approval. */
export const PairingPendingSchema = v.strictObject({
  kind: v.literal("pairing.pending"),
  inviteId: PairingInviteIdSchema,
  environmentId: EnvironmentIdSchema,
  deviceId: DeviceIdSchema,
  publicKey: P256PublicKeySchema,
  target: AuthorizationTargetSchema,
  permissions: PermissionSetSchema,
  requestId: PairingRequestIdSchema,
  confirmationCode,
});

export type PairingPending = v.InferOutput<typeof PairingPendingSchema>;
export const PairingChallengeSchema = v.strictObject({
  kind: v.literal("pairing.challenge"),
  requestId: PairingRequestIdSchema,
  claimId: PairingClaimIdSchema,
  challengeId: ConnectionChallengeIdSchema,
  challenge: ConnectionChallengeSchema,
});

export type PairingChallenge = v.InferOutput<typeof PairingChallengeSchema>;
export const PairingExchangeSchema = v.strictObject({
  kind: v.literal("pairing.exchange"),
  protocolVersion: ProtocolVersionSchema,
  environmentId: EnvironmentIdSchema,
  inviteId: PairingInviteIdSchema,
  requestId: PairingRequestIdSchema,
  claimId: PairingClaimIdSchema,
  deviceId: DeviceIdSchema,
  deviceKeyId: DeviceKeyIdSchema,
  challengeId: ConnectionChallengeIdSchema,
  challenge: ConnectionChallengeSchema,
  sequence: positiveCounter,
  publicKey: P256PublicKeySchema,
  method: v.literal("pairing.exchange"),
  signature: P256SignatureSchema,
});
export type PairingExchange = v.InferOutput<typeof PairingExchangeSchema>;

export const PairingCompletedSchema = v.strictObject({
  kind: v.literal("pairing.completed"),
  requestId: PairingRequestIdSchema,
  principal: DevicePrincipalSchema,
  deviceKey: DeviceKeySchema,
  permissions: PermissionSetSchema,
});

export const PairingRejectedSchema = v.strictObject({
  kind: v.literal("pairing.rejected"),
  requestId: PairingRequestIdSchema,
  reason: v.picklist(["expired", "notSelected", "invalidProof", "cancelled", "alreadyExchanged"]),
});

export const DevicePairingResultSchema = v.variant("kind", [
  PairingCompletedSchema,
  PairingRejectedSchema,
]);

export type DevicePairingResult = v.InferOutput<typeof DevicePairingResultSchema>;
export const StopResultSchema = v.strictObject({
  kind: v.literal("stopResult"),
  stopCommandId: CommandIdSchema,
  threadId: ThreadIdSchema,
  roundId: RoundIdSchema,
  attemptId: AttemptIdSchema,
  instanceId: ExecutorInstanceIdSchema,
  epoch: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
  sessionId: NativeSessionIdSchema,
  rootId: NativeRootTurnIdSchema,
  requestedAt: unixMilliseconds,
  dispatchedAt: v.nullable(unixMilliseconds),
  reachedAt: v.nullable(unixMilliseconds),
  timedOutAt: v.nullable(unixMilliseconds),
  disposition: v.picklist(["pending", "unconfirmed", "stopped", "alreadyEnded"]),
});
export type StopResult = v.InferOutput<typeof StopResultSchema>;
export const ForceStopOutcomeSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("releasing") }),
  v.strictObject({ kind: v.literal("released"), releasedAt: unixMilliseconds }),
  v.strictObject({ kind: v.literal("killed"), exitedAt: unixMilliseconds }),
  v.strictObject({
    kind: v.literal("shared"),
    sharedWithThreadIds: v.array(ThreadIdSchema),
  }),
]);
export type ForceStopOutcome = v.InferOutput<typeof ForceStopOutcomeSchema>;
export const ForceStopViewSchema = v.pipe(
  v.strictObject({
    kind: v.literal("forceStop"),
    forceCommandId: CommandIdSchema,
    stopCommandId: CommandIdSchema,
    threadId: ThreadIdSchema,
    roundId: RoundIdSchema,
    attemptId: AttemptIdSchema,
    instanceId: ExecutorInstanceIdSchema,
    epoch: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
    sessionId: NativeSessionIdSchema,
    rootId: NativeRootTurnIdSchema,
    requestedAt: unixMilliseconds,
    dispatchedAt: v.nullable(unixMilliseconds),
    outcome: v.nullable(ForceStopOutcomeSchema),
  }),
  v.description(
    "Progress of one force operation on the native process, kept apart from the round phase. The outcome is null until the process owner answers. Only a confirmed exit after the targeted action reads killed. A shared process keeps running and lists the other threads the reader may view.",
  ),
);
export type ForceStopView = v.InferOutput<typeof ForceStopViewSchema>;
export const RequestResultSchema = v.variant("kind", [
  v.strictObject({
    kind: v.literal("grantsListed"),
    grants: v.array(PermissionGrantSchema),
    next: pageNext,
  }),
  v.strictObject({
    kind: v.literal("accessChangesListed"),
    changes: v.array(AccessChangeSchema),
    next: pageNext,
  }),
  v.strictObject({ kind: v.literal("accessChanged"), grantId: AccessGrantIdSchema }),
  v.strictObject({
    kind: v.literal("sessionsListed"),
    sessions: v.array(
      v.strictObject({
        sessionId: EnvironmentSessionIdSchema,
        connectionId: ConnectionIdSchema,
        principal: ActivePrincipalSchema,
        signer: RequestSignerSchema,
        authorizedAt: unixMilliseconds,
      }),
    ),
  }),
  v.strictObject({ kind: v.literal("appCallback"), result: AppCallbackResultSchema }),
  v.strictObject({ kind: v.literal("appConfirmed"), confirmation: AppConfirmationSchema }),
  v.strictObject({ kind: v.literal("appNoteChanged"), note: AppNoteSchema }),
  v.strictObject({ kind: v.literal("attachmentStatus"), status: AttachmentUploadStatusSchema }),
  v.strictObject({ kind: v.literal("attachmentUploaded"), attachment: UploadedAttachmentSchema }),
  v.strictObject({ kind: v.literal("attachmentReleased"), attachmentId: AttachmentIdSchema }),
  v.strictObject({
    kind: v.literal("contentTransferOpened"),
    transferId: ContentTransferIdSchema,
    streamId: v.pipe(v.number(), v.safeInteger(), v.minValue(1), v.maxValue(2_147_483_647)),
    offsetBytes: v.optional(safeCounter),
  }),
  v.strictObject({
    kind: v.literal("attachmentDownloadOpened"),
    transferId: ContentTransferIdSchema,
    streamId: v.pipe(v.number(), v.safeInteger(), v.minValue(1), v.maxValue(2_147_483_647)),
    byteLength: v.pipe(safeCounter, v.maxValue(MAX_ATTACHMENT_BYTES)),
    digest: AttachmentDigestSchema,
  }),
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
  v.strictObject({
    kind: v.literal("invitesListed"),
    invites: v.array(UnusedInviteSchema),
    next: pageNext,
  }),
  v.strictObject({
    kind: v.literal("applicationsListed"),
    applications: v.array(PairingPendingSchema),
    next: pageNext,
  }),
  v.strictObject({ kind: v.literal("inviteCancelled"), inviteId: PairingInviteIdSchema }),
  v.strictObject({
    kind: v.literal("pairingInvited"),
    inviteId: PairingInviteIdSchema,
    expiresAt: unixMilliseconds,
  }),
  v.strictObject({ kind: v.literal("accountQuota"), snapshot: AccountQuotaSnapshotSchema }),
  ...nativeSessionResults,
  ExecutorRefreshedSchema,
  InstanceLoginResultSchema,
  v.strictObject({
    kind: v.literal("executorConfigured"),
    instanceId: ExecutorInstanceIdSchema,
    version: ObjectVersionSchema,
  }),
  v.strictObject({ kind: v.literal("forgeAccount"), account: ForgeAccountViewSchema }),
  ...ForgeIssueResultSchema.options,
  v.strictObject({ kind: v.literal("forgeOperation"), operation: ForgeProgressSchema }),
  v.strictObject({ kind: v.literal("forgeEdit"), edit: ForgeEditProgressSchema }),
  v.strictObject({ kind: v.literal("forgeFileReading"), reading: ForgeFileReadingSchema }),
  v.strictObject({ kind: v.literal("forgeReviewWrite"), write: ForgeReviewWriteSchema }),
  v.strictObject({ kind: v.literal("forgeHistory"), history: v.array(ForgeHistorySchema) }),
  ...ForgePullResultSchema.options,
  ...ForgeWatchResultSchema.options,
  v.strictObject({ kind: v.literal("gitStatus"), snapshot: GitStatusSchema }),
  ...BranchOperationResultSchema.options,
  v.strictObject({ kind: v.literal("queueUpdated"), update: QueueUpdateSchema }),
  v.strictObject({
    kind: v.literal("inputScheduled"),
    messageId: MessageIdSchema,
    roundId: RoundIdSchema,
    attemptId: AttemptIdSchema,
    deliveryId: DeliveryIdSchema,
  }),
  v.strictObject({ kind: v.literal("portObservations"), result: PortObservationResultSchema }),
  v.strictObject({ kind: v.literal("previewList"), tabs: v.array(PreviewTabSnapshotSchema) }),
  v.strictObject({
    kind: v.literal("previewOpened"),
    snapshot: PreviewTabSnapshotSchema,
    /** Present only for a page the asking device loads itself. It carries a single-use ticket for the preview origin. */
    entryUrl: v.optional(DevelopmentUrlSchema),
  }),
  /** The device keeps its existing viewer. Nothing was opened for it. */
  v.strictObject({
    kind: v.literal("previewUnavailable"),
    reason: v.picklist(["isolation", "routing", "tlsRejected"]),
  }),
  v.strictObject({ kind: v.literal("previewUpdated"), snapshot: PreviewTabSnapshotSchema }),
  v.strictObject({ kind: v.literal("previewObserved"), observation: PreviewObservationSchema }),
  v.strictObject({ kind: v.literal("previewActed"), result: PreviewActionResultSchema }),
  v.strictObject({ kind: v.literal("previewWaited"), result: PreviewWaitResultSchema }),
  v.strictObject({ kind: v.literal("projectRegistered"), project: ProjectSchema }),
  v.strictObject({ kind: v.literal("projectCreation"), creation: ProjectCreationSchema }),
  v.strictObject({ kind: v.literal("projectList"), projects: v.array(ProjectSchema) }),
  v.strictObject({ kind: v.literal("repositorySource"), source: RepositorySourceSchema }),
  StopResultSchema,
  ForceStopViewSchema,
  ...scheduleResults,
  SettingReadResultSchema,
  SettingSavedSchema,
  ToolActivityReadResultSchema,
  v.strictObject({
    kind: v.literal("subscriptionOpened"),
    permissions: v.optional(PermissionSetSchema),
    subscriptionId: SubscriptionIdSchema,
    streamId: v.pipe(v.number(), v.safeInteger(), v.minValue(1), v.maxValue(2_147_483_647)),
  }),
  v.strictObject({ kind: v.literal("terminalControl"), control: TerminalControlSchema }),
  v.strictObject({ kind: v.literal("terminalList"), sessions: v.array(TerminalSessionSchema) }),
  v.strictObject({ kind: v.literal("terminalSession"), session: TerminalSessionSchema }),
  v.strictObject({ kind: v.literal("terminalInput"), receipt: TerminalInputReceiptSchema }),
  UsageReadSchema,
  ...sessionResults,
  ContextOperationReceiptSchema,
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
  v.strictObject({ kind: v.literal("childResultTransfer"), transfer: ChildResultTransferSchema }),
  WorkflowStopResultSchema,
  WorkflowActivityResultSchema,
  v.strictObject({
    kind: v.literal("threadDeleted"),
    threadId: ThreadIdSchema,
    version: ObjectVersionSchema,
    deletedAt: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
    /** Rounds that never reached an executor end here. */
    cancelledRounds: v.array(RoundIdSchema),
    /** Rounds an executor may still be running. Each settles through its own stop. */
    stoppingRounds: v.array(RoundIdSchema),
    /** Cleanup of a released checkout settles separately. Read it with worktree.inspect. */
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
  v.strictObject({ kind: v.literal("secretReceipt"), receipt: SecretReceiptSchema }),
  TodoReplyRecordSchema,
  v.strictObject({ kind: v.literal("todoAnswerStored"), todoRequestId: TodoRequestIdSchema }),
  v.strictObject({ kind: v.literal("directoryListed"), directory: WorkspaceDirectorySchema }),
  v.strictObject({ kind: v.literal("fileRead"), file: WorkspaceFileReadSchema }),
  v.strictObject({ kind: v.literal("fileWritten"), write: WorkspaceWriteResultSchema }),
  v.strictObject({ kind: v.literal("workspaceMatches"), search: WorkspaceSearchResultSchema }),
  v.strictObject({ kind: v.literal("editorLaunch"), launch: WorkspaceEditorLaunchSchema }),
  WorktreeSelectionSchema,
  WorktreeSourceSelectionSchema,
  v.strictObject({
    kind: v.literal("worktreeStatus"),
    view: WorktreeViewSchema,
    /** Present on inspection, cancellation and cleanup results. */
    detail: v.optional(WorktreeDetailSchema),
  }),
  v.strictObject({
    kind: v.literal("worktreeRetained"),
    view: WorktreeViewSchema,
    reason: WorktreeRetainedSchema,
    detail: v.optional(WorktreeDetailSchema),
  }),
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
    ]),
  }),
  v.strictObject({
    kind: v.literal("programError"),
    commandId: CommandIdSchema,
    code: v.literal("internalError"),
  }),
]);
export type CommandReceipt = v.InferOutput<typeof CommandReceiptSchema>;

export const SETTING_GENERATION_MINOR = 2;
export const ATTACHMENT_TRANSFERS_MINOR = 3;

/** Older strict readers understand repository paths and versions, but not directory generations. */
export function settingReceiptForVersion(receipt: CommandReceipt, minor: number): CommandReceipt {
  if (minor >= SETTING_GENERATION_MINOR) return receipt;
  const result =
    receipt.kind === "accepted"
      ? receipt.result
      : receipt.kind === "rejected"
        ? receipt.failure
        : null;
  if (
    !result ||
    !("readback" in result) ||
    result.readback.effective.source.kind !== "repository" ||
    result.readback.effective.source.generation === undefined
  )
    return receipt;
  const { generation: _, ...source } = result.readback.effective.source;
  const value = {
    ...result,
    readback: { ...result.readback, effective: { ...result.readback.effective, source } },
  };
  return v.parse(
    CommandReceiptSchema,
    receipt.kind === "accepted" ? { ...receipt, result: value } : { ...receipt, failure: value },
  );
}

/** Decode old acknowledgements through the same strict receipt schema as current frames. */
export function readSettingWriteReceipt(raw: unknown): CommandReceipt | null {
  const result = v.safeParse(CommandReceiptSchema, raw);
  return result.success ? result.output : null;
}

const unknownSettingPayload = v.strictObject({
  field: v.pipe(v.string(), v.minLength(1)),
  target: RemoteSettingTargetSchema,
  checkout: v.nullable(SettingCheckoutSchema),
  baseVersion: ObjectVersionSchema,
  change: v.variant("kind", [
    v.strictObject({ kind: v.literal("absent") }),
    v.strictObject({ kind: v.literal("set"), value: v.unknown() }),
  ]),
});

/** Used after signature and target checks. Only an unknown name earns an unsupported-field receipt. */
export function readSettingWritePayload(
  commandId: v.InferOutput<typeof CommandIdSchema>,
  raw: unknown,
) {
  const current = v.safeParse(SettingWriteSchema, raw);
  if (current.success) {
    const edit = current.output;
    return edit.field === "projectActions" &&
      edit.change.kind === "set" &&
      !uniqueActionIds(edit.change.value)
      ? { kind: "invalid" as const }
      : { kind: "known" as const, edit };
  }
  const other = v.safeParse(unknownSettingPayload, raw);
  if (!other.success || remoteSettings.some((def) => def.name === other.output.field))
    return { kind: "invalid" as const };
  const { field, target, checkout } = other.output;
  const receipt = {
    kind: "rejected",
    commandId,
    failure: {
      kind: "unrecognizedSetting",
      field,
      target,
      checkout,
      supportedFields: remoteSettings.map((d) => d.name),
    },
  } satisfies CommandReceipt;
  return { kind: "unrecognized" as const, receipt };
}

/** The confidential ingress checks this result before retaining any payload. Invalid values never appear in diagnostics. */
export function readPrivateSecretRequest(
  raw: unknown,
  features: readonly v.InferOutput<typeof ProtocolFeatureSchema>[],
) {
  if (!features.includes(PRIVATE_SECRET_METHOD.requiredFeature))
    return { kind: "unsupported" } as const;
  const parsed = v.safeParse(PrivateSecretRequestSchema, raw);
  return parsed.success &&
    parsed.output.environmentId === parsed.output.payload.target.environmentId
    ? { kind: "request" as const, request: parsed.output }
    : { kind: "invalid" as const };
}

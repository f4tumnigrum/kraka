import { QuotaSourceSchema, ThreadContextSchema, ThreadUsageChangedSchema } from "../account-usage";
import {
  DeviceListChangedSchema,
  DevicePairingChangedSchema,
  ReachChangedSchema,
} from "../device-admin";
import { AppNoteReadSchema } from "../executor-tools";
import { TextReturnedEventSchema } from "../handoffs";
import { ContextOperationChangeSchema } from "../context-operations";
import { ToolActivityDetailFrameSchema } from "../tool-activity";
import {
  ExecutorSessionObservationSchema,
  PlanHistoryItemSchema,
  ReasoningHistoryItemSchema,
  SessionSwitchHistoryItemSchema,
  ToolActivityHistoryItemSchema,
  TimelineItemSchema,
} from "../timeline";
import { ThreadSessionSchema } from "../session-transitions";
import { ChildOverviewSchema, ChildResultTransferSchema } from "../executor-tools";
import { ThreadSummarySchema, ListCountsSchema } from "../thread-list";
import { GitStatusChangedSchema, GitStatusSchema } from "../workspace";
import { ForgeProgressSchema, ForgeHistorySchema } from "../forge";
import { RollbackProgressSchema } from "../checkpoints";
import {
  TerminalSnapshotSchema,
  TerminalOutputSchema,
  TerminalGapSchema,
  TerminalSessionSchema,
} from "../terminal";
import { WorktreeViewSchema } from "../worktrees";
import {
  PreviewFrameSchema,
  PreviewStateNotificationSchema,
  PortObservationsNotificationSchema,
} from "../preview";
import * as v from "valibot";
import { ScheduledTasksChangedSchema } from "../scheduled-tasks";
import { ListValueChangeSchema } from "./list-wire";
import { AttentionFactsSchema } from "../attention";
import {
  AttemptIdSchema,
  ConnectionChallengeIdSchema,
  ConnectionIdSchema,
  ContentTransferIdSchema,
  HistoryAnchorIdSchema,
  NativeItemIdSchema,
  ObjectVersionSchema,
  RoundIdSchema,
  SubscriptionIdSchema,
  SyncCursorSchema,
  SyncPassIdSchema,
  ThreadIdSchema,
  TodoRequestIdSchema,
} from "../ids";
import {
  CheckpointCaptureSchema,
  DescendantRequestSchema,
  ObjectKeySchema,
  EnvironmentSchema,
  MessageSchema,
  ProjectSchema,
  RoundSchema,
  ThreadSchema,
  TodoRequestSchema,
  WorktreeSchema,
} from "../objects";
import {
  DevicePairingResultSchema,
  PairingChallengeSchema,
  PairingExchangeSchema,
  PairingPendingSchema,
  PairingRequestSchema,
} from "../device-pairing";
import {
  ClientAuthenticationSchema,
  ConnectionChallengeSchema,
  ProtocolFeatureSetSchema,
  ProtocolVersionSchema,
  SessionAuthorizedSchema,
  SessionConfigurationSchema,
  SessionRejectedSchema,
} from "../handshake";
import { SignedRequestSchema } from "../requests/request-methods";
import { CommandReceiptSchema } from "../requests/request-results";
import { InboundSettingWriteSchema } from "../requests/settings-requests";
import { P256SignatureSchema } from "../access";
import { EnvironmentIdentitySchema } from "../routes";
import { TRANSPORT_LIMITS } from "./transport-limits";

const safeCounter = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const pageIndex = v.pipe(v.number(), v.safeInteger(), v.minValue(0), v.maxValue(65_535));
const pageCount = v.pipe(v.number(), v.safeInteger(), v.minValue(1), v.maxValue(65_536));
const dataStreamId = v.pipe(v.number(), v.safeInteger(), v.minValue(1), v.maxValue(2_147_483_647));
const anyStreamId = v.pipe(v.number(), v.safeInteger(), v.minValue(0), v.maxValue(2_147_483_647));
export const MAX_FRAME_PAYLOAD_BYTES = TRANSPORT_LIMITS.maxDataChunkBytes;

export const ServerHelloSchema = v.pipe(
  v.strictObject({
    kind: v.literal("server.hello"),
    connectionId: ConnectionIdSchema,
    challengeId: ConnectionChallengeIdSchema,
    challenge: ConnectionChallengeSchema,
    clientNonce: ConnectionChallengeSchema,
    protocolVersion: ProtocolVersionSchema,
    features: ProtocolFeatureSetSchema,
    identity: EnvironmentIdentitySchema,
    identityProof: P256SignatureSchema,
  }),
  v.description(
    "The client supplies a fresh public nonce in the WebSocket upgrade query (nonce). Verify the signed echo with the pinned environment key before sending a proof. Sign the canonical JSON of all hello fields except identityProof.",
  ),
);
export type ServerHello = v.InferOutput<typeof ServerHelloSchema>;

export type AuthorizationExpectation = Pick<
  v.InferOutput<typeof SessionAuthorizedSchema>,
  "principal" | "signer" | "protocolVersion" | "features"
>;
export function matchesAuthorization(
  hello: ServerHello,
  authorized: v.InferOutput<typeof SessionAuthorizedSchema>,
  expected: AuthorizationExpectation,
): boolean {
  const { principal, signer, protocolVersion, features } = authorized;
  const identityMatches =
    principal.kind === "device" &&
    expected.principal.kind === "device" &&
    signer.kind === "device" &&
    expected.signer.kind === "device"
      ? principal.deviceId === signer.deviceId &&
        principal.deviceId === expected.principal.deviceId &&
        principal.ownerId === expected.principal.ownerId &&
        signer.deviceId === expected.signer.deviceId
      : principal.kind === "executor" &&
        expected.principal.kind === "executor" &&
        signer.kind === "executor" &&
        expected.signer.kind === "executor" &&
        signer.principalId === principal.id &&
        signer.principalId === expected.signer.principalId &&
        principal.executorInstanceId === expected.principal.executorInstanceId &&
        principal.threadId === expected.principal.threadId &&
        principal.attemptId === expected.principal.attemptId;
  const selected = new Set(expected.features);
  return (
    hello.connectionId === authorized.connectionId &&
    hello.identity.id === authorized.environmentId &&
    identityMatches &&
    principal.id === expected.principal.id &&
    signer.keyId === expected.signer.keyId &&
    protocolVersion.major === expected.protocolVersion.major &&
    protocolVersion.minor === expected.protocolVersion.minor &&
    protocolVersion.major === hello.protocolVersion.major &&
    protocolVersion.minor <= hello.protocolVersion.minor &&
    features.length === selected.size &&
    new Set(features).size === features.length &&
    features.every((feature) => selected.has(feature) && hello.features.includes(feature))
  );
}
export function matchesAuthorizedConfiguration(
  hello: ServerHello,
  authorized: v.InferOutput<typeof SessionAuthorizedSchema>,
  configuration: v.InferOutput<typeof SessionConfigurationSchema>,
  expected: AuthorizationExpectation,
): boolean {
  return (
    matchesAuthorization(hello, authorized, expected) &&
    authorized.connectionId === configuration.connectionId &&
    authorized.environmentId === configuration.environment.id &&
    authorized.environmentSessionId === configuration.environmentSessionId
  );
}

export const ControlMessageSchema = v.union([
  v.strictObject({
    kind: v.literal("executor.quotaChanged"),
    source: QuotaSourceSchema,
    version: safeCounter,
  }),
  ThreadUsageChangedSchema,
  v.pipe(
    v.strictObject({ kind: v.literal("executor.listChanged") }),
    v.description(
      "Sent from protocol minor 12 to a session that may read executor.list after an instance was configured, enabled or disabled, signed in or out, or its capability snapshot changed. Read executor.list again.",
    ),
  ),
  DeviceListChangedSchema,
  DevicePairingChangedSchema,
  ReachChangedSchema,
  v.pipe(
    v.strictObject({ kind: v.literal("project.listChanged") }),
    v.description(
      "Sent from protocol minor 12 after a project the session may view was added or changed, or the set of projects it may view changed. Read project.list again.",
    ),
  ),
  GitStatusChangedSchema,
  TerminalGapSchema,
  v.strictObject({
    kind: v.literal("terminal.state"),
    subscriptionId: SubscriptionIdSchema,
    session: TerminalSessionSchema,
  }),
  PreviewStateNotificationSchema,
  PortObservationsNotificationSchema,
  ScheduledTasksChangedSchema,
  ServerHelloSchema,
  ClientAuthenticationSchema,
  SessionAuthorizedSchema,
  SessionConfigurationSchema,
  SessionRejectedSchema,
  PairingRequestSchema,
  PairingPendingSchema,
  PairingChallengeSchema,
  PairingExchangeSchema,
  DevicePairingResultSchema,
  SignedRequestSchema,
  InboundSettingWriteSchema,
  CommandReceiptSchema,
  v.strictObject({
    kind: v.literal("transport.content"),
    transferId: ContentTransferIdSchema,
    streamId: dataStreamId,
    byteLength: safeCounter,
    encoding: v.literal("utf8Json"),
  }),
  v.strictObject({ kind: v.literal("transport.probe"), serial: safeCounter }),
  v.strictObject({ kind: v.literal("transport.echo"), serial: safeCounter }),
  v.strictObject({
    kind: v.literal("stream.reset"),
    streamId: anyStreamId,
    reason: v.picklist(["cancelled", "unknownStream", "overloaded", "contentChanged"]),
  }),
  v.strictObject({
    kind: v.literal("subscription.begin"),
    subscriptionId: SubscriptionIdSchema,
    passId: SyncPassIdSchema,
    base: v.nullable(SyncCursorSchema),
    through: SyncCursorSchema,
    mode: v.picklist(["replace", "merge"]),
  }),
  v.strictObject({
    kind: v.literal("subscription.reset"),
    subscriptionId: SubscriptionIdSchema,
    reason: v.picklist([
      "cursorExpired",
      "rangeChanged",
      "authorizationChanged",
      "databaseGenerationChanged",
      "shapeChanged",
    ]),
  }),
  v.strictObject({
    kind: v.literal("subscription.seal"),
    pages: safeCounter,
    subscriptionId: SubscriptionIdSchema,
    passId: SyncPassIdSchema,
    cursor: SyncCursorSchema,
  }),
  v.strictObject({
    kind: v.literal("subscription.ended"),
    subscriptionId: SubscriptionIdSchema,
    reason: v.picklist([
      "clientClosed",
      "authorizationRevoked",
      "backlogExceeded",
      "acknowledgementTimeout",
    ]),
  }),
]);
export type ControlMessage = v.InferOutput<typeof ControlMessageSchema>;

export const SynchronizedObjectSchema = v.variant("objectType", [
  v.strictObject({ objectType: v.literal("environment"), value: EnvironmentSchema }),
  v.strictObject({ objectType: v.literal("project"), value: ProjectSchema }),
  v.strictObject({ objectType: v.literal("worktree"), value: WorktreeSchema }),
  v.strictObject({ objectType: v.literal("thread"), value: ThreadSchema }),
  v.strictObject({ objectType: v.literal("message"), value: MessageSchema }),
  v.strictObject({ objectType: v.literal("round"), value: RoundSchema }),
  v.strictObject({ objectType: v.literal("todoRequest"), value: TodoRequestSchema }),
  v.strictObject({ objectType: v.literal("checkpointCapture"), value: CheckpointCaptureSchema }),
]);

export const ObjectReplacementSchema = v.strictObject({
  kind: v.literal("object.replace"),
  object: SynchronizedObjectSchema,
});

export const ObjectChangeSchema = v.union([
  TextReturnedEventSchema,
  ContextOperationChangeSchema,
  v.strictObject({
    kind: v.literal("executor.observation"),
    observation: ExecutorSessionObservationSchema,
  }),
  v.strictObject({ kind: v.literal("tool.activity"), item: ToolActivityHistoryItemSchema }),
  v.strictObject({ kind: v.literal("timeline.reasoning"), item: ReasoningHistoryItemSchema }),
  v.strictObject({ kind: v.literal("timeline.plan"), item: PlanHistoryItemSchema }),
  v.pipe(
    v.strictObject({
      kind: v.literal("timeline.sessionSwitch"),
      item: SessionSwitchHistoryItemSchema,
    }),
    v.description("Sent in a thread subscription from protocol minor 11."),
  ),
  v.strictObject({ kind: v.literal("child.resultTransfer"), transfer: ChildResultTransferSchema }),
  v.pipe(
    v.strictObject({ kind: v.literal("child.overview"), overview: ChildOverviewSchema }),
    v.description(
      "Sent in a thread subscription from protocol minor 9. A replacing pass carries every delegated child of the thread; a merging pass carries the ones that changed.",
    ),
  ),
  v.pipe(
    v.strictObject({ kind: v.literal("descendant.request"), request: DescendantRequestSchema }),
    v.description(
      "Sent in a thread subscription from protocol minor 9. A replacing pass carries every open request of the thread's delegated descendants; a merging pass carries each one that opened, changed or was settled.",
    ),
  ),
  v.pipe(
    v.strictObject({ kind: v.literal("thread.context"), context: ThreadContextSchema }),
    v.description(
      "Sent in a thread subscription from protocol minor 10. A replacing pass carries the thread's context state when one is known; a merging pass carries it when it changed.",
    ),
  ),
  v.pipe(
    v.strictObject({ kind: v.literal("thread.session"), session: ThreadSessionSchema }),
    v.description(
      "Sent in a thread subscription from protocol minor 11. A replacing pass carries the thread's session binding when it has one; a merging pass carries it when it changed.",
    ),
  ),
  v.strictObject({ kind: v.literal("app.noteRead"), observation: AppNoteReadSchema }),
  v.strictObject({ kind: v.literal("thread.summary"), summary: ThreadSummarySchema }),
  v.strictObject({ kind: v.literal("list.counts"), counts: ListCountsSchema }),
  v.strictObject({ kind: v.literal("forge.progress"), operation: ForgeProgressSchema }),
  v.strictObject({ kind: v.literal("forge.observation"), history: ForgeHistorySchema }),
  v.strictObject({
    kind: v.literal("checkpoint.rollbackProgress"),
    progress: RollbackProgressSchema,
  }),

  v.strictObject({ kind: v.literal("worktree.state"), view: WorktreeViewSchema }),
  v.strictObject({ kind: v.literal("attention.facts"), facts: AttentionFactsSchema }),
  ObjectReplacementSchema,
  v.strictObject({
    kind: v.literal("object.remove"),
    key: ObjectKeySchema,
    version: ObjectVersionSchema,
  }),
  v.strictObject({ kind: v.literal("window.enter"), key: ObjectKeySchema }),
  v.strictObject({ kind: v.literal("window.leave"), key: ObjectKeySchema }),
  v.strictObject({
    kind: v.literal("todo.reconcile"),
    todoRequestId: TodoRequestIdSchema,
    result: v.variant("kind", [
      v.strictObject({ kind: v.literal("current"), request: TodoRequestSchema }),
      v.strictObject({ kind: v.literal("removed") }),
      v.strictObject({ kind: v.literal("inaccessible") }),
    ]),
  }),
]);

const fullPage = v.strictObject({
  kind: v.literal("subscription.page"),
  subscriptionId: SubscriptionIdSchema,
  passId: SyncPassIdSchema,
  through: SyncCursorSchema,
  pageNumber: pageIndex,
  pageCount,
  changes: v.array(ObjectChangeSchema),
});
const listPage = v.strictObject({
  ...fullPage.entries,
  through: v.strictObject({
    ...SyncCursorSchema.entries,
    shapeVersion: v.picklist([2, 3, 4]),
    scope: SyncCursorSchema.entries.scope.options[0],
  }),
  changes: v.array(v.union([ListValueChangeSchema, ObjectChangeSchema])),
});
export const SubscriptionPageSchema = v.union([listPage, fullPage]);
export type SubscriptionPage = v.InferOutput<typeof fullPage>;

export const HistoryPageSchema = v.strictObject({
  kind: v.literal("history.page"),
  threadId: ThreadIdSchema,
  anchor: HistoryAnchorIdSchema,
  verifiedAt: SyncCursorSchema,
  pageNumber: pageIndex,
  pageCount,
  rows: v.array(
    v.union([
      SynchronizedObjectSchema,
      v.strictObject({
        objectType: v.literal("timelineItem"),
        value: TimelineItemSchema,
      }),
    ]),
  ),
  olderAnchor: v.nullable(HistoryAnchorIdSchema),
});
export type HistoryPage = v.InferOutput<typeof HistoryPageSchema>;

export function readSubscriptionPage(
  raw: unknown,
  installed: v.InferOutput<typeof SyncCursorSchema> | null,
) {
  const parsed = v.safeParse(SubscriptionPageSchema, raw);
  return parsed.success
    ? { kind: "page" as const, page: parsed.output }
    : { kind: "gap" as const, installed };
}

export const ContentChunkHeaderSchema = v.pipe(
  v.strictObject({
    kind: v.literal("content.chunk"),
    transferId: ContentTransferIdSchema,
    offsetBytes: safeCounter,
    byteLength: v.pipe(
      v.number(),
      v.safeInteger(),
      v.minValue(1),
      v.maxValue(MAX_FRAME_PAYLOAD_BYTES),
    ),
    payloadEncoding: v.literal("binary"),
  }),
  v.description(
    "The following binary payload has byteLength raw bytes. The complete WebSocket message, including its JSON header, is limited by TransportLimits.maxDataChunkBytes.",
  ),
);
export type ContentChunkHeader = v.InferOutput<typeof ContentChunkHeaderSchema>;

export const RoundLiveFrameSchema = v.strictObject({
  kind: v.literal("round.live"),
  subscriptionId: SubscriptionIdSchema,
  threadId: ThreadIdSchema,
  roundId: RoundIdSchema,
  attemptId: AttemptIdSchema,
  itemId: NativeItemIdSchema,
  role: v.picklist(["assistant", "reasoning"]),
  offset: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
  text: v.string(),
  final: v.boolean(),
});
export type RoundLiveFrame = v.InferOutput<typeof RoundLiveFrameSchema>;

const positiveFrameLength = v.pipe(
  v.number(),
  v.safeInteger(),
  v.minValue(1),
  v.maxValue(TRANSPORT_LIMITS.maxDataChunkBytes),
);
export const DataMessageSchema = v.union([
  v.strictObject({
    kind: v.literal("git.status"),
    subscriptionId: SubscriptionIdSchema,
    snapshot: GitStatusSchema,
  }),
  TerminalSnapshotSchema,
  TerminalOutputSchema,
  v.strictObject({ kind: v.literal("preview.frame"), ...PreviewFrameSchema.entries }),
  SubscriptionPageSchema,
  HistoryPageSchema,
  ToolActivityDetailFrameSchema,
  RoundLiveFrameSchema,
  ContentChunkHeaderSchema,
]);
export type DataMessage = v.InferOutput<typeof DataMessageSchema>;

export const FlowWindowSchema = v.strictObject({
  lane: v.literal("window"),
  epoch: ConnectionIdSchema,
  streamId: anyStreamId,
  consumedBytes: safeCounter,
  limitBytes: v.pipe(
    safeCounter,
    v.description(
      "Absolute send limit. Advance by consumed bytes. At the limit pause only this stream. Control messages take priority between chunks.",
    ),
  ),
});

export const TransportFrameHeaderSchema = v.union([
  v.strictObject({
    lane: v.literal("control"),
    epoch: ConnectionIdSchema,
    streamId: v.literal(0),
    offsetBytes: safeCounter,
    message: ControlMessageSchema,
  }),
  v.strictObject({
    lane: v.literal("data"),
    epoch: ConnectionIdSchema,
    streamId: dataStreamId,
    offsetBytes: safeCounter,
    message: DataMessageSchema,
  }),
  FlowWindowSchema,
]);
export type TransportFrameHeader = v.InferOutput<typeof TransportFrameHeaderSchema>;
export type ControlTransportFrame = Extract<TransportFrameHeader, { lane: "control" }>;
export type SubscriptionDataFrame = Omit<
  Extract<TransportFrameHeader, { lane: "data" }>,
  "message"
> & { message: Exclude<DataMessage, ContentChunkHeader> };
export type BinaryContentFrame = Omit<
  Extract<TransportFrameHeader, { lane: "data" }>,
  "message"
> & { message: ContentChunkHeader; payload: Uint8Array };
export type TransportFrame =
  | ControlTransportFrame
  | SubscriptionDataFrame
  | BinaryContentFrame
  | v.InferOutput<typeof FlowWindowSchema>;

export type FlowWindow = v.InferOutput<typeof FlowWindowSchema>;

export function isValidFlowWindow(window: FlowWindow): boolean {
  return window.consumedBytes <= window.limitBytes;
}

export function readBinaryContent(
  header: TransportFrameHeader,
  payload: Uint8Array,
  headerByteLength: number,
): BinaryContentFrame | null {
  if (
    header.lane !== "data" ||
    header.message.kind !== "content.chunk" ||
    header.message.byteLength !== payload.byteLength ||
    !Number.isSafeInteger(headerByteLength) ||
    headerByteLength < 2 ||
    4 + headerByteLength + payload.byteLength > TRANSPORT_LIMITS.maxDataChunkBytes
  )
    return null;
  return { ...header, message: header.message, payload };
}

export const TransportSchema = {
  ServerHello: ServerHelloSchema,
  ControlMessage: ControlMessageSchema,
  SynchronizedObject: SynchronizedObjectSchema,
  ObjectReplacement: ObjectReplacementSchema,
  ObjectChange: ObjectChangeSchema,
  SubscriptionPage: SubscriptionPageSchema,
  HistoryPage: HistoryPageSchema,
  RoundLiveFrame: RoundLiveFrameSchema,
  ContentChunkHeader: ContentChunkHeaderSchema,
  DataMessage: DataMessageSchema,
  FlowWindow: FlowWindowSchema,
  TransportFrameHeader: TransportFrameHeaderSchema,
};

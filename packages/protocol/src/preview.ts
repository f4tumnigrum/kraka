import * as v from "valibot";
import {
  AttemptIdSchema,
  BrowserProfileIdSchema,
  CommandIdSchema,
  ConnectionIdSchema,
  ContentTransferIdSchema,
  DeviceIdSchema,
  EnvironmentGenerationSchema,
  EnvironmentIdSchema,
  ExecutorInstanceIdSchema,
  HostInstanceIdSchema,
  PreviewNavigationIdSchema,
  PreviewSnapshotIdSchema,
  PreviewTabIdSchema,
  SubscriptionIdSchema,
  ThreadIdSchema,
} from "./ids";
import { DevelopmentUrlSchema, PortObservationResultSchema, PortServiceSchema } from "./ports";

const time = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const cssPixel = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
const streamId = v.pipe(v.number(), v.safeInteger(), v.minValue(1), v.maxValue(2_147_483_647));
function counter<const T extends string>(brand: T) {
  return v.pipe(v.string(), v.regex(/^[1-9][0-9]*$/), v.brand(brand));
}
export const PreviewStateVersionSchema = counter("PreviewStateVersion");
export const PreviewControlEpochSchema = counter("PreviewControlEpoch");
export const PreviewFrameNumberSchema = counter("PreviewFrameNumber");
export const PREVIEW_LIMITS = {
  navigationTimeoutMs: 10_000,
  conditionWaitTimeoutMs: 10_000,
  frameAckTimeoutMs: 10_000,
  maxInFlightFrames: 1,
  maxPendingFrames: 1,
  unknownActionRetries: 0,
  idleHiddenTabMs: 1_800_000,
  maxProfiles: 24,
  maxProfileNameLength: 48,
  maxSampledTextLength: 20_000,
  maxSampledElements: 200,
  maxDiagnostics: 200,
  maxExpressionLength: 65_536,
} as const;

/** Stable loading-host identity also partitions browser profiles across environments and devices. */
export const PreviewHostSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("environmentBrowser") }),
  v.strictObject({ kind: v.literal("desktopBrowser"), deviceId: DeviceIdSchema }),
  v.strictObject({ kind: v.literal("deviceBrowser"), deviceId: DeviceIdSchema }),
]);
export const BrowserProfileIdentitySchema = v.strictObject({
  environmentId: EnvironmentIdSchema,
  host: PreviewHostSchema,
  profileId: BrowserProfileIdSchema,
});
export const BrowserProfileSchema = v.strictObject({
  ...BrowserProfileIdentitySchema.entries,
  name: v.pipe(v.string(), v.minLength(1), v.maxLength(PREVIEW_LIMITS.maxProfileNameLength)),
  storage: v.variant("kind", [
    v.strictObject({
      kind: v.literal("persistent"),
      partition: v.pipe(v.string(), v.minLength(1)),
    }),
    v.strictObject({ kind: v.literal("ephemeral"), incognito: v.boolean() }),
  ]),
});
export const BrowserProfilesSchema = v.pipe(
  v.array(BrowserProfileSchema),
  v.maxLength(PREVIEW_LIMITS.maxProfiles),
);
export const BrowserProfileClearResultSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("cleared"), profile: BrowserProfileIdentitySchema }),
  v.strictObject({ kind: v.literal("unsupported"), profile: BrowserProfileIdentitySchema }),
  v.strictObject({
    kind: v.literal("failed"),
    profile: BrowserProfileIdentitySchema,
    reason: v.string(),
  }),
]);
export const PreviewAddressSchema = v.strictObject({
  environmentId: EnvironmentIdSchema,
  environmentGeneration: EnvironmentGenerationSchema,
  threadId: ThreadIdSchema,
  host: PreviewHostSchema,
  hostGeneration: HostInstanceIdSchema,
  tabId: PreviewTabIdSchema,
});
export const PreviewViewportSchema = v.strictObject({ width: cssPixel, height: cssPixel });
export const PreviewControlSchema = v.strictObject({
  epoch: PreviewControlEpochSchema,
  owner: v.variant("kind", [
    v.strictObject({ kind: v.literal("unclaimed") }),
    v.strictObject({
      kind: v.literal("executor"),
      instanceId: ExecutorInstanceIdSchema,
      attemptId: AttemptIdSchema,
    }),
    v.strictObject({
      kind: v.literal("human"),
      deviceId: DeviceIdSchema,
      connectionId: ConnectionIdSchema,
    }),
  ]),
});
const navigation = { navigationId: PreviewNavigationIdSchema, requestedUrl: DevelopmentUrlSchema };
export const PreviewNavigationSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("idle") }),
  v.strictObject({ kind: v.literal("loading"), ...navigation, startedAt: time }),
  v.strictObject({
    kind: v.literal("success"),
    ...navigation,
    accessUrl: DevelopmentUrlSchema,
    sampledAt: time,
  }),
  v.strictObject({
    kind: v.literal("loadFailed"),
    ...navigation,
    sampledAt: time,
    reason: v.picklist(["timeout", "network", "tlsRejected", "hostUnavailable", "unsupported"]),
  }),
]);
export const PreviewTabSnapshotSchema = v.strictObject({
  address: PreviewAddressSchema,
  stateVersion: PreviewStateVersionSchema,
  title: v.string(),
  profile: BrowserProfileIdentitySchema,
  availability: v.picklist(["available", "hostDisconnected", "closed"]),
  visibility: v.picklist(["visible", "hidden"]),
  viewport: v.optional(PreviewViewportSchema),
  navigation: PreviewNavigationSchema,
  control: PreviewControlSchema,
});
export const PreviewElementReferenceSchema = v.strictObject({
  address: PreviewAddressSchema,
  navigationId: PreviewNavigationIdSchema,
  snapshotId: PreviewSnapshotIdSchema,
  controlEpoch: PreviewControlEpochSchema,
  elementId: v.pipe(v.string(), v.minLength(1)),
});
export const PreviewNavigateSchema = v.strictObject({
  address: PreviewAddressSchema,
  controlEpoch: PreviewControlEpochSchema,
  navigationId: PreviewNavigationIdSchema,
  requestedUrl: DevelopmentUrlSchema,
  /**
   * Absent means PREVIEW_LIMITS.navigationTimeoutMs. The schema adds no default, because a
   * signature covers the request exactly as its sender wrote it.
   */
  timeoutMs: v.optional(v.pipe(v.number(), v.safeInteger(), v.minValue(1))),
});
export const PreviewOpenSchema = v.strictObject({
  threadId: ThreadIdSchema,
  service: v.nullish(PortServiceSchema),
  requestedUrl: DevelopmentUrlSchema,
  host: PreviewHostSchema,
  profile: v.optional(BrowserProfileIdentitySchema),
});
export const PreviewListSchema = v.strictObject({ threadId: ThreadIdSchema });
export const PreviewResizeSchema = v.strictObject({
  address: PreviewAddressSchema,
  controlEpoch: PreviewControlEpochSchema,
  ...PreviewViewportSchema.entries,
});
export const PreviewTakeControlSchema = v.strictObject({
  address: PreviewAddressSchema,
  controlEpoch: PreviewControlEpochSchema,
});
export const PreviewReleaseControlSchema = PreviewTakeControlSchema;
export const PreviewWatchSchema = v.strictObject({
  address: PreviewAddressSchema,
  subscriptionId: SubscriptionIdSchema,
  streamId,
});
const condition = v.variant("kind", [
  v.strictObject({
    kind: v.literal("element"),
    selector: v.pipe(v.string(), v.minLength(1)),
    state: v.picklist(["attached", "visible", "hidden", "detached"]),
  }),
  v.strictObject({ kind: v.literal("text"), text: v.pipe(v.string(), v.minLength(1)) }),
  v.strictObject({ kind: v.literal("url"), url: DevelopmentUrlSchema }),
]);
/** Every condition must hold on the specified navigation before the deadline. */
export const PreviewWaitSchema = v.strictObject({
  commandId: CommandIdSchema,
  address: PreviewAddressSchema,
  navigationId: PreviewNavigationIdSchema,
  conditions: v.tupleWithRest([condition], condition),
  /**
   * Absent means PREVIEW_LIMITS.conditionWaitTimeoutMs. The schema adds no default, because a
   * signature covers the request exactly as its sender wrote it.
   */
  timeoutMs: v.optional(v.pipe(v.number(), v.safeInteger(), v.minValue(1))),
});
export const PreviewWaitResultSchema = v.strictObject({
  commandId: CommandIdSchema,
  address: PreviewAddressSchema,
  navigationId: PreviewNavigationIdSchema,
  sampledAt: time,
  outcome: v.picklist(["satisfied", "timedOut", "navigationChanged", "hostUnavailable"]),
});
export const PREVIEW_READ_PARTS = ["text", "controls", "diagnostics", "screenshot"] as const;
const readPart = v.picklist(PREVIEW_READ_PARTS);
/** A sample needs thread.view only. It reads the named navigation and reuses the current control epoch. */
export const PreviewReadSchema = v.strictObject({
  address: PreviewAddressSchema,
  navigationId: PreviewNavigationIdSchema,
  parts: v.tupleWithRest([readPart], readPart),
});
/** A page dialog blocks its document until a dialog response answers this exact dialog. */
export const PreviewDialogSchema = v.strictObject({
  dialogId: v.pipe(v.string(), v.minLength(1)),
  type: v.picklist(["alert", "confirm", "prompt", "beforeunload"]),
  message: v.string(),
  defaultPrompt: v.string(),
  openedAt: time,
});
export const PreviewElementSchema = v.strictObject({
  reference: PreviewElementReferenceSchema,
  tag: v.string(),
  role: v.nullable(v.string()),
  name: v.string(),
  text: v.string(),
  value: v.nullable(v.string()),
  enabled: v.boolean(),
  visible: v.boolean(),
});
export const PreviewDiagnosticSchema = v.strictObject({
  type: v.picklist(["console", "exception", "navigation", "dialog"]),
  text: v.string(),
  sampledAt: time,
});
/** The bytes travel on the reader's own preview subscription, as the frame whose content is this reference. */
export const PreviewScreenshotSchema = v.strictObject({
  content: ContentTransferIdSchema,
  mediaType: v.literal("image/png"),
  width: cssPixel,
  height: cssPixel,
  byteLength: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
  capturedAt: time,
});
/** Every time is UTC Unix milliseconds. A part the host could not sample is named in `unavailable`. */
export const PreviewObservationSchema = v.strictObject({
  address: PreviewAddressSchema,
  navigationId: PreviewNavigationIdSchema,
  controlEpoch: PreviewControlEpochSchema,
  sampledAt: time,
  dialog: v.nullable(PreviewDialogSchema),
  text: v.optional(v.strictObject({ value: v.string(), truncated: v.boolean(), sampledAt: time })),
  controls: v.optional(
    v.strictObject({
      snapshotId: PreviewSnapshotIdSchema,
      elements: v.array(PreviewElementSchema),
      /** The document holds more elements than this sample lists. */
      truncated: v.boolean(),
      sampledAt: time,
    }),
  ),
  diagnostics: v.optional(v.array(PreviewDiagnosticSchema)),
  screenshot: v.optional(PreviewScreenshotSchema),
  unavailable: v.array(readPart),
});
export const PREVIEW_ACTION_KINDS = [
  "click",
  "type",
  "select",
  "drag",
  "dialog",
  "evaluate",
] as const;
/** Every action is a write. An element action carries the reference its snapshot issued. */
export const PreviewActionSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("click"), element: PreviewElementReferenceSchema }),
  v.strictObject({
    kind: v.literal("type"),
    element: PreviewElementReferenceSchema,
    text: v.string(),
  }),
  v.strictObject({
    kind: v.literal("select"),
    element: PreviewElementReferenceSchema,
    values: v.tupleWithRest([v.string()], v.string()),
  }),
  /** Both endpoints come from one snapshot. */
  v.strictObject({
    kind: v.literal("drag"),
    from: PreviewElementReferenceSchema,
    to: PreviewElementReferenceSchema,
  }),
  v.strictObject({
    kind: v.literal("dialog"),
    dialogId: v.pipe(v.string(), v.minLength(1)),
    response: v.picklist(["accept", "dismiss"]),
    promptText: v.optional(v.string()),
  }),
  v.strictObject({
    kind: v.literal("evaluate"),
    expression: v.pipe(v.string(), v.minLength(1), v.maxLength(PREVIEW_LIMITS.maxExpressionLength)),
  }),
]);
export const PreviewActSchema = v.strictObject({
  address: PreviewAddressSchema,
  navigationId: PreviewNavigationIdSchema,
  controlEpoch: PreviewControlEpochSchema,
  action: PreviewActionSchema,
});
const actionKind = v.picklist(PREVIEW_ACTION_KINDS);
/**
 * `completed` carries an evaluation's value as JSON text, absent when the expression returned undefined.
 * `unknown` means the action reached the browser and its outcome was lost. It is never sent again.
 */
export const PreviewActionResultSchema = v.variant("effect", [
  v.strictObject({
    effect: v.literal("completed"),
    action: actionKind,
    sampledAt: time,
    value: v.optional(v.string()),
  }),
  v.strictObject({
    effect: v.literal("evaluationFailed"),
    action: v.literal("evaluate"),
    sampledAt: time,
    error: v.strictObject({ name: v.string(), message: v.string() }),
  }),
  v.strictObject({ effect: v.literal("unknown"), action: actionKind, sampledAt: time }),
]);
/** A write that did not reach the page. `controlChanged` names the control the tab has now. */
export const PreviewRefusalSchema = v.strictObject({
  kind: v.literal("previewRefused"),
  reason: v.picklist([
    "controlChanged",
    "navigationChanged",
    "snapshotChanged",
    "elementUnavailable",
    "dialogUnavailable",
    "hostUnavailable",
  ]),
  control: v.optional(PreviewControlSchema),
});
export const PreviewFrameSchema = v.strictObject({
  address: PreviewAddressSchema,
  subscriptionId: SubscriptionIdSchema,
  frameNumber: PreviewFrameNumberSchema,
  sampledAt: time,
  byteLength: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
  content: ContentTransferIdSchema,
});
export const PreviewStateNotificationSchema = v.strictObject({
  kind: v.literal("preview.state"),
  snapshot: PreviewTabSnapshotSchema,
});
export const PortObservationsNotificationSchema = v.strictObject({
  kind: v.literal("port.observations"),
  threadId: ThreadIdSchema,
  result: PortObservationResultSchema,
});
export const PreviewFrameAckSchema = v.strictObject({
  address: PreviewAddressSchema,
  subscriptionId: SubscriptionIdSchema,
  through: PreviewFrameNumberSchema,
});
export type PreviewAddress = v.InferOutput<typeof PreviewAddressSchema>;
export type PreviewViewport = v.InferOutput<typeof PreviewViewportSchema>;
export type PreviewControl = v.InferOutput<typeof PreviewControlSchema>;
export type PreviewTabSnapshot = v.InferOutput<typeof PreviewTabSnapshotSchema>;
export type PreviewElementReference = v.InferOutput<typeof PreviewElementReferenceSchema>;
export type PreviewWait = v.InferOutput<typeof PreviewWaitSchema>;
export type PreviewNavigate = v.InferOutput<typeof PreviewNavigateSchema>;
export type PreviewOpen = v.InferOutput<typeof PreviewOpenSchema>;
export type PreviewResize = v.InferOutput<typeof PreviewResizeSchema>;
export type PreviewTakeControl = v.InferOutput<typeof PreviewTakeControlSchema>;
export type PreviewWatch = v.InferOutput<typeof PreviewWatchSchema>;
export type PreviewWaitResult = v.InferOutput<typeof PreviewWaitResultSchema>;
export type PreviewFrame = v.InferOutput<typeof PreviewFrameSchema>;
export type PreviewFrameAck = v.InferOutput<typeof PreviewFrameAckSchema>;
export type PreviewHost = v.InferOutput<typeof PreviewHostSchema>;
export type PreviewRead = v.InferOutput<typeof PreviewReadSchema>;
export type PreviewReadPart = (typeof PREVIEW_READ_PARTS)[number];
export type PreviewDialog = v.InferOutput<typeof PreviewDialogSchema>;
export type PreviewElement = v.InferOutput<typeof PreviewElementSchema>;
export type PreviewDiagnostic = v.InferOutput<typeof PreviewDiagnosticSchema>;
export type PreviewScreenshot = v.InferOutput<typeof PreviewScreenshotSchema>;
export type PreviewObservation = v.InferOutput<typeof PreviewObservationSchema>;
export type PreviewAction = v.InferOutput<typeof PreviewActionSchema>;
export type PreviewAct = v.InferOutput<typeof PreviewActSchema>;
export type PreviewActionResult = v.InferOutput<typeof PreviewActionResultSchema>;
export type PreviewRefusal = v.InferOutput<typeof PreviewRefusalSchema>;
export type BrowserProfile = v.InferOutput<typeof BrowserProfileSchema>;
export type BrowserProfileIdentity = v.InferOutput<typeof BrowserProfileIdentitySchema>;
export type BrowserProfileClearResult = v.InferOutput<typeof BrowserProfileClearResultSchema>;

export function matchesPreviewAddress(expected: PreviewAddress, current: PreviewAddress): boolean {
  if (expected.host.kind !== current.host.kind) return false;
  if (
    "deviceId" in expected.host &&
    (!("deviceId" in current.host) || expected.host.deviceId !== current.host.deviceId)
  )
    return false;
  return (
    expected.environmentId === current.environmentId &&
    expected.environmentGeneration === current.environmentGeneration &&
    expected.threadId === current.threadId &&
    expected.hostGeneration === current.hostGeneration &&
    expected.tabId === current.tabId
  );
}

/** Recheck against the current snapshot at dispatch. Authorization and current ownership remain separate prerequisites. */
export function isCurrentPreviewElement(
  reference: PreviewElementReference,
  current: Pick<
    PreviewElementReference,
    "address" | "navigationId" | "snapshotId" | "controlEpoch"
  >,
): boolean {
  return (
    matchesPreviewAddress(reference.address, current.address) &&
    reference.navigationId === current.navigationId &&
    reference.snapshotId === current.snapshotId &&
    reference.controlEpoch === current.controlEpoch
  );
}

/** The element references an action carries, in dispatch order. */
export function previewActionElements(action: PreviewAction): PreviewElementReference[] {
  if (action.kind === "drag") return [action.from, action.to];
  return "element" in action ? [action.element] : [];
}

export const previewSchemas = {
  EnvironmentGeneration: EnvironmentGenerationSchema,
  PreviewTabId: PreviewTabIdSchema,
  PreviewNavigationId: PreviewNavigationIdSchema,
  PreviewSnapshotId: PreviewSnapshotIdSchema,
  BrowserProfileId: BrowserProfileIdSchema,
  PreviewStateVersion: PreviewStateVersionSchema,
  PreviewControlEpoch: PreviewControlEpochSchema,
  PreviewFrameNumber: PreviewFrameNumberSchema,
  PreviewHost: PreviewHostSchema,
  BrowserProfileIdentity: BrowserProfileIdentitySchema,
  BrowserProfile: BrowserProfileSchema,
  BrowserProfiles: BrowserProfilesSchema,
  BrowserProfileClearResult: BrowserProfileClearResultSchema,
  PreviewAddress: PreviewAddressSchema,
  PreviewViewport: PreviewViewportSchema,
  PreviewControl: PreviewControlSchema,
  PreviewNavigation: PreviewNavigationSchema,
  PreviewTabSnapshot: PreviewTabSnapshotSchema,
  PreviewElementReference: PreviewElementReferenceSchema,
  PreviewNavigate: PreviewNavigateSchema,
  PreviewOpen: PreviewOpenSchema,
  PreviewList: PreviewListSchema,
  PreviewResize: PreviewResizeSchema,
  PreviewTakeControl: PreviewTakeControlSchema,
  PreviewReleaseControl: PreviewReleaseControlSchema,
  PreviewWatch: PreviewWatchSchema,
  PreviewWait: PreviewWaitSchema,
  PreviewWaitResult: PreviewWaitResultSchema,
  PreviewRead: PreviewReadSchema,
  PreviewDialog: PreviewDialogSchema,
  PreviewElement: PreviewElementSchema,
  PreviewDiagnostic: PreviewDiagnosticSchema,
  PreviewScreenshot: PreviewScreenshotSchema,
  PreviewObservation: PreviewObservationSchema,
  PreviewAction: PreviewActionSchema,
  PreviewAct: PreviewActSchema,
  PreviewActionResult: PreviewActionResultSchema,
  PreviewRefusal: PreviewRefusalSchema,
  PreviewFrame: PreviewFrameSchema,
  PreviewStateNotification: PreviewStateNotificationSchema,
  PortObservationsNotification: PortObservationsNotificationSchema,
  PreviewFrameAck: PreviewFrameAckSchema,
};

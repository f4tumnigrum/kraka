import * as v from "valibot";
import { ThreadIdSchema } from "../ids";
import { DevelopmentUrlSchema, PortObservationResultSchema } from "../ports";
import {
  PreviewActSchema,
  PreviewActionResultSchema,
  PreviewFrameAckSchema,
  PreviewListSchema,
  PreviewNavigateSchema,
  PreviewObservationSchema,
  PreviewOpenSchema,
  PreviewReadSchema,
  PreviewReleaseControlSchema,
  PreviewResizeSchema,
  PreviewTabSnapshotSchema,
  PreviewTakeControlSchema,
  PreviewWaitResultSchema,
  PreviewWaitSchema,
  PreviewWatchSchema,
} from "../preview";
import { type RequestMethodDefinition, defineRequestMethod } from "./define";

export const previewMethods = {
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
  readPreview: defineRequestMethod("preview.read", "thread.view", "thread", PreviewReadSchema),
  actOnPreview: defineRequestMethod("preview.act", "thread.view", "thread", PreviewActSchema, [
    "workspace.change",
  ]),
  waitForPreview: defineRequestMethod("preview.wait", "thread.view", "thread", PreviewWaitSchema),
} as const satisfies Readonly<Record<string, RequestMethodDefinition>>;

export const previewRequestResults = [
  v.strictObject({ kind: v.literal("portObservations"), result: PortObservationResultSchema }),
  v.strictObject({ kind: v.literal("previewList"), tabs: v.array(PreviewTabSnapshotSchema) }),
  v.strictObject({
    kind: v.literal("previewOpened"),
    snapshot: PreviewTabSnapshotSchema,
    entryUrl: v.optional(DevelopmentUrlSchema),
  }),
  v.strictObject({
    kind: v.literal("previewUnavailable"),
    reason: v.picklist(["isolation", "routing", "tlsRejected"]),
  }),
  v.strictObject({ kind: v.literal("previewUpdated"), snapshot: PreviewTabSnapshotSchema }),
  v.strictObject({ kind: v.literal("previewObserved"), observation: PreviewObservationSchema }),
  v.strictObject({ kind: v.literal("previewActed"), result: PreviewActionResultSchema }),
  v.strictObject({ kind: v.literal("previewWaited"), result: PreviewWaitResultSchema }),
] as const;

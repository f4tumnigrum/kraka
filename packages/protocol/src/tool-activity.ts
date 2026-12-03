import * as v from "valibot";
import {
  ContentTransferIdSchema,
  ObjectVersionSchema,
  SubscriptionIdSchema,
  ThreadIdSchema,
  TimelineItemIdSchema,
} from "./ids";
import { ToolActivityHistoryItemSchema } from "./timeline";

export const TOOL_ACTIVITY_DETAIL_MINOR = 2;

const capturedInput = v.variant("kind", [
  v.strictObject({ kind: v.literal("unobserved") }),
  v.strictObject({ kind: v.literal("captured"), json: v.string() }),
]);
const capturedOutput = v.variant("kind", [
  v.strictObject({ kind: v.literal("unobserved") }),
  v.strictObject({ kind: v.literal("partial"), text: v.string(), truncated: v.boolean() }),
  v.strictObject({ kind: v.literal("complete"), text: v.string() }),
]);

export const ToolActivityFileChangeSchema = v.strictObject({
  path: v.pipe(v.string(), v.minLength(1)),
  change: v.picklist(["created", "modified", "deleted", "moved"]),
  destination: v.nullable(v.pipe(v.string(), v.minLength(1))),
  patch: v.nullable(v.string()),
});

const ToolActivityStreamsSchema = v.strictObject({
  stdout: v.string(),
  stderr: v.string(),
});
const ToolActivitySourceSchema = v.strictObject({
  url: v.pipe(v.string(), v.minLength(1)),
  title: v.nullable(v.string()),
});

export const ToolActivityBodySchema = v.strictObject({
  input: capturedInput,
  output: capturedOutput,
  status: v.picklist(["running", "completed", "failed", "unknown"]),
  exitCode: v.nullable(v.pipe(v.number(), v.safeInteger())),
  success: v.nullable(v.boolean()),
  fileCoverage: v.literal("unknown"),
  changes: v.array(ToolActivityFileChangeSchema),
  streams: v.optional(
    v.pipe(
      v.nullable(ToolActivityStreamsSchema),
      v.description(
        "A command's standard output and standard error kept apart, when the executor reports them apart; output still holds the text the executor showed the model. Absent or null when they are not known apart. Sent from protocol minor 8.",
      ),
    ),
  ),
  sources: v.optional(
    v.pipe(
      v.array(ToolActivitySourceSchema),
      v.description(
        "The pages a web search returned, in the order the executor listed them, at most 50. Absent when they could not be read from the result. Sent from protocol minor 8.",
      ),
    ),
  ),
});

export const ToolActivityContentSchema = v.strictObject({
  item: ToolActivityHistoryItemSchema,
  body: ToolActivityBodySchema,
});
export const ToolActivityReferenceSchema = v.strictObject({
  threadId: ThreadIdSchema,
  itemId: TimelineItemIdSchema,
  version: ObjectVersionSchema,
  byteLength: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
  sha256: v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/)),
});

export const ToolActivityDetailFrameSchema = v.strictObject({
  kind: v.literal("tool.activity.detail"),
  subscriptionId: SubscriptionIdSchema,
  reference: ToolActivityReferenceSchema,
  transferId: ContentTransferIdSchema,
});

export const ToolActivityReadResultSchema = v.variant("kind", [
  v.strictObject({
    kind: v.literal("activityReadStarted"),
    subscriptionId: SubscriptionIdSchema,
    streamId: v.pipe(v.number(), v.safeInteger(), v.minValue(1), v.maxValue(2_147_483_647)),
  }),
  v.strictObject({
    kind: v.literal("activityVersionExpired"),
    replacement: ToolActivityReferenceSchema,
  }),
  v.strictObject({ kind: v.literal("activityUnsupported") }),
]);

export type ToolActivityBody = v.InferOutput<typeof ToolActivityBodySchema>;
export type ToolActivitySource = v.InferOutput<typeof ToolActivitySourceSchema>;
export type ToolActivityFileChange = v.InferOutput<typeof ToolActivityFileChangeSchema>;
export type ToolActivityReference = v.InferOutput<typeof ToolActivityReferenceSchema>;
export type ToolActivityDetailFrame = v.InferOutput<typeof ToolActivityDetailFrameSchema>;
export type ToolActivityReadResult = v.InferOutput<typeof ToolActivityReadResultSchema>;

export const toolActivitySchemas = {
  ToolActivityFileChange: ToolActivityFileChangeSchema,
  ToolActivityStreams: ToolActivityStreamsSchema,
  ToolActivitySource: ToolActivitySourceSchema,
  ToolActivityBody: ToolActivityBodySchema,
  ToolActivityContent: ToolActivityContentSchema,
  ToolActivityReference: ToolActivityReferenceSchema,
  ToolActivityDetailFrame: ToolActivityDetailFrameSchema,
  ToolActivityReadResult: ToolActivityReadResultSchema,
};

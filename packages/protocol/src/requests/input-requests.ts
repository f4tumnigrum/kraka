import * as v from "valibot";
import {
  AttemptIdSchema,
  DeliveryIdSchema,
  MessageIdSchema,
  RoundIdSchema,
  ThreadIdSchema,
} from "../ids";
import { InputContentSchema } from "../input-content";
import { QueueOrderSchema, QueueUpdateSchema, QueuedTargetSchema } from "../queue-changes";
import { type RequestMethodDefinition, defineRequestMethod } from "./define";
import { RoundTargetPayloadSchema } from "./round-requests";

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

export const inputMethods = {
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
} as const satisfies Readonly<Record<string, RequestMethodDefinition>>;

export const inputRequestResults = [
  v.strictObject({ kind: v.literal("queueUpdated"), update: QueueUpdateSchema }),
  v.strictObject({
    kind: v.literal("inputScheduled"),
    messageId: MessageIdSchema,
    roundId: RoundIdSchema,
    attemptId: AttemptIdSchema,
    deliveryId: DeliveryIdSchema,
  }),
] as const;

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
  sendQueuedNow: defineRequestMethod(
    "input.sendQueuedNow",
    "thread.send",
    "thread",
    v.pipe(
      QueuedTargetSchema,
      v.description(
        "From protocol minor 18. Sends a waiting input next in one step: the round moves ahead of every other waiting round it may pass and a held queue is released. baseVersion is the round's version; a round that changed or left the queue is refused with queueConflict, a queue whose head is uncertain with queueHeld. The receipt is queueUpdated with the new positions. An executor that can take input into its running round is asked with input.steer instead.",
      ),
    ),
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

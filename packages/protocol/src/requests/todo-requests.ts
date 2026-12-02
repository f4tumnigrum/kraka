import * as v from "valibot";
import { ExecutorPrincipalSchema } from "../access";
import { unixMilliseconds } from "../common-fields";
import { ProtocolFeatureSchema, RequestSignerSchema } from "../handshake";
import {
  CommandIdSchema,
  DeviceIdSchema,
  MessageIdSchema,
  PrincipalIdSchema,
  ThreadIdSchema,
  TodoRequestIdSchema,
} from "../ids";
import { AttachmentReferenceSchema } from "../objects";
import { PrivateSecretSubmissionSchema, SecretReceiptSchema } from "../private-secrets";
import { type RequestMethodDefinition, defineRequestMethod } from "./define";
import { parent } from "./thread-requests";

export const QuestionAnswerSchema = v.strictObject({
  questionKey: v.pipe(v.string(), v.minLength(1), v.maxLength(256)),
  answer: v.pipe(v.string(), v.maxLength(8_192)),
  selected: v.optional(
    v.pipe(
      v.array(v.pipe(v.string(), v.minLength(1), v.maxLength(8_192))),
      v.minLength(1),
      v.maxLength(64),
      v.description(
        "The chosen choices of a question that offers some, in the order chosen. The answer text is these joined by a comma and a space. More than one is accepted only when the question allows multiple.",
      ),
    ),
  ),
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

const TodoTargetPayloadSchema = v.strictObject({
  threadId: ThreadIdSchema,
  todoRequestId: TodoRequestIdSchema,
});

export const todoMethods = {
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
} as const satisfies Readonly<Record<string, RequestMethodDefinition>>;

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

export const todoRequestResults = [
  v.strictObject({ kind: v.literal("secretReceipt"), receipt: SecretReceiptSchema }),
  TodoReplyRecordSchema,
  v.strictObject({ kind: v.literal("todoAnswerStored"), todoRequestId: TodoRequestIdSchema }),
] as const;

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

export const todoRequestSchemas = { PrivateSecretRequest: PrivateSecretRequestSchema } as const;

import * as v from "valibot";
import {
  AttachmentDigestSchema,
  AttachmentDownloadSourceSchema,
  AttachmentTargetSchema,
  AttachmentUploadStatusSchema,
  MAX_ATTACHMENT_BYTES,
  UploadedAttachmentSchema,
} from "../attachments";
import { safeCounter } from "../common-fields";
import { AttachmentIdSchema, ContentTransferIdSchema, ThreadIdSchema } from "../ids";
import { AttachmentReferenceSchema } from "../objects";
import { type RequestMethodDefinition, defineRequestMethod } from "./define";

const UploadTargetSchema = AttachmentTargetSchema;

const attachmentDownloadAddress = {
  transferId: ContentTransferIdSchema,
  threadId: ThreadIdSchema,
};

export const attachmentMethods = {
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
} as const satisfies Readonly<Record<string, RequestMethodDefinition>>;

export const attachmentRequestResults = [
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
] as const;

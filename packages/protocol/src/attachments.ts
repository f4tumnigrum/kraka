import * as v from "valibot";
import {
  AttemptIdSchema,
  AttachmentIdSchema,
  CommandIdSchema,
  ExecutorInstanceIdSchema,
  MessageIdSchema,
  ObjectVersionSchema,
  PrincipalIdSchema,
  ProjectIdSchema,
  ThreadIdSchema,
  TodoRequestIdSchema,
  WorktreeGenerationSchema,
} from "./ids";
import { AttachmentReferenceSchema } from "./objects";
import { DirectoryBindingSchema } from "./workspace";
import { WorkspaceRelativePathSchema } from "./git-types";

const time = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const byteLength = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
export const MAX_ATTACHMENT_BYTES = 20_000_000;
export const MAX_MESSAGE_ATTACHMENT_BYTES = 60_000_000;
export const INCOMPLETE_ATTACHMENT_IDLE_MS = 3_600_000;
export const UNCLAIMED_ATTACHMENT_LIFETIME_MS = 86_400_000;
export const AttachmentDigestSchema = v.pipe(v.string(), v.regex(/^[a-f0-9]{64}$/));

export const AttachmentTargetSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("project"), projectId: ProjectIdSchema }),
  v.strictObject({ kind: v.literal("thread"), threadId: ThreadIdSchema }),
]);

export const AttachmentOwnerSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("person"), principalId: PrincipalIdSchema }),
  v.strictObject({
    kind: v.literal("executor"),
    principalId: PrincipalIdSchema,
    instanceId: ExecutorInstanceIdSchema,
    threadId: ThreadIdSchema,
    attemptId: AttemptIdSchema,
  }),
]);

export const AttachmentClaimAddressSchema = v.variant("kind", [
  v.strictObject({
    kind: v.literal("message"),
    commandId: CommandIdSchema,
    threadId: ThreadIdSchema,
    messageId: MessageIdSchema,
  }),
  v.strictObject({
    kind: v.literal("answer"),
    commandId: CommandIdSchema,
    threadId: ThreadIdSchema,
    messageId: MessageIdSchema,
    todoRequestId: TodoRequestIdSchema,
    questionKey: v.pipe(v.string(), v.minLength(1), v.maxLength(256)),
  }),
]);

export const AttachmentClaimStateSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("available") }),
  v.strictObject({ kind: v.literal("claimed"), address: AttachmentClaimAddressSchema }),
  v.strictObject({ kind: v.literal("released"), releasedAt: time }),
  v.strictObject({ kind: v.literal("expired"), expiredAt: time }),
]);

export const AttachmentRefusalReasonSchema = v.picklist([
  "expired",
  "idConflict",
  "invalidState",
  "notFound",
]);
export const AttachmentRefusalSchema = v.strictObject({
  kind: v.literal("attachmentRefused"),
  attachmentId: AttachmentIdSchema,
  reason: AttachmentRefusalReasonSchema,
});

export const UploadedAttachmentSchema = v.strictObject({
  id: AttachmentIdSchema,
  reference: AttachmentReferenceSchema,
  owner: AttachmentOwnerSchema,
  target: AttachmentTargetSchema,
  mediaType: v.pipe(v.string(), v.minLength(1), v.maxLength(128)),
  byteLength: v.pipe(byteLength, v.maxValue(MAX_ATTACHMENT_BYTES)),
  digest: AttachmentDigestSchema,
  version: ObjectVersionSchema,
  expiresAt: time,
  claim: AttachmentClaimStateSchema,
});

export const AttachmentUploadStatusSchema = v.variant("kind", [
  v.strictObject({
    kind: v.literal("uploading"),
    attachmentId: AttachmentIdSchema,
    target: AttachmentTargetSchema,
    mediaType: v.pipe(v.string(), v.minLength(1), v.maxLength(128)),
    byteLength: v.pipe(byteLength, v.maxValue(MAX_ATTACHMENT_BYTES)),
    offsetBytes: byteLength,
    expiresAt: time,
  }),
  v.strictObject({
    kind: v.picklist(["released", "expired"]),
    attachmentId: AttachmentIdSchema,
    offsetBytes: byteLength,
    at: time,
  }),
  v.strictObject({ kind: v.literal("complete"), attachment: UploadedAttachmentSchema }),
]);

export const WorkspaceAssetSourceSchema = v.strictObject({
  kind: v.literal("workspaceAsset"),
  binding: DirectoryBindingSchema,
  generation: WorktreeGenerationSchema,
  path: WorkspaceRelativePathSchema,
});

export const AttachmentDownloadSourceSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("attachment"), attachment: AttachmentReferenceSchema }),
  WorkspaceAssetSourceSchema,
]);

export type AttachmentTarget = v.InferOutput<typeof AttachmentTargetSchema>;
export type AttachmentOwner = v.InferOutput<typeof AttachmentOwnerSchema>;
export type AttachmentClaimAddress = v.InferOutput<typeof AttachmentClaimAddressSchema>;
export type AttachmentClaimState = v.InferOutput<typeof AttachmentClaimStateSchema>;
export type AttachmentRefusal = v.InferOutput<typeof AttachmentRefusalSchema>;
export type UploadedAttachment = v.InferOutput<typeof UploadedAttachmentSchema>;
export type AttachmentUploadStatus = v.InferOutput<typeof AttachmentUploadStatusSchema>;
export type WorkspaceAssetSource = v.InferOutput<typeof WorkspaceAssetSourceSchema>;
export type AttachmentDownloadSource = v.InferOutput<typeof AttachmentDownloadSourceSchema>;

export const attachmentSchemas = {
  AttachmentTarget: AttachmentTargetSchema,
  AttachmentOwner: AttachmentOwnerSchema,
  AttachmentClaimAddress: AttachmentClaimAddressSchema,
  AttachmentClaimState: AttachmentClaimStateSchema,
  AttachmentRefusal: AttachmentRefusalSchema,
  UploadedAttachment: UploadedAttachmentSchema,
  AttachmentUploadStatus: AttachmentUploadStatusSchema,
  WorkspaceAssetSource: WorkspaceAssetSourceSchema,
  AttachmentDownloadSource: AttachmentDownloadSourceSchema,
} as const;

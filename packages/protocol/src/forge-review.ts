import * as v from "valibot";
import {
  ForgeFileKeySchema,
  ForgeFileValueSchema,
  ForgeMarkViewSchema,
  ForgePullSchema,
  ForgeRepositorySchema,
  ForgeUnavailableSchema,
} from "./forge";
import { ForgePullCommentSchema } from "./forge-pulls";
import { GitObjectIdSchema, WorkspaceRelativePathSchema } from "./git-types";
import { ThreadIdSchema } from "./ids";

const text = v.pipe(v.string(), v.minLength(1));
const positive = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
const count = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const accountChanged = v.strictObject({ kind: v.literal("accountChanged"), accountId: text });
const repositoryChanged = v.strictObject({
  kind: v.literal("repositoryChanged"),
  repository: ForgeRepositorySchema,
});

export const FORGE_REVIEW_MARKER_PREFIX = "<!-- kraka-review:";
const markerLine = /^<!-- kraka-review:([A-Za-z0-9._%-]+) -->$/;
export function encodeForgeReviewCommand(commandId: string) {
  const wellFormed = commandId.replace(
    /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
    "\uFFFD",
  );
  return encodeURIComponent(wellFormed).replace(
    /[!~*'()]/g,
    (kept) => "%" + kept.charCodeAt(0).toString(16).toUpperCase(),
  );
}
export function markForgeReviewBody(body: string, encodedCommand: string) {
  const marker = `${FORGE_REVIEW_MARKER_PREFIX}${encodedCommand} -->`;
  return body === "" ? marker : body + "\n" + marker;
}
export function readForgeReviewBody(platformText: string): {
  body: string;
  marker: string | null;
} {
  const at = platformText.lastIndexOf("\n");
  const marker = markerLine.exec(platformText.slice(at + 1))?.[1];
  return marker === undefined
    ? { body: platformText, marker: null }
    : { body: at < 0 ? "" : platformText.slice(0, at), marker };
}

export const ForgeFileReadingRequestSchema = v.strictObject({
  threadId: ThreadIdSchema,
  file: ForgeFileKeySchema,
  compareHeadOid: v.optional(GitObjectIdSchema),
});
export type ForgeFileReadingRequest = v.InferOutput<typeof ForgeFileReadingRequestSchema>;
export const ForgeFileReadingSchema = v.variant("kind", [
  v.strictObject({
    kind: v.literal("read"),
    ...ForgeMarkViewSchema.entries,
    comparedHeadOid: GitObjectIdSchema,
    legacy: v.picklist(["none", "noBaseline", "invalid"]),
  }),
  accountChanged,
  repositoryChanged,
  ForgeUnavailableSchema,
]);
export type ForgeFileReading = v.InferOutput<typeof ForgeFileReadingSchema>;

export const FORGE_REVIEW_BODY_LIMIT = 60_000;
export const FORGE_REVIEW_INLINE_LIMIT = 50;
const body = v.pipe(v.string(), v.maxLength(FORGE_REVIEW_BODY_LIMIT));
const filled = v.pipe(body, v.regex(/\S/));
export const ForgeReviewSideSchema = v.picklist(["left", "right"]);
export const ForgeReviewAnchorSchema = v.strictObject({
  file: ForgeFileKeySchema,
  value: ForgeFileValueSchema,
  side: ForgeReviewSideSchema,
  line: positive,
});
export type ForgeReviewAnchor = v.InferOutput<typeof ForgeReviewAnchorSchema>;
export const ForgeReviewDecisionSchema = v.picklist(["approve", "comment", "requestChanges"]);
export type ForgeReviewDecision = v.InferOutput<typeof ForgeReviewDecisionSchema>;
export const ForgeReviewActionSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("comment"), body: filled }),
  v.strictObject({ kind: v.literal("editComment"), commentId: text, body: filled }),
  v.strictObject({ kind: v.literal("reply"), discussionId: text, body: filled }),
  v.strictObject({ kind: v.literal("resolve"), discussionId: text }),
  v.strictObject({ kind: v.literal("reopen"), discussionId: text }),
  v.strictObject({
    kind: v.literal("review"),
    decision: ForgeReviewDecisionSchema,
    body,
    comments: v.pipe(
      v.array(v.strictObject({ anchor: ForgeReviewAnchorSchema, body: filled })),
      v.maxLength(FORGE_REVIEW_INLINE_LIMIT),
    ),
  }),
]);
export type ForgeReviewAction = v.InferOutput<typeof ForgeReviewActionSchema>;
export const ForgeReviewWriteRequestSchema = v.strictObject({
  threadId: ThreadIdSchema,
  pull: ForgePullSchema,
  headOid: GitObjectIdSchema,
  action: ForgeReviewActionSchema,
});
export type ForgeReviewWriteRequest = v.InferOutput<typeof ForgeReviewWriteRequestSchema>;

export const ForgeReviewInlineSchema = v.strictObject({
  id: text,
  path: WorkspaceRelativePathSchema,
  side: ForgeReviewSideSchema,
  line: positive,
  body: v.string(),
});
export const ForgeReviewPublicationSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("comment"), comment: ForgePullCommentSchema }),
  v.strictObject({
    kind: v.literal("reply"),
    discussionId: text,
    comment: ForgePullCommentSchema,
  }),
  v.strictObject({ kind: v.literal("discussion"), discussionId: text, resolved: v.boolean() }),
  v.strictObject({
    kind: v.literal("review"),
    reviewId: text,
    commitOid: GitObjectIdSchema,
    decision: ForgeReviewDecisionSchema,
    body: v.string(),
    comments: v.array(ForgeReviewInlineSchema),
  }),
]);
export type ForgeReviewPublication = v.InferOutput<typeof ForgeReviewPublicationSchema>;
export const ForgeReviewRefusalSchema = v.picklist([
  "reservedText",
  "emptyReview",
  "closed",
  "merged",
  "locked",
  "ownPullRequest",
  "targetMissing",
  "notAuthor",
  "anchorMismatch",
  "anchorUnverified",
  "loginExpired",
  "forbidden",
  "rateLimited",
  "notVisible",
  "platformRejected",
]);
export type ForgeReviewRefusal = v.InferOutput<typeof ForgeReviewRefusalSchema>;
export const ForgeReviewWriteSchema = v.variant("kind", [
  v.strictObject({
    kind: v.literal("published"),
    accountId: text,
    pull: ForgePullSchema,
    proof: v.picklist(["response", "reconciled"]),
    publication: ForgeReviewPublicationSchema,
  }),
  v.strictObject({
    kind: v.literal("refused"),
    reason: ForgeReviewRefusalSchema,
    sent: v.boolean(),
  }),
  v.strictObject({
    kind: v.literal("staleRevision"),
    headOid: GitObjectIdSchema,
    baseOid: GitObjectIdSchema,
  }),
  v.strictObject({ kind: v.literal("staleLine"), anchors: v.array(count) }),
  v.strictObject({
    kind: v.literal("deliveryUnknown"),
    platformIds: v.array(text),
  }),
  accountChanged,
  repositoryChanged,
  ForgeUnavailableSchema,
]);
export type ForgeReviewWrite = v.InferOutput<typeof ForgeReviewWriteSchema>;

export const forgeReviewSchemas = {
  ForgeFileReadingRequest: ForgeFileReadingRequestSchema,
  ForgeFileReading: ForgeFileReadingSchema,
  ForgeReviewAnchor: ForgeReviewAnchorSchema,
  ForgeReviewAction: ForgeReviewActionSchema,
  ForgeReviewWriteRequest: ForgeReviewWriteRequestSchema,
  ForgeReviewPublication: ForgeReviewPublicationSchema,
  ForgeReviewWrite: ForgeReviewWriteSchema,
};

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

/**
 * The last line the environment adds to text it publishes for a review command. It is how a
 * publication whose answer was lost is found again. Text a user writes may not contain the prefix.
 */
export const FORGE_REVIEW_MARKER_PREFIX = "<!-- kraka-review:";
const markerLine = /^<!-- kraka-review:([A-Za-z0-9._%-]+) -->$/;
/** ASCII letters, digits and `._-` stay. Every other UTF-8 byte, the percent sign included, becomes `%HH`. */
export function encodeForgeReviewCommand(commandId: string) {
  // A lone surrogate has no UTF-8 form. It is encoded as the replacement character.
  const wellFormed = commandId.replace(
    /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
    "\uFFFD",
  );
  return encodeURIComponent(wellFormed).replace(
    /[!~*'()]/g,
    (kept) => "%" + kept.charCodeAt(0).toString(16).toUpperCase(),
  );
}
/** Keeps every byte the user wrote, then one LF, then the marker. An empty body is the marker alone. */
export function markForgeReviewBody(body: string, encodedCommand: string) {
  const marker = `${FORGE_REVIEW_MARKER_PREFIX}${encodedCommand} -->`;
  return body === "" ? marker : body + "\n" + marker;
}
/** Splits platform text into the user's body and the encoded command of a well-formed last-line marker. */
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
  /** The key whose saved mark is read. */
  file: ForgeFileKeySchema,
  /** Compare that mark with the same path at this head instead of the key's own. Nothing is saved. */
  compareHeadOid: v.optional(GitObjectIdSchema),
});
export type ForgeFileReadingRequest = v.InferOutput<typeof ForgeFileReadingRequestSchema>;
export const ForgeFileReadingSchema = v.variant("kind", [
  v.strictObject({
    kind: v.literal("read"),
    ...ForgeMarkViewSchema.entries,
    /** The head whose file supplied `now` in the result. */
    comparedHeadOid: GitObjectIdSchema,
    /** A stored mark without a head supplies no baseline. An unreadable stored row is reported, never used. */
    legacy: v.picklist(["none", "noBaseline", "invalid"]),
  }),
  /** The key was issued to another platform account. */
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
/** Where an inline comment goes, exactly as the reviewer saw the file. */
export const ForgeReviewAnchorSchema = v.strictObject({
  /** The key the files page returned. Its head is the reviewed head. */
  file: ForgeFileKeySchema,
  /** The file value shown for that key. */
  value: ForgeFileValueSchema,
  side: ForgeReviewSideSchema,
  /** The line number on that side of the diff. */
  line: positive,
});
export type ForgeReviewAnchor = v.InferOutput<typeof ForgeReviewAnchorSchema>;
export const ForgeReviewDecisionSchema = v.picklist(["approve", "comment", "requestChanges"]);
export type ForgeReviewDecision = v.InferOutput<typeof ForgeReviewDecisionSchema>;
export const ForgeReviewActionSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("comment"), body: filled }),
  /** Only a top-level comment the current account wrote can be edited. */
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
  /** The head the reviewer was looking at. */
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
/** What the platform holds for the command, read back after the write. Bodies are the user's text. */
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
  /** The text contains a marker prefix the environment reserves. */
  "reservedText",
  /** A comment or change-request review with neither a body nor an inline comment. */
  "emptyReview",
  "closed",
  "merged",
  "locked",
  "ownPullRequest",
  /** The comment or discussion is not on this pull request, or the platform does not show it. */
  "targetMissing",
  "notAuthor",
  /** An anchor names another account, pull request or head, or a file value the head does not hold. */
  "anchorMismatch",
  /** The platform could not show the file or its patch, so the line could not be checked. */
  "anchorUnverified",
  "loginExpired",
  "forbidden",
  "rateLimited",
  "notVisible",
  /** The platform answered this write with a validation or precondition refusal. */
  "platformRejected",
]);
export type ForgeReviewRefusal = v.InferOutput<typeof ForgeReviewRefusalSchema>;
export const ForgeReviewWriteSchema = v.variant("kind", [
  /** Verified against the platform. Only this outcome lets the device drop its draft. */
  v.strictObject({
    kind: v.literal("published"),
    accountId: text,
    pull: ForgePullSchema,
    /** `response` was the write's own answer. `reconciled` was found again by its unique evidence. */
    proof: v.picklist(["response", "reconciled"]),
    publication: ForgeReviewPublicationSchema,
  }),
  /** Nothing was published. `sent` tells whether the platform refused the write or it was never sent. */
  v.strictObject({
    kind: v.literal("refused"),
    reason: ForgeReviewRefusalSchema,
    sent: v.boolean(),
  }),
  /** The pull request no longer has the reviewed head. Nothing was sent. */
  v.strictObject({
    kind: v.literal("staleRevision"),
    headOid: GitObjectIdSchema,
    baseOid: GitObjectIdSchema,
  }),
  /** These inline comments, by position in the request, name a line the reviewed patch does not have. Nothing was sent. */
  v.strictObject({ kind: v.literal("staleLine"), anchors: v.array(count) }),
  /**
   * The write was sent once and its result is not proven. It is never sent again. Asking again
   * under the same command ID looks for the result. The device keeps its draft.
   */
  v.strictObject({
    kind: v.literal("deliveryUnknown"),
    /** Platform IDs learned before the result could be verified. */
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

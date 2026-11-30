import * as v from "valibot";
import { PermissionItemSchema } from "./access";
import {
  ForgeAccountSchema,
  ForgeFileKeySchema,
  ForgeFileValueSchema,
  ForgePullSchema,
  ForgeReadMarkSchema,
  ForgeRepositorySchema,
  ForgeUnavailableSchema,
} from "./forge";
import { GitObjectIdSchema, WorkspaceRelativePathSchema } from "./git-types";
import { ObjectVersionSchema, ProjectIdSchema } from "./ids";
import { WorkspaceTargetSchema } from "./workspace";

const text = v.pipe(v.string(), v.minLength(1));
const count = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const positive = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
const instant = count;
const link = v.pipe(v.string(), v.url());
/** Opaque to the device. The environment binds it to one account, pull request, part and revision. */
export const ForgePullCursorSchema = v.pipe(v.string(), v.minLength(1), v.maxLength(4096));
export const FORGE_PULL_FILE_LIMIT_BYTES = 1_048_576;

const project = { projectId: ProjectIdSchema };
const refresh = { refresh: v.optional(v.boolean()) };
const revision = { pull: ForgePullSchema, headOid: GitObjectIdSchema };
/** Who read it, from which repository and when. A cached view keeps its original read time. */
const origin = { accountId: text, readAt: instant };
const invalidCursor = v.strictObject({ kind: v.literal("invalidCursor") });
const repositoryChanged = v.strictObject({
  kind: v.literal("repositoryChanged"),
  repository: ForgeRepositorySchema,
});
/** The pull request no longer has the revision the device asked for. Nothing from the read is returned. */
const staleRevision = v.strictObject({
  kind: v.literal("staleRevision"),
  headOid: GitObjectIdSchema,
  baseOid: GitObjectIdSchema,
});

export const ForgePullFilterSchema = v.picklist(["authored", "reviewRequested"]);
export type ForgePullFilter = v.InferOutput<typeof ForgePullFilterSchema>;
export const ForgePullSummarySchema = v.strictObject({
  pull: ForgePullSchema,
  url: link,
  title: v.string(),
  state: v.picklist(["open", "closed", "merged"]),
  draft: v.boolean(),
  author: v.nullable(ForgeAccountSchema),
  /** The source repository is null once its fork has been deleted. */
  source: v.strictObject({ repository: v.nullable(ForgeRepositorySchema), name: text }),
  target: v.strictObject({ repository: ForgeRepositorySchema, name: text }),
  headOid: GitObjectIdSchema,
  baseOid: GitObjectIdSchema,
  updatedAt: instant,
});
export type ForgePullSummary = v.InferOutput<typeof ForgePullSummarySchema>;
export const ForgePullListRequestSchema = v.strictObject({
  ...project,
  filter: ForgePullFilterSchema,
  cursor: v.nullable(ForgePullCursorSchema),
  ...refresh,
});
export type ForgePullListRequest = v.InferOutput<typeof ForgePullListRequestSchema>;
export const ForgePullListSchema = v.variant("kind", [
  v.strictObject({
    kind: v.literal("listed"),
    ...origin,
    repository: ForgeRepositorySchema,
    filter: ForgePullFilterSchema,
    pulls: v.array(ForgePullSummarySchema),
    /** One platform page was filtered. A short or empty page may still continue. */
    nextCursor: v.nullable(ForgePullCursorSchema),
  }),
  invalidCursor,
  ForgeUnavailableSchema,
]);
export type ForgePullList = v.InferOutput<typeof ForgePullListSchema>;

export const ForgePullLocatorSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("number"), number: positive }),
  v.strictObject({ kind: v.literal("url"), url: v.pipe(text, v.maxLength(2048)) }),
]);
export type ForgePullLocator = v.InferOutput<typeof ForgePullLocatorSchema>;
export const ForgePullLookupRequestSchema = v.strictObject({
  ...project,
  locator: ForgePullLocatorSchema,
  ...refresh,
});
export type ForgePullLookupRequest = v.InferOutput<typeof ForgePullLookupRequestSchema>;
/** What the environment requires for an action is separate from what the platform currently permits. */
export const ForgePullActionSchema = v.strictObject({
  action: v.picklist(["checkout", "comment", "review", "edit"]),
  requires: v.array(PermissionItemSchema),
  platform: v.variant("kind", [
    v.strictObject({ kind: v.literal("available") }),
    v.strictObject({
      kind: v.literal("unavailable"),
      reason: v.picklist(["closed", "merged", "locked", "ownPullRequest", "accountPermission"]),
    }),
    v.strictObject({ kind: v.literal("unknown") }),
  ]),
});
export type ForgePullAction = v.InferOutput<typeof ForgePullActionSchema>;
export const ForgePullDetailSchema = v.strictObject({
  ...ForgePullSummarySchema.entries,
  body: v.string(),
  locked: v.boolean(),
  /** Null means the platform did not report that count. */
  counts: v.strictObject({
    commits: v.nullable(count),
    comments: v.nullable(count),
    reviewComments: v.nullable(count),
    changedFiles: v.nullable(count),
    additions: v.nullable(count),
    deletions: v.nullable(count),
  }),
  actions: v.array(ForgePullActionSchema),
});
export type ForgePullDetail = v.InferOutput<typeof ForgePullDetailSchema>;
export const ForgePullLookupSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("found"), ...origin, detail: ForgePullDetailSchema }),
  /** The text is not a pull request address. Nothing was requested from the platform for it. */
  v.strictObject({ kind: v.literal("invalidLocator") }),
  /** The address names another host or another repository than the project's. */
  v.strictObject({
    kind: v.literal("foreignLocator"),
    reason: v.picklist(["host", "repository"]),
  }),
  ForgeUnavailableSchema,
]);
export type ForgePullLookup = v.InferOutput<typeof ForgePullLookupSchema>;

export const ForgePullRevisionRequestSchema = v.strictObject({
  ...project,
  ...revision,
  ...refresh,
});
export type ForgePullRevisionRequest = v.InferOutput<typeof ForgePullRevisionRequestSchema>;
const check = { id: text, name: text, url: v.nullable(link) };
export const ForgeCheckSchema = v.variant("kind", [
  v.strictObject({
    kind: v.literal("run"),
    ...check,
    status: v.picklist(["queued", "inProgress", "completed", "waiting", "pending", "other"]),
    conclusion: v.nullable(
      v.picklist([
        "success",
        "failure",
        "neutral",
        "cancelled",
        "skipped",
        "timedOut",
        "actionRequired",
        "stale",
        "other",
      ]),
    ),
    suiteId: v.nullable(text),
    startedAt: v.nullable(instant),
    completedAt: v.nullable(instant),
  }),
  v.strictObject({
    kind: v.literal("status"),
    ...check,
    state: v.picklist(["success", "pending", "failure", "error"]),
  }),
  /** A workflow run that waits for a maintainer's approval. It has produced no result. */
  v.strictObject({ kind: v.literal("awaitingApproval"), ...check }),
  /** The platform expects checks here and listed none. It is never a passing check. */
  v.strictObject({ kind: v.literal("placeholder"), ...check }),
]);
export type ForgeCheck = v.InferOutput<typeof ForgeCheckSchema>;
const coverage = v.picklist(["complete", "truncated", "unavailable"]);
export const ForgePullChecksSchema = v.variant("kind", [
  v.strictObject({
    kind: v.literal("checks"),
    ...origin,
    ...revision,
    checks: v.array(ForgeCheckSchema),
    /** Counts cover reported results only. Approvals and placeholders are counted on their own. */
    counts: v.strictObject({
      passed: count,
      failed: count,
      pending: count,
      other: count,
      awaitingApproval: count,
      placeholders: count,
    }),
    /** Each platform source says on its own whether it was read to the end. */
    sources: v.strictObject({
      runs: coverage,
      statuses: coverage,
      approvals: coverage,
      placeholders: coverage,
    }),
  }),
  staleRevision,
  repositoryChanged,
  ForgeUnavailableSchema,
]);
export type ForgePullChecks = v.InferOutput<typeof ForgePullChecksSchema>;

export const ForgePullPartSchema = v.picklist([
  "commits",
  "comments",
  "reviewThreads",
  "reviewThread",
  "files",
]);
export type ForgePullPart = v.InferOutput<typeof ForgePullPartSchema>;
export const ForgePullPageRequestSchema = v.strictObject({
  ...project,
  ...revision,
  part: ForgePullPartSchema,
  /** Null starts the part. One review thread is only reached through the cursor its listing returned. */
  cursor: v.nullable(ForgePullCursorSchema),
  ...refresh,
});
export type ForgePullPageRequest = v.InferOutput<typeof ForgePullPageRequestSchema>;
const page = { ...origin, ...revision, baseOid: GitObjectIdSchema };
const comment = {
  id: text,
  author: v.nullable(ForgeAccountSchema),
  body: v.string(),
  createdAt: instant,
  updatedAt: v.nullable(instant),
};
export const ForgePullCommentSchema = v.strictObject(comment);
export type ForgePullComment = v.InferOutput<typeof ForgePullCommentSchema>;
export const ForgeReviewThreadSchema = v.strictObject({
  /** The platform's thread ID. Replies and resolution address the thread by it. */
  id: text,
  path: v.nullable(WorkspaceRelativePathSchema),
  line: v.nullable(positive),
  side: v.nullable(v.picklist(["left", "right"])),
  resolved: v.boolean(),
  outdated: v.boolean(),
  /** Oldest first. The newest replies are listed before older ones are fetched. */
  comments: v.array(v.strictObject({ ...comment, replyTo: v.nullable(text) })),
  /** Older replies exist. They may be unreachable when no cursor came with them. */
  commentsTruncated: v.boolean(),
  olderCursor: v.nullable(ForgePullCursorSchema),
});
export type ForgeReviewThread = v.InferOutput<typeof ForgeReviewThreadSchema>;
export const ForgePullFileCategorySchema = v.picklist([
  "code",
  "test",
  "docs",
  "mock",
  "generated",
]);
export type ForgePullFileCategory = v.InferOutput<typeof ForgePullFileCategorySchema>;
export const ForgePullFileChangeSchema = v.strictObject({
  /** The path shown for this revision. A renamed file is keyed by its new path. */
  key: ForgeFileKeySchema,
  previousPath: v.nullable(WorkspaceRelativePathSchema),
  status: v.picklist(["added", "removed", "modified", "renamed", "copied", "changed", "unchanged"]),
  /** Which revision holds content for this path: only the base, only the head, or both. */
  side: v.picklist(["left", "right", "both"]),
  /** Null keeps a count the platform did not report apart from zero. */
  additions: v.nullable(count),
  deletions: v.nullable(count),
  category: ForgePullFileCategorySchema,
  patch: v.variant("kind", [
    v.strictObject({ kind: v.literal("text"), text: v.string() }),
    /** The platform sent a patch that this page had no room left for. */
    v.strictObject({ kind: v.literal("omitted") }),
    /** The platform sent no patch. It is not evidence of an empty change. */
    v.strictObject({ kind: v.literal("unavailable") }),
  ]),
});
export type ForgePullFileChange = v.InferOutput<typeof ForgePullFileChangeSchema>;
export const ForgePullPageSchema = v.variant("kind", [
  v.strictObject({
    kind: v.literal("commits"),
    ...page,
    commits: v.array(
      v.strictObject({
        oid: GitObjectIdSchema,
        message: v.string(),
        author: v.nullable(ForgeAccountSchema),
        authorName: v.nullable(v.string()),
        authoredAt: v.nullable(instant),
      }),
    ),
    nextCursor: v.nullable(ForgePullCursorSchema),
  }),
  v.strictObject({
    kind: v.literal("comments"),
    ...page,
    /** Oldest first. Later pages hold newer comments. */
    comments: v.array(ForgePullCommentSchema),
    commentsTruncated: v.boolean(),
    nextCursor: v.nullable(ForgePullCursorSchema),
  }),
  v.strictObject({
    kind: v.literal("reviewThreads"),
    ...page,
    threads: v.array(ForgeReviewThreadSchema),
    /** True while any listed thread or the thread listing itself is incomplete. */
    commentsTruncated: v.boolean(),
    nextCursor: v.nullable(ForgePullCursorSchema),
  }),
  v.strictObject({ kind: v.literal("reviewThread"), ...page, thread: ForgeReviewThreadSchema }),
  v.strictObject({
    kind: v.literal("files"),
    ...page,
    files: v.array(ForgePullFileChangeSchema),
    /** This page left out patch content. It says nothing about whether another page follows. */
    truncated: v.boolean(),
    nextCursor: v.nullable(ForgePullCursorSchema),
  }),
  staleRevision,
  invalidCursor,
  repositoryChanged,
  ForgeUnavailableSchema,
]);
export type ForgePullPage = v.InferOutput<typeof ForgePullPageSchema>;

export const ForgePullFileRequestSchema = v.strictObject({
  ...project,
  /** The key the files page returned for the displayed revision. */
  file: ForgeFileKeySchema,
  /** The base revision and the path the file had there. Null reads the head side alone. */
  left: v.nullable(
    v.strictObject({ baseOid: GitObjectIdSchema, path: WorkspaceRelativePathSchema }),
  ),
  ...refresh,
});
export type ForgePullFileRequest = v.InferOutput<typeof ForgePullFileRequestSchema>;
const fileValue = v.union([ForgeFileValueSchema, v.strictObject({ kind: v.literal("noAnswer") })]);
export const ForgePullFileSideSchema = v.strictObject({
  commit: GitObjectIdSchema,
  path: WorkspaceRelativePathSchema,
  /** The platform's answer for this exact commit and path. No answer is not a deletion. */
  value: fileValue,
  content: v.variant("kind", [
    v.strictObject({ kind: v.literal("bytes"), base64: v.string(), size: count }),
    v.strictObject({
      kind: v.literal("unavailable"),
      reason: v.picklist(["deleted", "noAnswer", "tooLarge", "notFile"]),
    }),
  ]),
});
export type ForgePullFileSide = v.InferOutput<typeof ForgePullFileSideSchema>;
export const ForgePullFileSchema = v.variant("kind", [
  v.strictObject({
    kind: v.literal("read"),
    ...origin,
    key: ForgeFileKeySchema,
    right: ForgePullFileSideSchema,
    left: v.nullable(ForgePullFileSideSchema),
    /** The asker's saved mark for exactly this key. A mark saved on another head is not shown here. */
    mark: ForgeReadMarkSchema,
    markVersion: ObjectVersionSchema,
    /** A stored mark without a head supplies no baseline. An unreadable stored row is reported, never used. */
    legacy: v.picklist(["none", "noBaseline", "invalid"]),
  }),
  /** The key was issued to another platform account. */
  v.strictObject({ kind: v.literal("accountChanged"), accountId: text }),
  repositoryChanged,
  ForgeUnavailableSchema,
]);
export type ForgePullFile = v.InferOutput<typeof ForgePullFileSchema>;

export const ForgePullCheckoutRequestSchema = v.strictObject({
  ...project,
  /** The thread whose checkout moves to the pull request. */
  target: WorkspaceTargetSchema.options[1],
  ...revision,
});
export type ForgePullCheckoutRequest = v.InferOutput<typeof ForgePullCheckoutRequestSchema>;
export const ForgePullCheckoutSchema = v.variant("kind", [
  v.strictObject({
    kind: v.literal("checkedOut"),
    ...revision,
    /** The thread's physical directory and the commit Git reports there after the switch. */
    path: text,
    head: GitObjectIdSchema,
  }),
  v.strictObject({
    kind: v.literal("refused"),
    reason: v.picklist([
      "wrongProject",
      "localChanges",
      "sourceUnreadable",
      "sourceChanged",
      "checkoutFailed",
    ]),
  }),
  staleRevision,
  repositoryChanged,
  ForgeUnavailableSchema,
]);
export type ForgePullCheckout = v.InferOutput<typeof ForgePullCheckoutSchema>;

export const ForgePullResultSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("forgePulls"), list: ForgePullListSchema }),
  v.strictObject({ kind: v.literal("forgePull"), pull: ForgePullLookupSchema }),
  v.strictObject({ kind: v.literal("forgePullChecks"), checks: ForgePullChecksSchema }),
  v.strictObject({ kind: v.literal("forgePullPage"), page: ForgePullPageSchema }),
  v.strictObject({ kind: v.literal("forgePullFile"), file: ForgePullFileSchema }),
  v.strictObject({ kind: v.literal("forgePullCheckout"), checkout: ForgePullCheckoutSchema }),
]);
export const forgePullSchemas = {
  ForgePullSummary: ForgePullSummarySchema,
  ForgePullListRequest: ForgePullListRequestSchema,
  ForgePullList: ForgePullListSchema,
  ForgePullLocator: ForgePullLocatorSchema,
  ForgePullLookupRequest: ForgePullLookupRequestSchema,
  ForgePullAction: ForgePullActionSchema,
  ForgePullDetail: ForgePullDetailSchema,
  ForgePullLookup: ForgePullLookupSchema,
  ForgePullRevisionRequest: ForgePullRevisionRequestSchema,
  ForgeCheck: ForgeCheckSchema,
  ForgePullChecks: ForgePullChecksSchema,
  ForgePullPageRequest: ForgePullPageRequestSchema,
  ForgePullComment: ForgePullCommentSchema,
  ForgeReviewThread: ForgeReviewThreadSchema,
  ForgePullFileChange: ForgePullFileChangeSchema,
  ForgePullPage: ForgePullPageSchema,
  ForgePullFileRequest: ForgePullFileRequestSchema,
  ForgePullFileSide: ForgePullFileSideSchema,
  ForgePullFile: ForgePullFileSchema,
  ForgePullCheckoutRequest: ForgePullCheckoutRequestSchema,
  ForgePullCheckout: ForgePullCheckoutSchema,
};

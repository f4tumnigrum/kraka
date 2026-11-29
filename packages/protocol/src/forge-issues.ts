import * as v from "valibot";
import { ForgePullSchema, ForgeRepositorySchema, ForgeUnavailableReasonSchema } from "./forge";
import { CommandIdSchema, ProjectIdSchema, ThreadIdSchema } from "./ids";
import { ThreadSchema } from "./objects";

const name = v.pipe(v.string(), v.minLength(1));
const count = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const positive = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
const instant = count;
const link = v.pipe(v.string(), v.url());
/** Opaque to the device. The environment binds it to one query, project and repository. */
export const ForgeIssueCursorSchema = v.pipe(v.string(), v.minLength(1), v.maxLength(2048));

/** The host, the permanent repository ID and the number identify an issue. Its title and the repository's name do not. */
export const ForgeIssueKeySchema = v.strictObject({
  repository: ForgeRepositorySchema,
  number: positive,
});
export type ForgeIssueKey = v.InferOutput<typeof ForgeIssueKeySchema>;

/** The label is the tracker's own wording. The category is the same on every tracker. */
export const ForgeIssueStateSchema = v.strictObject({
  category: v.picklist(["open", "closed"]),
  label: name,
});
export type ForgeIssueState = v.InferOutput<typeof ForgeIssueStateSchema>;

/** One issue as the platform showed it at `readAt`. The repository name is display text. */
export const ForgeIssueSchema = v.strictObject({
  key: ForgeIssueKeySchema,
  repositoryName: name,
  title: v.string(),
  state: ForgeIssueStateSchema,
  /** Null when the platform no longer names the author. */
  author: v.nullable(name),
  assignees: v.array(name),
  labels: v.array(name),
  comments: count,
  createdAt: instant,
  updatedAt: instant,
  url: link,
  readAt: instant,
});
export type ForgeIssue = v.InferOutput<typeof ForgeIssueSchema>;

/** The platform gave no usable answer. The reason is typed and nothing the platform said is quoted. */
const unavailable = v.strictObject({
  kind: v.literal("unavailable"),
  reason: ForgeUnavailableReasonSchema,
});
/** The number names a pull request. Pull request reads show it. */
const isPullRequest = v.strictObject({ kind: v.literal("pullRequest"), pull: ForgePullSchema });

export const ForgeIssueCommentSchema = v.strictObject({
  id: name,
  author: v.nullable(name),
  body: v.string(),
  createdAt: instant,
  updatedAt: instant,
  url: link,
});
/** A closing reference will close the issue when its pull request merges. A mention will not. */
export const ForgeIssuePullSchema = v.strictObject({
  pull: ForgePullSchema,
  repositoryName: name,
  relation: v.picklist(["closing", "mention"]),
  title: v.string(),
  state: v.picklist(["open", "closed", "merged"]),
  url: link,
});
export type ForgeIssuePull = v.InferOutput<typeof ForgeIssuePullSchema>;
/** The account's role on the issue's own repository. Null when the platform did not say. */
export const ForgeRepositoryRoleSchema = v.nullable(
  v.picklist(["read", "triage", "write", "maintain", "admin"]),
);
export type ForgeRepositoryRole = v.InferOutput<typeof ForgeRepositoryRoleSchema>;
export const ForgeIssueWriteRefusalSchema = v.picklist([
  "crossRepository",
  "missingPermission",
  "accountForbidden",
]);
export type ForgeIssueWriteRefusal = v.InferOutput<typeof ForgeIssueWriteRefusalSchema>;

/**
 * Current platform content, read through one project. `writable` is true only when the issue lives in
 * that project's own repository and both the caller and the GitHub account may edit it.
 */
export const ForgeIssueDetailSchema = v.strictObject({
  projectId: ProjectIdSchema,
  issue: ForgeIssueSchema,
  body: v.string(),
  discussion: v.strictObject({
    comments: v.array(ForgeIssueCommentSchema),
    complete: v.boolean(),
  }),
  pulls: v.strictObject({
    items: v.array(ForgeIssuePullSchema),
    /** Unknown means the platform did not answer. It is not an empty list. */
    coverage: v.picklist(["complete", "truncated", "unknown"]),
  }),
  viewer: v.strictObject({ accountId: name, role: ForgeRepositoryRoleSchema }),
  writable: v.boolean(),
  readOnly: v.nullable(ForgeIssueWriteRefusalSchema),
});
export type ForgeIssueDetail = v.InferOutput<typeof ForgeIssueDetailSchema>;

export const ForgeIssueReadRequestSchema = v.strictObject({
  projectId: ProjectIdSchema,
  issue: ForgeIssueKeySchema,
});
export const ForgeIssueReadSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("issue"), detail: ForgeIssueDetailSchema }),
  isPullRequest,
  unavailable,
]);
export type ForgeIssueRead = v.InferOutput<typeof ForgeIssueReadSchema>;

const login = v.pipe(v.string(), v.regex(/^[A-Za-z0-9](?:[A-Za-z0-9_-]{0,63})$/));
const sourceCursor = v.strictObject({ projectId: ProjectIdSchema, cursor: ForgeIssueCursorSchema });
/**
 * Null `projects` asks for every bound project the caller can view. A continuation repeats the project
 * list and filters of the first page and names the sources to continue in `cursors`.
 */
export const ForgeIssueSearchRequestSchema = v.strictObject({
  projects: v.nullable(v.pipe(v.array(ProjectIdSchema), v.minLength(1), v.maxLength(64))),
  state: v.picklist(["open", "closed", "all"]),
  assignee: v.nullable(login),
  /** Empty text means no text filter. */
  text: v.nullable(v.pipe(v.string(), v.maxLength(256))),
  cursors: v.pipe(v.array(sourceCursor), v.maxLength(64)),
});
export type ForgeIssueSearchRequest = v.InferOutput<typeof ForgeIssueSearchRequestSchema>;
export const ForgeIssueSourceErrorReasonSchema = v.picklist([
  ...ForgeUnavailableReasonSchema.options,
  "notFound",
  "repositoryChanged",
  "invalidCursor",
]);
export type ForgeIssueSourceErrorReason = v.InferOutput<typeof ForgeIssueSourceErrorReasonSchema>;
/** One project whose read failed. Its cursor repeats the failed page. Null means start the query again. */
export const ForgeIssueSourceErrorSchema = v.strictObject({
  projectId: ProjectIdSchema,
  reason: ForgeIssueSourceErrorReasonSchema,
  cursor: v.nullable(ForgeIssueCursorSchema),
});
export type ForgeIssueSourceError = v.InferOutput<typeof ForgeIssueSourceErrorSchema>;
/** A failed project appears in `errors`, never as an empty result. `nextCursors` lists sources with more. */
export const ForgeIssueSearchPageSchema = v.strictObject({
  projects: v.array(ProjectIdSchema),
  entries: v.array(v.strictObject({ projectId: ProjectIdSchema, issue: ForgeIssueSchema })),
  nextCursors: v.array(sourceCursor),
  errors: v.array(ForgeIssueSourceErrorSchema),
});
export type ForgeIssueSearchPage = v.InferOutput<typeof ForgeIssueSearchPageSchema>;

/** One row serves both directions. The title and source are the ones seen when the link was made. */
export const ThreadIssueLinkSchema = v.strictObject({
  threadId: ThreadIdSchema,
  issue: ForgeIssueKeySchema,
  projectId: ProjectIdSchema,
  repositoryName: name,
  title: v.string(),
  url: link,
  linkedAt: instant,
  commandId: CommandIdSchema,
});
export type ThreadIssueLink = v.InferOutput<typeof ThreadIssueLinkSchema>;
export const ThreadIssueTargetSchema = v.strictObject({
  threadId: ThreadIdSchema,
  issue: ForgeIssueKeySchema,
});
export type ThreadIssueTarget = v.InferOutput<typeof ThreadIssueTargetSchema>;
/** An unavailable outcome made no link and stored no receipt. The same command may be sent again. */
export const ThreadIssueLinkOutcomeSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("linked"), link: ThreadIssueLinkSchema }),
  isPullRequest,
  unavailable,
]);
export type ThreadIssueLinkOutcome = v.InferOutput<typeof ThreadIssueLinkOutcomeSchema>;

export const ThreadIssuesRequestSchema = v.strictObject({
  threadId: ThreadIdSchema,
  cursor: v.nullable(ForgeIssueCursorSchema),
});
/** The stored link with the issue as the platform shows it now. The two may differ. */
export const ThreadIssuePageSchema = v.strictObject({
  threadId: ThreadIdSchema,
  links: v.array(
    v.strictObject({
      link: ThreadIssueLinkSchema,
      current: v.variant("kind", [
        v.strictObject({ kind: v.literal("issue"), issue: ForgeIssueSchema }),
        isPullRequest,
        unavailable,
      ]),
    }),
  ),
  next: v.nullable(ForgeIssueCursorSchema),
});
export type ThreadIssuePage = v.InferOutput<typeof ThreadIssuePageSchema>;

export const IssueThreadsRequestSchema = v.strictObject({
  projectId: ProjectIdSchema,
  issue: ForgeIssueKeySchema,
  cursor: v.nullable(ForgeIssueCursorSchema),
});
/** Only threads the caller can view, most recently active first. Each thread keeps its own lifecycle. */
export const IssueThreadPageSchema = v.strictObject({
  issue: ForgeIssueKeySchema,
  links: v.array(
    v.strictObject({
      link: ThreadIssueLinkSchema,
      thread: ThreadSchema,
      lastActivityAt: instant,
    }),
  ),
  next: v.nullable(ForgeIssueCursorSchema),
});
export type IssueThreadPage = v.InferOutput<typeof IssueThreadPageSchema>;

export const ForgeIssueResultSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("forgeIssues"), page: ForgeIssueSearchPageSchema }),
  v.strictObject({ kind: v.literal("forgeIssue"), issue: ForgeIssueReadSchema }),
  v.strictObject({ kind: v.literal("forgeIssueLink"), outcome: ThreadIssueLinkOutcomeSchema }),
  v.strictObject({ kind: v.literal("forgeIssueUnlinked"), target: ThreadIssueTargetSchema }),
  v.strictObject({ kind: v.literal("forgeThreadIssues"), page: ThreadIssuePageSchema }),
  v.strictObject({ kind: v.literal("forgeIssueThreads"), page: IssueThreadPageSchema }),
]);
export const forgeIssueSchemas = {
  ForgeIssueKey: ForgeIssueKeySchema,
  ForgeIssueState: ForgeIssueStateSchema,
  ForgeIssue: ForgeIssueSchema,
  ForgeIssueComment: ForgeIssueCommentSchema,
  ForgeIssuePull: ForgeIssuePullSchema,
  ForgeIssueDetail: ForgeIssueDetailSchema,
  ForgeIssueReadRequest: ForgeIssueReadRequestSchema,
  ForgeIssueRead: ForgeIssueReadSchema,
  ForgeIssueSearchRequest: ForgeIssueSearchRequestSchema,
  ForgeIssueSourceError: ForgeIssueSourceErrorSchema,
  ForgeIssueSearchPage: ForgeIssueSearchPageSchema,
  ThreadIssueLink: ThreadIssueLinkSchema,
  ThreadIssueTarget: ThreadIssueTargetSchema,
  ThreadIssueLinkOutcome: ThreadIssueLinkOutcomeSchema,
  ThreadIssuesRequest: ThreadIssuesRequestSchema,
  ThreadIssuePage: ThreadIssuePageSchema,
  IssueThreadsRequest: IssueThreadsRequestSchema,
  IssueThreadPage: IssueThreadPageSchema,
};

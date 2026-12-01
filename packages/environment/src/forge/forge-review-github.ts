import * as v from "valibot";
import {
  GitObjectIdSchema,
  type ForgePullComment,
  type ForgeReviewDecision,
  type ForgeReviewRefusal,
  type GitObjectId,
} from "@kraka/protocol";
import type { GitHubAccountContext, GitHubResponse } from "./forge-account";
import { ForgeReadFailure, readFiles, readReviewThread } from "./forge-pull-github";

/**
 * What one write attempt proved. `refused` needs an answer from the configured origin that names
 * a refusal made before the change. Everything else that is not a usable success is `unknown`.
 */
export type Sent<T> =
  | { kind: "applied"; value: T }
  | { kind: "refused"; reason: ForgeReviewRefusal }
  | { kind: "unknown" };
const unknown = { kind: "unknown" } as const;
const refusals: Record<number, ForgeReviewRefusal> = {
  401: "loginExpired",
  403: "forbidden",
  404: "notVisible",
  409: "platformRejected",
  410: "platformRejected",
  412: "platformRejected",
  422: "platformRejected",
  429: "rateLimited",
};
function refusal(response: Extract<GitHubResponse, { kind: "failed" }>): Sent<never> {
  if (response.status === undefined) return unknown;
  const reason =
    response.reason === "rateLimited" ? "rateLimited" : (refusals[response.status] ?? null);
  return reason ? { kind: "refused", reason } : unknown;
}
function applied<S extends v.GenericSchema>(
  response: GitHubResponse,
  schema: S,
): Sent<v.InferOutput<S>> {
  if (response.kind === "failed") return refusal(response);
  const parsed = v.safeParse(schema, response.body);
  return parsed.success ? { kind: "applied", value: parsed.output } : unknown;
}
const graphqlRefusals: Record<string, ForgeReviewRefusal> = {
  NOT_FOUND: "targetMissing",
  FORBIDDEN: "forbidden",
  RATE_LIMITED: "rateLimited",
  UNPROCESSABLE: "platformRejected",
};
/** A mutation that reports errors and returns no data did not run. Errors beside data prove nothing. */
async function mutate<S extends v.GenericSchema>(
  context: GitHubAccountContext,
  query: string,
  variables: object,
  schema: S,
): Promise<Sent<v.InferOutput<S>>> {
  const response = await context.request({ path: "", graphql: true, body: { query, variables } });
  if (response.kind === "failed") return refusal(response);
  const answer = v.safeParse(
    v.object({
      data: v.nullish(v.unknown()),
      errors: v.optional(v.array(v.object({ type: v.optional(v.string()) }))),
    }),
    response.body,
  );
  if (!answer.success) return unknown;
  const [error] = answer.output.errors ?? [];
  if (error) {
    const data = answer.output.data;
    const empty =
      data == null ||
      (typeof data === "object" && Object.values(data).every((value) => value == null));
    return empty
      ? { kind: "refused", reason: graphqlRefusals[error.type ?? ""] ?? "platformRejected" }
      : unknown;
  }
  const parsed = v.safeParse(schema, answer.output.data);
  return parsed.success ? { kind: "applied", value: parsed.output } : unknown;
}

const id = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
const text = v.pipe(v.string(), v.minLength(1));
const time = v.pipe(
  v.string(),
  v.transform((value) => Date.parse(value)),
  v.safeInteger(),
  v.minValue(0),
);
const user = v.nullish(v.object({ id, login: text }));
const repositoryPath = ({ remote }: GitHubAccountContext) =>
  `/repos/${remote.owner}/${remote.repository}`;
async function get(context: GitHubAccountContext, path: string) {
  const response = await context.request({ path });
  if (response.kind === "failed") throw new ForgeReadFailure(response.reason);
  return response;
}
/** Null when the platform does not show the object. Any other failure is thrown. */
async function find<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof ForgeReadFailure && error.reason === "notVisible") return null;
    throw error;
  }
}
function decode<S extends v.GenericSchema>(schema: S, body: unknown): v.InferOutput<S> {
  const parsed = v.safeParse(schema, body);
  if (!parsed.success) throw new ForgeReadFailure("unexpectedResponse");
  return parsed.output;
}

const commentBody = v.object({
  id,
  user,
  body: v.nullish(v.string()),
  created_at: time,
  updated_at: v.nullish(time),
  issue_url: v.optional(v.string()),
});
/** A top-level comment with the text exactly as the platform stores it. */
export type PlatformComment = Omit<ForgePullComment, "body"> & { text: string };
function platformComment(row: v.InferOutput<typeof commentBody>): PlatformComment {
  return {
    id: String(row.id),
    author: row.user ? { id: String(row.user.id), login: row.user.login } : null,
    text: row.body ?? "",
    createdAt: row.created_at,
    updatedAt: row.updated_at ?? null,
  };
}
const numericId = /^[1-9][0-9]{0,18}$/;
/** Null unless the comment exists and belongs to this pull request. */
export async function readIssueComment(
  context: GitHubAccountContext,
  number: number,
  commentId: string,
): Promise<PlatformComment | null> {
  if (!numericId.test(commentId)) return null;
  return find(async () => {
    const found = await get(context, `${repositoryPath(context)}/issues/comments/${commentId}`);
    const row = decode(commentBody, found.body);
    if (String(row.id) !== commentId) throw new ForgeReadFailure("unexpectedResponse");
    return row.issue_url?.endsWith(`/issues/${number}`) ? platformComment(row) : null;
  });
}
const SCAN_PAGES = 5;
const SCAN_PAGE = 100;
/** Top-level comments changed since the given time. `complete` is false when pages were left unread. */
export async function listIssueComments(
  context: GitHubAccountContext,
  number: number,
  since: number,
) {
  const comments: PlatformComment[] = [];
  let path: string | null =
    `${repositoryPath(context)}/issues/${number}/comments?since=${encodeURIComponent(
      new Date(since).toISOString(),
    )}&per_page=${SCAN_PAGE}`;
  for (let page = 0; path !== null && page < SCAN_PAGES; page++) {
    const found = await get(context, path);
    for (const row of decode(v.array(commentBody), found.body)) comments.push(platformComment(row));
    path = found.next;
  }
  return { comments, complete: path === null };
}
export function createIssueComment(context: GitHubAccountContext, number: number, body: string) {
  return context
    .request({
      path: `${repositoryPath(context)}/issues/${number}/comments`,
      method: "POST",
      body: { body },
    })
    .then((response) => applied(response, v.object({ id })))
    .then((sent) => (sent.kind === "applied" ? { ...sent, value: String(sent.value.id) } : sent));
}
export function editIssueComment(context: GitHubAccountContext, commentId: string, body: string) {
  return context
    .request({
      path: `${repositoryPath(context)}/issues/comments/${commentId}`,
      method: "PATCH",
      body: { body },
    })
    .then((response) => applied(response, v.object({ id })))
    .then((sent) => (sent.kind === "applied" ? { ...sent, value: String(sent.value.id) } : sent));
}

export type PlatformReply =
  Awaited<ReturnType<typeof readReviewThread>> extends infer R
    ? R extends { thread: { comments: (infer C)[] } }
      ? C
      : never
    : never;
/** One page of a review discussion, newest replies first requested. Null when it is not this repository's. */
export async function readDiscussion(
  context: GitHubAccountContext,
  discussionId: string,
  before: string | null = null,
) {
  const read = await find(() => readReviewThread(context, discussionId, before));
  return read ? { number: read.revision.number, thread: read.thread } : null;
}
export function replyToDiscussion(
  context: GitHubAccountContext,
  discussionId: string,
  body: string,
) {
  return mutate(
    context,
    `mutation($thread: ID!, $body: String!) {
  addPullRequestReviewThreadReply(input: { pullRequestReviewThreadId: $thread, body: $body }) {
    comment { id }
  }
}`,
    { thread: discussionId, body },
    v.object({
      addPullRequestReviewThreadReply: v.object({ comment: v.object({ id: text }) }),
    }),
  ).then((sent) =>
    sent.kind === "applied"
      ? { ...sent, value: sent.value.addPullRequestReviewThreadReply.comment.id }
      : sent,
  );
}
export function setDiscussionResolved(
  context: GitHubAccountContext,
  discussionId: string,
  resolved: boolean,
) {
  const name = resolved ? "resolveReviewThread" : "unresolveReviewThread";
  return mutate(
    context,
    `mutation($thread: ID!) {
  ${name}(input: { threadId: $thread }) {
    thread { id isResolved }
  }
}`,
    { thread: discussionId },
    v.record(v.string(), v.object({ thread: v.object({ id: text, isResolved: v.boolean() }) })),
  ).then((sent) => (sent.kind === "applied" ? { ...sent, value: discussionId } : sent));
}

const events = {
  approve: "APPROVE",
  comment: "COMMENT",
  requestChanges: "REQUEST_CHANGES",
} as const satisfies Record<ForgeReviewDecision, string>;
const states: Record<string, ForgeReviewDecision> = {
  APPROVED: "approve",
  COMMENTED: "comment",
  CHANGES_REQUESTED: "requestChanges",
};
const reviewBody = v.object({
  id,
  user,
  body: v.nullish(v.string()),
  state: v.string(),
  commit_id: v.nullish(GitObjectIdSchema),
});
export type PlatformReview = {
  id: string;
  authorId: string | null;
  text: string;
  /** Null for a state that is not a submitted decision, such as a pending or dismissed review. */
  decision: ForgeReviewDecision | null;
  commitOid: GitObjectId | null;
};
function platformReview(row: v.InferOutput<typeof reviewBody>): PlatformReview {
  return {
    id: String(row.id),
    authorId: row.user ? String(row.user.id) : null,
    text: row.body ?? "",
    decision: states[row.state] ?? null,
    commitOid: row.commit_id ?? null,
  };
}
export type InlineDraft = { path: string; side: "left" | "right"; line: number; body: string };
/** One request creates and submits the review with its inline comments, pinned to the reviewed commit. */
export function createReview(
  context: GitHubAccountContext,
  number: number,
  review: {
    commitOid: GitObjectId;
    decision: ForgeReviewDecision;
    body: string;
    comments: readonly InlineDraft[];
  },
) {
  return context
    .request({
      path: `${repositoryPath(context)}/pulls/${number}/reviews`,
      method: "POST",
      body: {
        commit_id: review.commitOid,
        event: events[review.decision],
        body: review.body,
        comments: review.comments.map((comment) => ({
          path: comment.path,
          line: comment.line,
          side: comment.side === "left" ? "LEFT" : "RIGHT",
          body: comment.body,
        })),
      },
    })
    .then((response) => applied(response, v.object({ id })))
    .then((sent) => (sent.kind === "applied" ? { ...sent, value: String(sent.value.id) } : sent));
}
export async function readReview(
  context: GitHubAccountContext,
  number: number,
  reviewId: string,
): Promise<PlatformReview | null> {
  if (!numericId.test(reviewId)) return null;
  return find(async () => {
    const found = await get(
      context,
      `${repositoryPath(context)}/pulls/${number}/reviews/${reviewId}`,
    );
    const review = platformReview(decode(reviewBody, found.body));
    if (review.id !== reviewId) throw new ForgeReadFailure("unexpectedResponse");
    return review;
  });
}
export async function listReviews(context: GitHubAccountContext, number: number) {
  const reviews: PlatformReview[] = [];
  let path: string | null =
    `${repositoryPath(context)}/pulls/${number}/reviews?per_page=${SCAN_PAGE}`;
  for (let page = 0; path !== null && page < SCAN_PAGES; page++) {
    const found = await get(context, path);
    for (const row of decode(v.array(reviewBody), found.body)) reviews.push(platformReview(row));
    path = found.next;
  }
  return { reviews, complete: path === null };
}
const inlineBody = v.object({
  id,
  path: v.string(),
  body: v.nullish(v.string()),
  side: v.nullish(v.string()),
  line: v.nullish(id),
  original_line: v.nullish(id),
  commit_id: v.nullish(GitObjectIdSchema),
  original_commit_id: v.nullish(GitObjectIdSchema),
});
export type PlatformInline = InlineDraft & { id: string; commitOid: GitObjectId | null };
/** Null when the review has more inline comments than one page, which no review sent here can have. */
export async function readReviewComments(
  context: GitHubAccountContext,
  number: number,
  reviewId: string,
): Promise<PlatformInline[] | null> {
  const found = await get(
    context,
    `${repositoryPath(context)}/pulls/${number}/reviews/${reviewId}/comments?per_page=${SCAN_PAGE}`,
  );
  if (found.next !== null) return null;
  return decode(v.array(inlineBody), found.body).flatMap((row) => {
    const line = row.line ?? row.original_line;
    return line == null
      ? []
      : [
          {
            id: String(row.id),
            path: row.path,
            side: row.side === "LEFT" ? ("left" as const) : ("right" as const),
            line,
            body: row.body ?? "",
            commitOid: row.original_commit_id ?? row.commit_id ?? null,
          },
        ];
  });
}

const FILE_PAGES = 60;
/** The patch the pull request shows for one path. `absent` needs the whole file list to have been read. */
export async function readFilePatch(
  context: GitHubAccountContext,
  number: number,
  path: string,
): Promise<{ kind: "found"; patch: string | null } | { kind: "absent" } | { kind: "incomplete" }> {
  for (let page = 1; page <= FILE_PAGES; page++) {
    const { files, more } = await readFiles(context, number, page);
    const file = files.find((row) => row.path === path);
    if (file) return { kind: "found", patch: file.patch };
    if (!more) return { kind: "absent" };
  }
  return { kind: "incomplete" };
}
/** The line numbers a unified patch shows on each side, context lines included. */
export function patchLines(patch: string) {
  const left = new Set<number>(),
    right = new Set<number>();
  let before = 0,
    after = 0,
    inside = false;
  const lines = patch.split("\n");
  if (lines.at(-1) === "") lines.pop();
  for (const line of lines) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) {
      before = Number(hunk[1]);
      after = Number(hunk[2]);
      inside = true;
    } else if (!inside || line.startsWith("\\")) continue;
    else if (line.startsWith("+")) right.add(after++);
    else if (line.startsWith("-")) left.add(before++);
    else {
      left.add(before++);
      right.add(after++);
    }
  }
  return { left, right };
}

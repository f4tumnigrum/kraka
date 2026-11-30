import { createHash } from "node:crypto";
import * as v from "valibot";
import {
  FORGE_PULL_FILE_LIMIT_BYTES,
  GitObjectIdSchema,
  WorkspaceRelativePathSchema,
  type ForgeAccount,
  type ForgeCheck,
  type ForgeFileValue,
  type ForgePullChecks,
  type ForgePullComment,
  type ForgePullDetail,
  type ForgePullFileChange,
  type ForgePullSummary,
  type ForgeReviewThread,
  type ForgeUnavailableReason,
  type GitObjectId,
} from "@kraka/protocol";
import type { GitHubAccountContext, GitHubResponse } from "./forge-account";

/** A platform read that did not produce an answer. The reason is the only detail that leaves the driver. */
export class ForgeReadFailure extends Error {
  constructor(readonly reason: ForgeUnavailableReason) {
    super(reason);
  }
}
const unexpected = () => new ForgeReadFailure("unexpectedResponse");
type Ok = Extract<GitHubResponse, { kind: "ok" }>;
async function get(context: GitHubAccountContext, path: string): Promise<Ok> {
  const response = await context.request({ path });
  if (response.kind === "failed") throw new ForgeReadFailure(response.reason);
  return response;
}
function decode<S extends v.GenericSchema>(schema: S, body: unknown): v.InferOutput<S> {
  const parsed = v.safeParse(schema, body);
  if (!parsed.success) throw unexpected();
  return parsed.output;
}
const repositoryPath = ({ remote }: GitHubAccountContext) =>
  `/repos/${remote.owner}/${remote.repository}`;

const id = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
const amount = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const text = v.pipe(v.string(), v.minLength(1));
const user = v.nullish(v.object({ id, login: text }));
const time = v.pipe(
  v.string(),
  v.transform((value) => Date.parse(value)),
  v.safeInteger(),
  v.minValue(0),
);
const link = v.pipe(v.string(), v.url());
function account(found: v.InferOutput<typeof user>): ForgeAccount | null {
  return found ? { id: String(found.id), login: found.login } : null;
}

const branch = { ref: text, sha: GitObjectIdSchema };
const pullBody = v.object({
  number: id,
  html_url: link,
  title: v.string(),
  body: v.nullish(v.string()),
  state: v.picklist(["open", "closed"]),
  draft: v.optional(v.boolean(), false),
  locked: v.optional(v.boolean(), false),
  merged_at: v.nullish(v.string()),
  user,
  head: v.object({ ...branch, repo: v.nullish(v.object({ id })) }),
  base: v.object({ ...branch, repo: v.object({ id }) }),
  updated_at: time,
  requested_reviewers: v.optional(v.array(v.object({ id })), []),
  commits: v.optional(amount),
  comments: v.optional(amount),
  review_comments: v.optional(amount),
  changed_files: v.optional(amount),
  additions: v.optional(amount),
  deletions: v.optional(amount),
});
export type PullFacts = {
  summary: ForgePullSummary;
  body: string;
  locked: boolean;
  counts: ForgePullDetail["counts"];
  requestedReviewers: readonly string[];
};
/** Every pull request answer must name the repository this operation already verified. */
function pullFacts(context: GitHubAccountContext, raw: unknown): PullFacts {
  const pull = decode(pullBody, raw);
  const { repository } = context;
  if (String(pull.base.repo.id) !== repository.id) throw unexpected();
  const source = pull.head.repo ? { ...repository, id: String(pull.head.repo.id) } : null;
  return {
    summary: {
      pull: { repository, number: pull.number },
      url: pull.html_url,
      title: pull.title,
      state: pull.merged_at ? "merged" : pull.state,
      draft: pull.draft,
      author: account(pull.user),
      source: { repository: source, name: pull.head.ref },
      target: { repository, name: pull.base.ref },
      headOid: pull.head.sha,
      baseOid: pull.base.sha,
      updatedAt: pull.updated_at,
    },
    body: pull.body ?? "",
    locked: pull.locked,
    counts: {
      commits: pull.commits ?? null,
      comments: pull.comments ?? null,
      reviewComments: pull.review_comments ?? null,
      changedFiles: pull.changed_files ?? null,
      additions: pull.additions ?? null,
      deletions: pull.deletions ?? null,
    },
    requestedReviewers: pull.requested_reviewers.map((reviewer) => String(reviewer.id)),
  };
}
export async function readPull(context: GitHubAccountContext, number: number) {
  const found = await get(context, `${repositoryPath(context)}/pulls/${number}`);
  const facts = pullFacts(context, found.body);
  if (facts.summary.pull.number !== number) throw unexpected();
  return facts;
}
export const PULL_LIST_PAGE = 50;
export async function listOpenPulls(context: GitHubAccountContext, page: number) {
  const found = await get(
    context,
    `${repositoryPath(context)}/pulls?state=open&sort=updated&direction=desc&per_page=${PULL_LIST_PAGE}&page=${page}`,
  );
  return {
    pulls: decode(v.array(v.unknown()), found.body).map((raw) => pullFacts(context, raw)),
    more: found.next !== null,
  };
}
/** Resolves a repository named in a pasted address to its permanent ID. */
export async function repositoryId(context: GitHubAccountContext, owner: string, name: string) {
  const found = await get(context, `/repos/${owner}/${name}`);
  return String(decode(v.object({ id }), found.body).id);
}

export const PULL_COMMIT_PAGE = 100;
const commitBody = v.object({
  sha: GitObjectIdSchema,
  commit: v.object({
    message: v.string(),
    author: v.nullish(v.object({ name: v.nullish(v.string()), date: v.nullish(time) })),
  }),
  author: user,
});
export async function readCommits(context: GitHubAccountContext, number: number, page: number) {
  const found = await get(
    context,
    `${repositoryPath(context)}/pulls/${number}/commits?per_page=${PULL_COMMIT_PAGE}&page=${page}`,
  );
  return {
    commits: decode(v.array(commitBody), found.body).map((row) => ({
      oid: row.sha,
      message: row.commit.message,
      author: account(row.author),
      authorName: row.commit.author?.name ?? null,
      authoredAt: row.commit.author?.date ?? null,
    })),
    more: found.next !== null,
  };
}

export const PULL_COMMENT_PAGE = 30;
const commentBody = v.object({
  id,
  user,
  body: v.nullish(v.string()),
  created_at: time,
  updated_at: v.nullish(time),
});
export async function readComments(context: GitHubAccountContext, number: number, page: number) {
  const found = await get(
    context,
    `${repositoryPath(context)}/issues/${number}/comments?per_page=${PULL_COMMENT_PAGE}&page=${page}`,
  );
  return {
    comments: decode(v.array(commentBody), found.body).map(
      (row): ForgePullComment => ({
        id: String(row.id),
        author: account(row.user),
        body: row.body ?? "",
        createdAt: row.created_at,
        updatedAt: row.updated_at ?? null,
      }),
    ),
    more: found.next !== null,
  };
}

export const REVIEW_THREAD_PAGE = 20;
export const REVIEW_COMMENT_PAGE = 20;
const threadFields = `id isResolved isOutdated path line diffSide
  comments(last: $comments, before: $before) {
    pageInfo { hasPreviousPage startCursor }
    nodes {
      id body createdAt updatedAt
      author { login ... on User { databaseId } ... on Bot { databaseId } }
      replyTo { id }
    }
  }`;
const revisionFields = "number headRefOid baseRefOid";
const threadsQuery = `query($owner: String!, $name: String!, $number: Int!, $after: String, $before: String, $threads: Int!, $comments: Int!) {
  repository(owner: $owner, name: $name) {
    databaseId
    pullRequest(number: $number) {
      ${revisionFields}
      reviewThreads(first: $threads, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { ${threadFields} }
      }
    }
  }
}`;
const threadQuery = `query($id: ID!, $before: String, $comments: Int!) {
  node(id: $id) {
    ... on PullRequestReviewThread {
      ${threadFields}
      pullRequest { ${revisionFields} repository { databaseId } }
    }
  }
}`;
const threadNode = v.object({
  id: text,
  isResolved: v.boolean(),
  isOutdated: v.boolean(),
  path: v.nullish(v.string()),
  line: v.nullish(id),
  diffSide: v.nullish(v.string()),
  comments: v.object({
    pageInfo: v.object({ hasPreviousPage: v.boolean(), startCursor: v.nullish(v.string()) }),
    nodes: v.array(
      v.object({
        id: text,
        body: v.string(),
        createdAt: time,
        updatedAt: v.nullish(time),
        author: v.nullish(v.object({ login: text, databaseId: v.nullish(id) })),
        replyTo: v.nullish(v.object({ id: text })),
      }),
    ),
  }),
});
const revisionNode = { number: id, headRefOid: GitObjectIdSchema, baseRefOid: GitObjectIdSchema };
export type ThreadRead = Omit<ForgeReviewThread, "olderCursor"> & { older: string | null };
function thread(node: v.InferOutput<typeof threadNode>): ThreadRead {
  const path = node.path == null ? null : v.safeParse(WorkspaceRelativePathSchema, node.path);
  if (path && !path.success) throw unexpected();
  const { pageInfo, nodes } = node.comments;
  return {
    id: node.id,
    path: path ? path.output : null,
    line: node.line ?? null,
    side: node.diffSide === "LEFT" ? "left" : node.diffSide === "RIGHT" ? "right" : null,
    resolved: node.isResolved,
    outdated: node.isOutdated,
    comments: nodes.map((comment) => ({
      id: comment.id,
      author:
        comment.author?.databaseId == null
          ? null
          : { id: String(comment.author.databaseId), login: comment.author.login },
      body: comment.body,
      createdAt: comment.createdAt,
      updatedAt: comment.updatedAt ?? null,
      replyTo: comment.replyTo?.id ?? null,
    })),
    commentsTruncated: pageInfo.hasPreviousPage,
    older: pageInfo.hasPreviousPage ? (pageInfo.startCursor ?? null) : null,
  };
}
const graphqlReasons: Record<string, ForgeUnavailableReason> = {
  NOT_FOUND: "notVisible",
  FORBIDDEN: "forbidden",
  RATE_LIMITED: "rateLimited",
};
async function graphql(context: GitHubAccountContext, query: string, variables: object) {
  const response = await context.request({ path: "", graphql: true, body: { query, variables } });
  if (response.kind === "failed") throw new ForgeReadFailure(response.reason);
  const answer = decode(
    v.object({
      data: v.nullish(v.unknown()),
      errors: v.optional(v.array(v.object({ type: v.optional(v.string()) }))),
    }),
    response.body,
  );
  const [error] = answer.errors ?? [];
  if (error) throw new ForgeReadFailure(graphqlReasons[error.type ?? ""] ?? "unexpectedResponse");
  return answer.data;
}
type Revision = { number: number; headOid: GitObjectId; baseOid: GitObjectId };
/** The revision comes from the same answer as the threads, so the two cannot disagree. */
export async function readReviewThreads(
  context: GitHubAccountContext,
  number: number,
  after: string | null,
): Promise<{ revision: Revision; threads: ThreadRead[]; more: boolean; next: string | null }> {
  const { remote } = context;
  const data = decode(
    v.object({
      repository: v.object({
        databaseId: id,
        pullRequest: v.object({
          ...revisionNode,
          reviewThreads: v.object({
            pageInfo: v.object({ hasNextPage: v.boolean(), endCursor: v.nullish(v.string()) }),
            nodes: v.array(threadNode),
          }),
        }),
      }),
    }),
    await graphql(context, threadsQuery, {
      owner: remote.owner,
      name: remote.repository,
      number,
      after,
      before: null,
      threads: REVIEW_THREAD_PAGE,
      comments: REVIEW_COMMENT_PAGE,
    }),
  );
  const pull = data.repository.pullRequest;
  if (String(data.repository.databaseId) !== context.repository.id || pull.number !== number)
    throw unexpected();
  const { pageInfo, nodes } = pull.reviewThreads;
  return {
    revision: { number, headOid: pull.headRefOid, baseOid: pull.baseRefOid },
    threads: nodes.map(thread),
    more: pageInfo.hasNextPage,
    next: pageInfo.hasNextPage ? (pageInfo.endCursor ?? null) : null,
  };
}
/** Null when the ID is not a review thread of this repository. */
export async function readReviewThread(
  context: GitHubAccountContext,
  threadId: string,
  before: string | null,
): Promise<{ revision: Revision; thread: ThreadRead } | null> {
  const data = decode(
    v.object({
      node: v.nullish(
        v.union([
          v.object({
            ...threadNode.entries,
            pullRequest: v.object({
              ...revisionNode,
              repository: v.object({ databaseId: id }),
            }),
          }),
          v.object({}),
        ]),
      ),
    }),
    await graphql(context, threadQuery, { id: threadId, before, comments: REVIEW_COMMENT_PAGE }),
  );
  const node = data.node;
  if (!node || !("pullRequest" in node)) return null;
  const pull = node.pullRequest;
  if (String(pull.repository.databaseId) !== context.repository.id) return null;
  return {
    revision: { number: pull.number, headOid: pull.headRefOid, baseOid: pull.baseRefOid },
    thread: thread(node),
  };
}

export const PULL_FILE_PAGE = 50;
const fileBody = v.object({
  filename: WorkspaceRelativePathSchema,
  previous_filename: v.nullish(WorkspaceRelativePathSchema),
  status: v.picklist(["added", "removed", "modified", "renamed", "copied", "changed", "unchanged"]),
  additions: v.nullish(amount),
  deletions: v.nullish(amount),
  patch: v.nullish(v.string()),
});
export type FileRow = Pick<
  ForgePullFileChange,
  "previousPath" | "status" | "side" | "additions" | "deletions"
> & { path: string; patch: string | null };
export async function readFiles(context: GitHubAccountContext, number: number, page: number) {
  const found = await get(
    context,
    `${repositoryPath(context)}/pulls/${number}/files?per_page=${PULL_FILE_PAGE}&page=${page}`,
  );
  return {
    files: decode(v.array(fileBody), found.body).map(
      (row): FileRow => ({
        path: row.filename,
        previousPath: row.previous_filename ?? null,
        status: row.status,
        side: row.status === "added" ? "right" : row.status === "removed" ? "left" : "both",
        additions: row.additions ?? null,
        deletions: row.deletions ?? null,
        patch: row.patch ?? null,
      }),
    ),
    more: found.next !== null,
  };
}

const treeBody = v.object({
  truncated: v.optional(v.boolean(), false),
  tree: v.array(
    v.object({
      path: v.string(),
      mode: text,
      type: v.string(),
      sha: GitObjectIdSchema,
      size: v.nullish(amount),
    }),
  ),
});
/** A source that cannot answer for one path leaves that path unanswered. Losing the login fails the whole read. */
const unanswered: readonly ForgeUnavailableReason[] = [
  "forbidden",
  "notVisible",
  "unexpectedResponse",
];
export type FileAnswer =
  | (Extract<ForgeFileValue, { kind: "blob" }> & { file: boolean; size: number | null })
  | { kind: "deleted" }
  | { kind: "noAnswer" };
/**
 * Walks the commit's trees one path segment at a time. Only a fully listed tree without
 * the next segment proves the path is absent at that commit.
 */
export async function readFileAnswer(
  context: GitHubAccountContext,
  commit: GitObjectId,
  path: string,
): Promise<FileAnswer> {
  const segments = path.split("/");
  let tree: string = commit;
  try {
    for (const [index, segment] of segments.entries()) {
      const found = await get(context, `${repositoryPath(context)}/git/trees/${tree}`);
      const listing = decode(treeBody, found.body);
      const entry = listing.tree.find((candidate) => candidate.path === segment);
      if (!entry) return listing.truncated ? { kind: "noAnswer" } : { kind: "deleted" };
      if (index < segments.length - 1) {
        if (entry.type !== "tree") return { kind: "deleted" };
        tree = entry.sha;
        continue;
      }
      if (entry.type === "tree") return { kind: "deleted" };
      return {
        kind: "blob",
        oid: entry.sha,
        mode: entry.mode,
        file: entry.type === "blob",
        size: entry.size ?? null,
      };
    }
  } catch (error) {
    if (error instanceof ForgeReadFailure && unanswered.includes(error.reason))
      return { kind: "noAnswer" };
    throw error;
  }
  return { kind: "noAnswer" };
}
/** Bytes are returned only when they hash to the object ID that was asked for. */
export async function readBlob(context: GitHubAccountContext, oid: GitObjectId) {
  let body: unknown;
  try {
    body = (await get(context, `${repositoryPath(context)}/git/blobs/${oid}`)).body;
  } catch (error) {
    if (error instanceof ForgeReadFailure && unanswered.includes(error.reason)) return null;
    throw error;
  }
  const blob = v.safeParse(
    v.object({ content: v.string(), encoding: v.literal("base64"), size: amount }),
    body,
  );
  if (!blob.success || blob.output.size > FORGE_PULL_FILE_LIMIT_BYTES) return null;
  const bytes = Buffer.from(blob.output.content, "base64");
  const digest = createHash(oid.length === 40 ? "sha1" : "sha256")
    .update(`blob ${bytes.length}\0`)
    .update(bytes)
    .digest("hex");
  return digest === oid ? bytes : null;
}

const CHECK_PAGE = 100;
const CHECK_PAGES = 5;
type Coverage = Extract<ForgePullChecks, { kind: "checks" }>["sources"]["runs"];
type Source<T> = { rows: T[]; coverage: Coverage };
/** Reads one source to its end or to the page limit. A source the account cannot list is reported, not guessed. */
async function source<S extends v.GenericSchema>(
  context: GitHubAccountContext,
  path: string,
  schema: S,
  rows: (body: v.InferOutput<S>) => { rows: unknown[]; total: number },
): Promise<Source<v.InferOutput<S>>> {
  const pages: v.InferOutput<S>[] = [];
  let seen = 0,
    total = 0,
    more = false;
  try {
    for (let page = 1; page <= CHECK_PAGES; page++) {
      const found = await get(context, `${path}per_page=${CHECK_PAGE}&page=${page}`);
      const body = decode(schema, found.body);
      const listed = rows(body);
      pages.push(body);
      seen += listed.rows.length;
      total = listed.total;
      more = found.next !== null;
      if (!more) break;
    }
  } catch (error) {
    if (error instanceof ForgeReadFailure && unanswered.includes(error.reason))
      return { rows: pages, coverage: "unavailable" };
    throw error;
  }
  return { rows: pages, coverage: more || seen < total ? "truncated" : "complete" };
}
const runStatus: Record<string, Extract<ForgeCheck, { kind: "run" }>["status"]> = {
  queued: "queued",
  in_progress: "inProgress",
  completed: "completed",
  waiting: "waiting",
  requested: "queued",
  pending: "pending",
};
const runConclusion: Record<
  string,
  NonNullable<Extract<ForgeCheck, { kind: "run" }>["conclusion"]>
> = {
  success: "success",
  failure: "failure",
  neutral: "neutral",
  cancelled: "cancelled",
  skipped: "skipped",
  timed_out: "timedOut",
  action_required: "actionRequired",
  stale: "stale",
};
const optionalLink = v.nullish(v.string());
const url = (value: string | null | undefined) => (value && v.is(link, value) ? value : null);
/** Check results belong to the commit. Runs, commit statuses, approvals and empty suites are read apart. */
export async function readCheckSources(context: GitHubAccountContext, headOid: GitObjectId) {
  const base = `${repositoryPath(context)}/commits/${headOid}`;
  const runs = await source(
    context,
    `${base}/check-runs?`,
    v.object({
      total_count: amount,
      check_runs: v.array(
        v.object({
          id,
          name: text,
          status: v.string(),
          conclusion: v.nullish(v.string()),
          html_url: optionalLink,
          started_at: v.nullish(time),
          completed_at: v.nullish(time),
          check_suite: v.nullish(v.object({ id })),
        }),
      ),
    }),
    (body) => ({ rows: body.check_runs, total: body.total_count }),
  );
  const statuses = await source(
    context,
    `${base}/status?`,
    v.object({
      total_count: amount,
      statuses: v.array(
        v.object({
          id,
          context: text,
          state: v.picklist(["success", "pending", "failure", "error"]),
          target_url: optionalLink,
        }),
      ),
    }),
    (body) => ({ rows: body.statuses, total: body.total_count }),
  );
  const approvals = await source(
    context,
    `${repositoryPath(context)}/actions/runs?head_sha=${headOid}&`,
    v.object({
      total_count: amount,
      workflow_runs: v.array(
        v.object({
          id,
          name: v.nullish(v.string()),
          status: v.nullish(v.string()),
          conclusion: v.nullish(v.string()),
          html_url: optionalLink,
          check_suite_id: v.nullish(id),
        }),
      ),
    }),
    (body) => ({ rows: body.workflow_runs, total: body.total_count }),
  );
  const suites = await source(
    context,
    `${base}/check-suites?`,
    v.object({
      total_count: amount,
      check_suites: v.array(
        v.object({
          id,
          conclusion: v.nullish(v.string()),
          latest_check_runs_count: v.nullish(amount),
          app: v.nullish(v.object({ name: v.nullish(v.string()), slug: v.nullish(v.string()) })),
        }),
      ),
    }),
    (body) => ({ rows: body.check_suites, total: body.total_count }),
  );
  const checks: ForgeCheck[] = [];
  for (const row of runs.rows.flatMap((body) => body.check_runs))
    checks.push({
      kind: "run",
      id: String(row.id),
      name: row.name,
      url: url(row.html_url),
      status: runStatus[row.status] ?? "other",
      conclusion: row.conclusion == null ? null : (runConclusion[row.conclusion] ?? "other"),
      suiteId: row.check_suite ? String(row.check_suite.id) : null,
      startedAt: row.started_at ?? null,
      completedAt: row.completed_at ?? null,
    });
  for (const row of statuses.rows.flatMap((body) => body.statuses))
    checks.push({
      kind: "status",
      id: String(row.id),
      name: row.context,
      url: url(row.target_url),
      state: row.state,
    });
  const waiting = new Set<string>();
  for (const row of approvals.rows.flatMap((body) => body.workflow_runs)) {
    if (row.status !== "action_required" && row.conclusion !== "action_required") continue;
    if (row.check_suite_id != null) waiting.add(String(row.check_suite_id));
    checks.push({
      kind: "awaitingApproval",
      id: String(row.id),
      name: row.name || "workflow",
      url: url(row.html_url),
    });
  }
  const reported = new Set(checks.flatMap((row) => (row.kind === "run" ? [row.suiteId] : [])));
  for (const row of suites.rows.flatMap((body) => body.check_suites)) {
    const suiteId = String(row.id);
    if (row.latest_check_runs_count !== 0 || row.conclusion != null) continue;
    if (waiting.has(suiteId) || reported.has(suiteId)) continue;
    checks.push({
      kind: "placeholder",
      id: suiteId,
      name: row.app?.name || row.app?.slug || "checks",
      url: null,
    });
  }
  return {
    checks,
    sources: {
      runs: runs.coverage,
      statuses: statuses.coverage,
      approvals: approvals.coverage,
      placeholders: suites.coverage,
    },
  };
}

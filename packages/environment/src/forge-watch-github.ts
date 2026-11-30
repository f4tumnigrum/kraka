import { createHash } from "node:crypto";
import * as v from "valibot";
import {
  FORGE_LOG_TAIL_BYTES,
  FORGE_LOG_TAIL_LINES,
  GitObjectIdSchema,
  canonicalJson,
  readForgeReviewBody,
  type ForgeCheckRun,
  type ForgeHistoryEvent,
  type ForgeHistorySource,
  type ForgeUnavailableReason,
  type GitObjectId,
} from "@kraka/protocol";
import type { GitHubAccountContext, GitHubResponse, GitHubTextTail } from "./forge-account";
import type { HistoryEvidence } from "./forge-history";

type Failed = Extract<GitHubResponse, { kind: "failed" }>;
/** The account is limited. Nothing from this read is used, and no failure is counted. */
export class ForgeWatchLimited extends Error {
  constructor(readonly retryAt: number | null) {
    super("rateLimited");
  }
}
/** The read produced nothing usable. The watch counts it as one ordinary failure. */
export class ForgeWatchReadFailure extends Error {
  constructor(readonly reason: ForgeUnavailableReason) {
    super(reason);
  }
}
/** What the wake message says about one event beyond its wire form. All of it is external data. */
export type EventDetail = {
  name?: string;
  runId?: string;
  attempt?: number | null;
  approval?: true;
  author?: string;
  excerpt?: string;
};
export type WatchEvent = { event: ForgeHistoryEvent; detail: EventDetail };
/** `retainedFrom` is the earliest instant the listing still proves. */
export type SourceRead = { source: ForgeHistorySource; events: WatchEvent[]; evidence: Evidence };
type Evidence =
  | { kind: "interrupted"; reason: string }
  | { kind: "history"; retainedFrom: number; nextPage: string | null };
export const historyEvidence = (evidence: Evidence, through: number): HistoryEvidence =>
  evidence.kind === "history" ? { ...evidence, retainedThrough: through } : evidence;

export const WATCH_PAGE = 100;
/** Pages read from one listing before it is reported as not read to its end. */
export const WATCH_PAGES = 20;
const id = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
const time = v.pipe(
  v.string(),
  v.transform((value) => Date.parse(value)),
  v.safeInteger(),
  v.minValue(0),
);
const user = v.nullish(v.object({ id, login: v.string() }));
const repositoryPath = ({ remote }: GitHubAccountContext) =>
  `/repos/${remote.owner}/${remote.repository}`;
/** A permission or shape problem leaves one listing unread. Anything else fails the whole read. */
const unanswered: readonly ForgeUnavailableReason[] = [
  "forbidden",
  "notVisible",
  "unexpectedResponse",
];
function refuse(failure: Failed): never {
  if (failure.reason === "rateLimited") throw new ForgeWatchLimited(failure.retryAt ?? null);
  throw new ForgeWatchReadFailure(failure.reason);
}
/** Called after each answered page, so a test can hold a read between its return and its use. */
export type PageWitness = (page: { path: string; rows: number }) => Promise<void> | void;
type Listing<T> = { rows: T[]; stopped: string | null; total: number | null };
/**
 * Reads a listing to its end. A page that cannot be read after an earlier page was, or that the
 * account may not see, stops the listing and keeps the rows already read.
 */
async function listing<S extends v.GenericSchema>(
  context: GitHubAccountContext,
  path: string,
  schema: S,
  rows: (body: v.InferOutput<S>) => { rows: unknown[]; total: number | null },
  witness: PageWitness | undefined,
): Promise<Listing<v.InferOutput<S>>> {
  const pages: v.InferOutput<S>[] = [];
  let total: number | null = null;
  for (let page = 1; page <= WATCH_PAGES; page++) {
    const found = await context.request({
      path: `${path}${path.includes("?") ? "&" : "?"}per_page=${WATCH_PAGE}&page=${page}`,
    });
    if (found.kind === "failed") {
      if (found.reason === "rateLimited" || found.reason === "loginExpired") refuse(found);
      if (!unanswered.includes(found.reason) && page === 1) refuse(found);
      return { rows: pages, stopped: found.reason, total };
    }
    const parsed = v.safeParse(schema, found.body);
    if (!parsed.success) return { rows: pages, stopped: "unexpectedResponse", total };
    const listed = rows(parsed.output);
    pages.push(parsed.output);
    total = listed.total;
    await witness?.({ path, rows: listed.rows.length });
    if (found.next === null) return { rows: pages, stopped: null, total };
  }
  return { rows: pages, stopped: "incompletePages", total };
}
/** One evidence value for several listings: the first interruption, else unread pages, else history. */
function combine(listings: readonly Listing<unknown>[], retainedFrom: number): Evidence {
  const stopped = listings.find((l) => l.stopped !== null && l.stopped !== "incompletePages");
  if (stopped?.stopped) return { kind: "interrupted", reason: stopped.stopped };
  return {
    kind: "history",
    retainedFrom,
    nextPage: listings.some((l) => l.stopped !== null) ? "more" : null,
  };
}
/** The platform gives these items no immutable version, so their normalized content is one. */
const contentVersion = (content: unknown) =>
  createHash("sha256").update(canonicalJson(content)).digest("hex").slice(0, 32);

export type WatchSample = {
  state: "open" | "closed" | "merged";
  headOid: GitObjectId;
  updatedAt: number;
  conflict: "conflicting" | "clean" | "unknown";
};
const pullRow = v.object({
  number: id,
  state: v.picklist(["open", "closed"]),
  merged_at: v.nullish(v.string()),
  updated_at: time,
  mergeable_state: v.nullish(v.string()),
  head: v.object({ sha: GitObjectIdSchema }),
  base: v.object({ repo: v.object({ id }) }),
});
/** The pull request as it is now. A current value proves nothing about the time before it. */
export async function readWatchSample(
  context: GitHubAccountContext,
  number: number,
): Promise<WatchSample> {
  const found = await context.request({ path: `${repositoryPath(context)}/pulls/${number}` });
  if (found.kind === "failed") refuse(found);
  const row = v.safeParse(pullRow, found.body);
  if (
    !row.success ||
    row.output.number !== number ||
    String(row.output.base.repo.id) !== context.repository.id
  )
    throw new ForgeWatchReadFailure("unexpectedResponse");
  const mergeable = row.output.mergeable_state;
  return {
    state: row.output.merged_at ? "merged" : row.output.state,
    headOid: row.output.head.sha,
    updatedAt: row.output.updated_at,
    conflict:
      mergeable === "dirty"
        ? "conflicting"
        : mergeable == null || mergeable === "unknown"
          ? "unknown"
          : "clean",
  };
}

const checkRunRow = v.object({
  id,
  name: v.pipe(v.string(), v.minLength(1)),
  status: v.string(),
  conclusion: v.nullish(v.string()),
  html_url: v.nullish(v.string()),
  started_at: v.nullish(time),
  completed_at: v.nullish(time),
  check_suite: v.nullish(v.object({ id })),
});
const checkRunPage = v.object({
  total_count: v.number(),
  check_runs: v.array(checkRunRow),
});
const workflowRunPage = v.object({
  total_count: v.number(),
  workflow_runs: v.array(
    v.object({
      id,
      name: v.nullish(v.string()),
      run_attempt: v.optional(id, 1),
      status: v.nullish(v.string()),
      conclusion: v.nullish(v.string()),
      check_suite_id: v.nullish(id),
      created_at: v.nullish(time),
      updated_at: v.nullish(time),
    }),
  ),
});
const jobPage = v.object({
  total_count: v.number(),
  jobs: v.array(v.object({ id, run_attempt: v.optional(id, 1), started_at: v.nullish(time) })),
});
const statusRows = v.array(
  v.object({
    id,
    context: v.pipe(v.string(), v.minLength(1)),
    state: v.picklist(["success", "pending", "failure", "error"]),
    created_at: time,
    updated_at: v.nullish(time),
  }),
);
const failedConclusions = ["failure", "timed_out", "cancelled", "action_required"];
const runStatus: Record<string, ForgeCheckRun["status"]> = {
  queued: "queued",
  in_progress: "inProgress",
  completed: "completed",
  waiting: "waiting",
  requested: "queued",
  pending: "pending",
};
const runConclusion: Record<string, NonNullable<ForgeCheckRun["conclusion"]>> = {
  success: "success",
  failure: "failure",
  neutral: "neutral",
  cancelled: "cancelled",
  skipped: "skipped",
  timed_out: "timedOut",
  action_required: "actionRequired",
  stale: "stale",
};
type CheckRunRow = v.InferOutput<typeof checkRunRow>;
const link = v.pipe(v.string(), v.url());
function checkRun(row: CheckRunRow, attempt: number | null): ForgeCheckRun {
  const conclusion = row.conclusion == null ? null : (runConclusion[row.conclusion] ?? "other");
  return {
    runId: String(row.id),
    attempt,
    name: row.name,
    url: row.html_url && v.is(link, row.html_url) ? row.html_url : null,
    status: runStatus[row.status] ?? "other",
    conclusion,
    startedAt: row.started_at ?? null,
    completedAt: row.completed_at ?? null,
    failed: row.status === "completed" && failedConclusions.includes(row.conclusion ?? ""),
  };
}
export type HeadChecks = {
  read: SourceRead;
  runs: ForgeCheckRun[];
  /** The platform started a workflow for this head and lists no check for it yet. */
  promised: boolean;
  /** A digest of the first pages. Null when they do not show every run. */
  fingerprint: string | null;
};
/**
 * Every run and status of one head, with each attempt. A rerun whose earlier attempt is no
 * longer listed moves `retainedFrom` to the first attempt still kept.
 */
export async function readHeadChecks(
  context: GitHubAccountContext,
  headOid: GitObjectId,
  witness?: PageWitness,
): Promise<HeadChecks> {
  const root = repositoryPath(context);
  const runs = await listing(
    context,
    `${root}/commits/${headOid}/check-runs?filter=all`,
    checkRunPage,
    (body) => ({ rows: body.check_runs, total: body.total_count }),
    witness,
  );
  const workflows = await listing(
    context,
    `${root}/actions/runs?head_sha=${headOid}`,
    workflowRunPage,
    (body) => ({ rows: body.workflow_runs, total: body.total_count }),
    witness,
  );
  const statuses = await listing(
    context,
    `${root}/commits/${headOid}/statuses`,
    statusRows,
    (body) => ({ rows: body, total: null }),
    witness,
  );
  const listings: Listing<unknown>[] = [runs, workflows, statuses];
  const attempts = new Map<string, number>();
  const suites = new Map<string, number>();
  let retainedFrom = 0;
  const workflowRows = workflows.rows.flatMap((page) => page.workflow_runs);
  for (const workflow of workflowRows) {
    if (workflow.check_suite_id != null && workflow.run_attempt === 1)
      suites.set(String(workflow.check_suite_id), 1);
    if (workflow.run_attempt === 1) continue;
    const jobs = await listing(
      context,
      `${root}/actions/runs/${workflow.id}/jobs?filter=all`,
      jobPage,
      (body) => ({ rows: body.jobs, total: body.total_count }),
      witness,
    );
    listings.push(jobs);
    const kept = jobs.rows.flatMap((page) => page.jobs);
    for (const job of kept) attempts.set(String(job.id), job.run_attempt);
    const present = new Set(kept.map((job) => job.run_attempt));
    let missing = 0;
    for (let attempt = 1; attempt <= workflow.run_attempt; attempt++)
      if (!present.has(attempt)) missing = attempt;
    if (missing === 0) continue;
    // Attempts up to `missing` are gone. Only what the later attempts started is still proved.
    const later = kept.filter((job) => job.run_attempt > missing && job.started_at != null);
    retainedFrom = Math.max(
      retainedFrom,
      later.length ? Math.min(...later.map((job) => job.started_at ?? 0)) : Number.MAX_SAFE_INTEGER,
    );
  }
  const seen = new Set<number>();
  const rows = runs.rows
    .flatMap((page) => page.check_runs)
    .filter((row) => !seen.has(row.id) && !!seen.add(row.id));
  const listed: ForgeCheckRun[] = [];
  const events: WatchEvent[] = [];
  for (const row of rows) {
    const attempt =
      attempts.get(String(row.id)) ??
      (row.check_suite ? (suites.get(String(row.check_suite.id)) ?? null) : null);
    const run = checkRun(row, attempt);
    listed.push(run);
    const done = row.status === "completed";
    const at = done ? (row.completed_at ?? row.started_at) : row.started_at;
    if (at == null) continue;
    events.push({
      event: {
        kind: "check",
        id: run.runId,
        version: contentVersion([row.status, row.conclusion ?? null, at]),
        at,
        head: headOid,
        result: !done
          ? "pending"
          : run.failed
            ? "failed"
            : row.conclusion === "success"
              ? "passed"
              : "other",
      },
      detail: { name: row.name, runId: run.runId, attempt },
    });
  }
  for (const row of statuses.rows.flat()) {
    const at = row.updated_at ?? row.created_at;
    events.push({
      event: {
        kind: "check",
        id: "status:" + row.id,
        version: contentVersion([row.state, at]),
        at,
        head: headOid,
        result: row.state === "success" ? "passed" : row.state === "pending" ? "pending" : "failed",
      },
      detail: { name: row.context },
    });
  }
  for (const workflow of workflowRows) {
    if (workflow.status !== "action_required" && workflow.conclusion !== "action_required")
      continue;
    const at = workflow.updated_at ?? workflow.created_at;
    if (at == null) continue;
    events.push({
      event: {
        kind: "check",
        id: "workflow:" + workflow.id,
        version: contentVersion(["approvalRequired", workflow.run_attempt]),
        at,
        head: headOid,
        result: "other",
      },
      detail: { name: workflow.name || "workflow", approval: true, attempt: workflow.run_attempt },
    });
  }
  const whole = listings.every((l) => l.stopped === null);
  return {
    read: { source: "checks", events, evidence: combine(listings, retainedFrom) },
    runs: listed.sort(
      (a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0) || Number(a.runId) - Number(b.runId),
    ),
    promised: workflowRows.length > 0 && rows.length === 0,
    fingerprint: whole
      ? contentVersion([
          rows.map((row) => [row.id, row.status, row.conclusion ?? null]),
          workflowRows.map((w) => [w.id, w.run_attempt, w.status ?? null, w.conclusion ?? null]),
          statuses.rows.flat().map((row) => [row.id, row.state]),
        ])
      : null,
  };
}

const timelineRows = v.array(
  v.object({
    event: v.nullish(v.string()),
    id: v.nullish(id),
    created_at: v.nullish(time),
    submitted_at: v.nullish(time),
    state: v.nullish(v.string()),
    mergeable_state: v.nullish(v.string()),
    user,
    actor: user,
  }),
);
const pullStates = { closed: "closed", merged: "merged", reopened: "open" } as const;
/**
 * Reviews, closing, merging and reopening from the issue timeline. A row whose event is
 * `mergeable_state_changed` is the platform's own dated record of a conflict change: its
 * `mergeable_state` is `dirty` or `clean`. A host that publishes no such row leaves conflict
 * history unproved, and the caller reports that as a gap when the current state moved.
 */
export async function readTimeline(
  context: GitHubAccountContext,
  number: number,
  witness?: PageWitness,
): Promise<SourceRead> {
  const pages = await listing(
    context,
    `${repositoryPath(context)}/issues/${number}/timeline`,
    timelineRows,
    (body) => ({ rows: body, total: null }),
    witness,
  );
  const events: WatchEvent[] = [];
  for (const row of pages.rows.flat()) {
    if (row.id == null) continue;
    const identity = String(row.id);
    if (row.event === "reviewed") {
      const at = row.submitted_at ?? row.created_at;
      if (at == null || !row.state || String(row.user?.id) === context.accountId) continue;
      events.push({
        event: {
          kind: "review",
          id: identity,
          version: contentVersion([row.state, at]),
          at,
          state: row.state.toLowerCase(),
        },
        detail: { author: row.user?.login ?? "ghost" },
      });
    } else if (row.event === "closed" || row.event === "merged" || row.event === "reopened") {
      if (row.created_at == null) continue;
      events.push({
        event: {
          kind: "pullRequest",
          id: identity,
          version: row.event,
          at: row.created_at,
          state: pullStates[row.event],
        },
        detail: {},
      });
    } else if (row.event === "mergeable_state_changed") {
      const state =
        row.mergeable_state === "dirty"
          ? "conflicting"
          : row.mergeable_state === "clean"
            ? "clean"
            : null;
      if (row.created_at == null || state === null) continue;
      events.push({
        event: { kind: "conflict", id: identity, version: state, at: row.created_at, state },
        detail: {},
      });
    }
  }
  return { source: "timeline", events, evidence: combine([pages], 0) };
}

const commentRows = v.array(
  v.object({
    id,
    user,
    body: v.nullish(v.string()),
    created_at: time,
    updated_at: v.nullish(time),
  }),
);
export const WATCH_EXCERPT_CHARACTERS = 240;
/** Conversation and inline review comments changed at or after `since`. The account's own are left out. */
export async function readDiscussion(
  context: GitHubAccountContext,
  number: number,
  since: number,
  witness?: PageWitness,
): Promise<SourceRead> {
  const root = repositoryPath(context);
  const from = encodeURIComponent(new Date(since).toISOString());
  const events: WatchEvent[] = [];
  const listings: Listing<unknown>[] = [];
  for (const [prefix, path] of [
    ["", `${root}/issues/${number}/comments?since=${from}`],
    ["review:", `${root}/pulls/${number}/comments?since=${from}`],
  ] as const) {
    const pages = await listing(
      context,
      path,
      commentRows,
      (body) => ({ rows: body, total: null }),
      witness,
    );
    listings.push(pages);
    for (const row of pages.rows.flat()) {
      if (String(row.user?.id) === context.accountId) continue;
      const at = row.updated_at ?? row.created_at;
      const body = row.body ?? "";
      events.push({
        event: {
          kind: "comment",
          id: prefix + row.id,
          version: contentVersion([at, body]),
          at,
          author: row.user?.login || "ghost",
        },
        detail: {
          author: row.user?.login || "ghost",
          // The marker line a review command ends its text with is not the commenter's text.
          excerpt: readForgeReviewBody(body).body.slice(0, WATCH_EXCERPT_CHARACTERS),
        },
      });
    }
  }
  return { source: "discussion", events, evidence: combine(listings, since) };
}

/** The last 100 lines the platform still serves, within 64 KiB of UTF-8 text. */
export function logTail(tail: GitHubTextTail) {
  const all = tail.text.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n");
  // The first kept line of a cut download began before the cut.
  const whole = tail.omitted ? all.slice(1) : all;
  let omittedLines = tail.omitted || whole.length > FORGE_LOG_TAIL_LINES;
  let omittedBytes = tail.omitted;
  const lines = whole.slice(-FORGE_LOG_TAIL_LINES);
  while (lines.length && Buffer.byteLength(lines.join("\n")) > FORGE_LOG_TAIL_BYTES) {
    if (lines.length === 1) {
      // One line longer than the cap keeps its end, cut on a character boundary.
      const bytes = Buffer.from(lines[0] ?? "");
      let start = bytes.length - FORGE_LOG_TAIL_BYTES;
      while (start < bytes.length && ((bytes[start] ?? 0) & 0xc0) === 0x80) start++;
      lines[0] = bytes.subarray(start).toString("utf8");
      omittedBytes = true;
      break;
    }
    lines.shift();
    omittedLines = true;
    omittedBytes = true;
  }
  return { text: lines.join("\n"), lines: lines.length, omittedLines, omittedBytes };
}
/** The log of one job. Null with a reason when the account cannot read it. */
export async function readRunLog(
  context: GitHubAccountContext,
  runId: string,
): Promise<
  { kind: "tail"; tail: GitHubTextTail } | { kind: "unavailable"; reason: Failed["reason"] }
> {
  const found = await context.request({
    path: `${repositoryPath(context)}/actions/jobs/${encodeURIComponent(runId)}/logs`,
    raw: true,
  });
  if (found.kind === "failed") {
    if (found.reason === "rateLimited") throw new ForgeWatchLimited(found.retryAt ?? null);
    return { kind: "unavailable", reason: found.reason };
  }
  const tail = v.safeParse(v.object({ text: v.string(), omitted: v.boolean() }), found.body);
  return tail.success
    ? { kind: "tail", tail: tail.output }
    : { kind: "unavailable", reason: "unexpectedResponse" };
}

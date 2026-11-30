import * as v from "valibot";
import {
  ForgePullMatchSchema,
  GitObjectIdSchema,
  type ForgePublish,
  type ForgePull,
  type ForgeRepository,
  type GitObjectId,
} from "@kraka/protocol";
import type { GitHubRequest, GitHubResponse } from "./forge-account";
import type { PublicationDispatch, PullLookup, PullMatch } from "./forge";
import { splitPublishMarker, withPublishMarker } from "./forge-marker";

type Failure = Extract<GitHubResponse, { kind: "failed" }>;
/** Summary fields for the thread link. They are refreshed by later reads and never identify the pull. */
export type PullDetail = { url: string; title: string; repositoryName: string };
export type PullListing = {
  lookup: PullLookup;
  details: Map<number, PullDetail>;
  failure: Failure | null;
};
export type CreatedPull =
  | { kind: "created"; match: PullMatch; detail: PullDetail }
  /** GitHub named this request as refused before anything was written. */
  | { kind: "refused"; reason: string }
  /** The request may have reached GitHub. Only a later read can settle it. */
  | { kind: "unknown"; reason: string; failure: Failure | null };
export type PullTextRead =
  | {
      kind: "read";
      pull: ForgePull;
      title: string;
      rawBody: string;
      checkedAt: number;
      /** GitHub offers no conditional update for pull requests, so this stays null. */
      condition: string | null;
      mayEdit: boolean;
    }
  | { kind: "unreadable"; failure: Failure | null };
export type PullTextEdit =
  | { kind: "confirmed" }
  | { kind: "refused"; reason: string }
  | { kind: "unknown"; reason: string; failure: Failure | null };
export type ScopedPullDriver = {
  readonly accountId: string;
  readonly repository: ForgeRepository;
  findPulls(
    request: Pick<ForgePublish, "source" | "target">,
    includeClosed: boolean,
    memberOf?: GitObjectId,
  ): Promise<PullListing>;
  createPull(
    effect: Extract<PublicationDispatch, { action: "createPullRequest" }>,
  ): Promise<CreatedPull>;
  readPullText(pull: ForgePull): Promise<PullTextRead>;
  editPullText(
    pull: ForgePull,
    changed: { title?: string; body?: string },
    condition?: string | null,
  ): Promise<PullTextEdit>;
};

const number = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
const side = v.object({
  ref: v.string(),
  repo: v.nullable(v.object({ id: number, full_name: v.optional(v.string()) })),
});
const pullRow = v.object({
  number,
  state: v.picklist(["open", "closed"]),
  merged_at: v.optional(v.nullable(v.string())),
  title: v.string(),
  body: v.optional(v.nullable(v.string())),
  html_url: v.pipe(v.string(), v.url()),
  head: v.object({ ...side.entries, sha: GitObjectIdSchema }),
  base: side,
  user: v.optional(v.nullable(v.object({ id: number }))),
});
type PullRow = v.InferOutput<typeof pullRow>;
const repositoryRow = v.object({
  id: number,
  full_name: v.pipe(v.string(), v.minLength(1)),
  owner: v.object({ login: v.pipe(v.string(), v.minLength(1)) }),
  permissions: v.optional(
    v.object({
      push: v.optional(v.boolean()),
      maintain: v.optional(v.boolean()),
      admin: v.optional(v.boolean()),
    }),
  ),
});
const refRow = v.object({ object: v.object({ sha: GitObjectIdSchema }) });
const commitRows = v.array(v.object({ sha: GitObjectIdSchema }));
const refusals: Partial<Record<Failure["reason"], string>> = {
  loginExpired: "loginExpired",
  forbidden: "forbidden",
};

/** Reads and writes one verified repository by its permanent ID for the lifetime of one borrowed login. */
export function scopedPullDriver(
  context: { accountId: string; repository: ForgeRepository; request: GitHubRequest },
  clock: () => number = Date.now,
): ScopedPullDriver {
  const { accountId, repository, request } = context;
  const root = "/repositories/" + encodeURIComponent(repository.id);
  const branch = (id: number | undefined, ref: string) =>
    id === undefined ? null : { repository: { ...repository, id: String(id) }, name: ref };
  function decode(row: PullRow): { match: PullMatch; detail: PullDetail } | null {
    const source = branch(row.head.repo?.id, row.head.ref),
      target = branch(row.base.repo?.id, row.base.ref);
    if (!source || !target) return null;
    const match = v.safeParse(ForgePullMatchSchema, {
      source,
      target,
      number: row.number,
      marker: splitPublishMarker(row.body ?? "").marker,
      currentHead: row.head.sha,
      verifiedMember: null,
      state: row.merged_at ? "merged" : row.state,
    });
    if (!match.success) return null;
    const detail = {
      url: row.html_url,
      title: row.title,
      repositoryName: row.base.repo?.full_name || repository.id,
    };
    return { match: match.output, detail };
  }
  async function pages<T>(
    path: string,
    schema: v.GenericSchema<unknown, T[]>,
  ): Promise<{ rows: T[]; failure: Failure | null; complete: boolean }> {
    const rows: T[] = [];
    let next: string | null = path;
    for (let page = 0; next !== null && page < 100; page++) {
      const reply = await request({ path: next });
      if (reply.kind === "failed") return { rows, failure: reply, complete: false };
      const parsed = v.safeParse(schema, reply.body);
      if (!parsed.success) return { rows, failure: null, complete: false };
      rows.push(...parsed.output);
      next = reply.next;
    }
    return { rows, failure: null, complete: next === null };
  }
  async function member(pull: number, commit: GitObjectId) {
    const commits = await pages(root + "/pulls/" + pull + "/commits?per_page=100", commitRows);
    return commits.complete && commits.rows.some((row) => row.sha === commit) ? commit : null;
  }
  return {
    accountId,
    repository,
    async findPulls({ source, target }, includeClosed, memberOf) {
      const scope = includeClosed ? "all" : "open";
      const details = new Map<number, PullDetail>();
      const partial = (failure: Failure | null): PullListing => ({
        lookup: { source, target, tip: null, scope, complete: false, matches: [] },
        details,
        failure,
      });
      const found = await request({ path: root });
      if (found.kind === "failed") return partial(found);
      const repo = v.safeParse(repositoryRow, found.body);
      if (!repo.success || String(repo.output.id) !== repository.id) return partial(null);
      const head = await request({ path: root + "/git/ref/heads/" + encodeURI(source.name) });
      let tip: GitObjectId | null = null;
      if (head.kind === "ok") {
        const parsed = v.safeParse(refRow, head.body);
        if (!parsed.success) return partial(null);
        tip = parsed.output.object.sha;
      } else if (head.reason !== "notVisible") return partial(head);
      const query = new URLSearchParams({
        state: scope,
        head: repo.output.owner.login + ":" + source.name,
        base: target.name,
        per_page: "100",
      });
      const listed = await pages(root + "/pulls?" + query, v.array(v.unknown()));
      const matches: PullMatch[] = [];
      let complete = listed.complete;
      for (const raw of listed.rows) {
        const row = v.safeParse(pullRow, raw);
        const decoded = row.success ? decode(row.output) : null;
        // A row that cannot be decoded leaves the listing unproven.
        if (!decoded) {
          complete = false;
          continue;
        }
        let { match } = decoded;
        if (
          memberOf &&
          match.state === "open" &&
          match.marker === null &&
          match.currentHead !== memberOf
        )
          match = { ...match, verifiedMember: await member(match.number, memberOf) };
        matches.push(match);
        details.set(match.number, decoded.detail);
      }
      return {
        lookup: { source, target, tip, scope, complete, matches },
        details,
        failure: listed.failure,
      };
    },
    async createPull(effect) {
      const reply = await request({
        path: root + "/pulls",
        method: "POST",
        body: {
          title: effect.title,
          head: effect.source.name,
          base: effect.target.name,
          body: withPublishMarker(effect.body, effect.marker),
        },
      });
      if (reply.kind === "failed") {
        const reason = refusals[reply.reason];
        return reason
          ? { kind: "refused", reason }
          : { kind: "unknown", reason: reply.reason, failure: reply };
      }
      const row = v.safeParse(pullRow, reply.body);
      const decoded = row.success ? decode(row.output) : null;
      return decoded
        ? { kind: "created", ...decoded }
        : { kind: "unknown", reason: "malformedReply", failure: null };
    },
    async readPullText(pull) {
      if (
        pull.repository.platform !== repository.platform ||
        pull.repository.host !== repository.host ||
        pull.repository.id !== repository.id
      )
        return { kind: "unreadable", failure: null };
      const reply = await request({ path: root + "/pulls/" + pull.number });
      if (reply.kind === "failed") return { kind: "unreadable", failure: reply };
      const row = v.safeParse(pullRow, reply.body);
      if (
        !row.success ||
        row.output.number !== pull.number ||
        String(row.output.base.repo?.id) !== repository.id
      )
        return { kind: "unreadable", failure: null };
      const found = await request({ path: root });
      const repo = found.kind === "ok" ? v.safeParse(repositoryRow, found.body) : null;
      const rights = repo?.success ? repo.output.permissions : undefined;
      return {
        kind: "read",
        pull,
        title: row.output.title,
        rawBody: row.output.body ?? "",
        checkedAt: clock(),
        condition: null,
        mayEdit:
          !!(rights?.push || rights?.maintain || rights?.admin) ||
          String(row.output.user?.id) === accountId,
      };
    },
    async editPullText(pull, changed) {
      const reply = await request({
        path: root + "/pulls/" + pull.number,
        method: "PATCH",
        body: changed,
      });
      if (reply.kind === "failed") {
        const reason = refusals[reply.reason];
        return reason
          ? { kind: "refused", reason }
          : { kind: "unknown", reason: reply.reason, failure: reply };
      }
      const row = v.safeParse(pullRow, reply.body);
      return row.success &&
        row.output.number === pull.number &&
        String(row.output.base.repo?.id) === repository.id
        ? { kind: "confirmed" }
        : { kind: "unknown", reason: "malformedReply", failure: null };
    },
  };
}

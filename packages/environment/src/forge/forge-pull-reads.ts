import type { Database } from "bun:sqlite";
import * as v from "valibot";
import {
  FORGE_PULL_FILE_LIMIT_BYTES,
  GitObjectIdSchema,
  type ForgeFileKey,
  type ForgePull,
  type ForgePullAction,
  type ForgePullChecks,
  type ForgePullFile,
  type ForgePullFileCategory,
  type ForgePullFileChange,
  type ForgePullFileRequest,
  type ForgePullFileSide,
  type ForgePullList,
  type ForgePullListRequest,
  type ForgePullLookup,
  type ForgePullLookupRequest,
  type ForgePullPage,
  type ForgePullPageRequest,
  type ForgePullRevisionRequest,
  type ForgeReadMark,
  type ForgeRemote,
  type ForgeRepository,
  type ForgeReviewThread,
  type GitObjectId,
  type ObjectVersion,
  type PrincipalId,
  readForgeReviewBody,
} from "@kraka/protocol";
import type { LocalActor } from "../store/command-receipts";
import { readStoredForgeMark, sameForgeRepository, type ForgeDriver } from "./forge";
import {
  forgeUnavailableView,
  type GitHubAccountContext,
  type GitHubAccounts,
} from "./forge-account";
import {
  ForgeReadFailure,
  listOpenPulls,
  readBlob,
  readCheckSources,
  readComments,
  readCommits,
  readFileAnswer,
  readFiles,
  readPull,
  readReviewThread,
  readReviewThreads,
  repositoryId,
  type PullFacts,
  type ThreadRead,
} from "./forge-pull-github";

/** How long a successful view may be shown again without asking the platform. */
export const PULL_CACHE_MS = {
  list: 30_000,
  detail: 60_000,
  page: 60_000,
  checks: 15_000,
  /** A merged pull request and anything read by commit ID no longer change. */
  settled: 600_000,
} as const;
const CACHE_ENTRIES = 64;
/** Views are weighed by their serialized size. The oldest leave first once the cache passes this. */
const CACHE_BYTES = 16 * 1_048_576;
/** Patch text one files page may carry. Further patches on that page are marked omitted. */
export const PULL_PATCH_PAGE_BYTES = 524_288;

export const forgeMarkTables =
  "CREATE TABLE IF NOT EXISTS forge_file_marks(owner TEXT NOT NULL, account TEXT NOT NULL, host TEXT NOT NULL, repository TEXT NOT NULL, pull INTEGER NOT NULL, path TEXT NOT NULL, head TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(owner, account, host, repository, pull, path, head)) WITHOUT ROWID;";
/** Every stored row for this owner, account, pull request and path, whatever head it names. A legacy row has an empty head. */
export function readForgeMarkRows(db: Database, owner: PrincipalId, file: ForgeFileKey) {
  const { repository, number } = file.pull;
  return db
    .query<{ data: string }, [string, string, string, string, number, string]>(
      "SELECT data FROM forge_file_marks WHERE owner=? AND account=? AND host=? AND repository=? AND pull=? AND path=? ORDER BY head",
    )
    .all(owner, file.accountId, repository.host, repository.id, number, file.path)
    .map((row) => row.data);
}

type Scope = {
  accountId: string;
  repository: ForgeRepository;
  number: number;
  part: string;
  headOid: string | null;
};
/** A continuation names everything it was issued for. Any difference makes it unusable. */
export function encodePullCursor(scope: Scope, baseOid: string | null, position: unknown) {
  const { accountId, repository, number, part, headOid } = scope;
  return Buffer.from(
    JSON.stringify([
      1,
      accountId,
      repository.host,
      repository.id,
      number,
      part,
      headOid,
      baseOid,
      position,
    ]),
  ).toString("base64url");
}
const cursorBody = v.tuple([
  v.literal(1),
  v.string(),
  v.string(),
  v.string(),
  v.number(),
  v.string(),
  v.nullable(v.string()),
  v.nullable(GitObjectIdSchema),
  v.unknown(),
]);
export function decodePullCursor(cursor: string, scope: Scope) {
  let raw: unknown;
  try {
    raw = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  const parsed = v.safeParse(cursorBody, raw);
  if (!parsed.success) return null;
  const [, accountId, host, repository, number, part, headOid, baseOid, position] = parsed.output;
  return accountId === scope.accountId &&
    host === scope.repository.host &&
    repository === scope.repository.id &&
    number === scope.number &&
    part === scope.part &&
    headOid === scope.headOid
    ? { baseOid, position }
    : null;
}
const pageNumber = v.pipe(v.number(), v.safeInteger(), v.minValue(2));
const threadPosition = v.strictObject({
  thread: v.pipe(v.string(), v.minLength(1)),
  before: v.pipe(v.string(), v.minLength(1)),
});

/**
 * A verified generated-file marking wins. Mock directories come next, then test paths,
 * then documentation. Everything else is code.
 */
export function classifyPullFile(path: string, generated: boolean): ForgePullFileCategory {
  if (generated) return "generated";
  const parts = path.split("/");
  const name = parts.at(-1) ?? "";
  if (parts.slice(0, -1).includes("__mocks__")) return "mock";
  if (
    parts.some((part) => part === "test" || part === "tests" || part === "__tests__") ||
    /\.(?:test|spec)\./.test(name)
  )
    return "test";
  if ((parts.length > 1 && parts[0] === "docs") || /\.(?:md|markdown|rst)$/i.test(name))
    return "docs";
  return "code";
}
/** Reads `linguist-generated` from a root `.gitattributes`. A later matching line overrides an earlier one. */
export function generatedPaths(attributes: string): (path: string) => boolean {
  const rules: { glob: Bun.Glob; generated: boolean }[] = [];
  for (const line of attributes.split(/\r?\n/)) {
    const [pattern, ...attributesOnLine] = line.trim().split(/\s+/);
    if (!pattern || pattern.startsWith("#") || pattern.startsWith('"')) continue;
    let generated: boolean | undefined;
    for (const attribute of attributesOnLine) {
      if (attribute === "linguist-generated" || attribute === "linguist-generated=true")
        generated = true;
      else if (/^(?:[-!]linguist-generated|linguist-generated=false)$/.test(attribute))
        generated = false;
    }
    if (generated === undefined) continue;
    const anchored = pattern.replace(/\/$/, "").includes("/");
    const glob = anchored ? pattern.replace(/^\//, "") : "**/" + pattern;
    rules.unshift({ glob: new Bun.Glob(glob.endsWith("/") ? glob + "**" : glob), generated });
  }
  return (path) => rules.find((rule) => rule.glob.match(path))?.generated ?? false;
}

const available = { kind: "available" } as const;
function pullActions(facts: PullFacts, context: GitHubAccountContext): ForgePullAction[] {
  const { state, author } = facts.summary;
  const own = author?.id === context.accountId;
  const { push } = context;
  const needsPush = (reason: "locked" | "accountPermission") =>
    push === true
      ? available
      : push === null
        ? ({ kind: "unknown" } as const)
        : ({ kind: "unavailable", reason } as const);
  return [
    { action: "checkout", requires: ["thread.view", "workspace.change"], platform: available },
    {
      action: "comment",
      requires: ["workspace.change"],
      platform: facts.locked ? needsPush("locked") : available,
    },
    {
      action: "review",
      requires: ["workspace.change"],
      platform:
        state !== "open"
          ? { kind: "unavailable", reason: state }
          : own
            ? { kind: "unavailable", reason: "ownPullRequest" }
            : available,
    },
    {
      action: "edit",
      requires: ["workspace.change"],
      platform: own ? available : needsPush("accountPermission"),
    },
  ];
}
/** An address is accepted only as https://HOST/OWNER/NAME/pull/NUMBER, with nothing that could carry a login. */
export function parsePullAddress(text: string) {
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  const match =
    /^\/([A-Za-z0-9][A-Za-z0-9_-]*)\/([A-Za-z0-9._-]+)\/pull\/([1-9][0-9]{0,9})(?:\/.*)?$/.exec(
      url.pathname,
    );
  const [, owner, name, number] = match ?? [];
  if (!owner || !name || !number || /^\.+$/.test(name)) return null;
  return { host: url.hostname.toLowerCase(), owner, name, number: Number(number) };
}

type Stale = Extract<ForgePullPage, { kind: "staleRevision" }>;
type RepositoryChanged = Extract<ForgePullPage, { kind: "repositoryChanged" }>;
type Unavailable = Extract<ForgePullPage, { kind: "unavailable" }>;
const stale = (facts: { headOid: GitObjectId; baseOid: GitObjectId }): Stale => ({
  kind: "staleRevision",
  headOid: facts.headOid,
  baseOid: facts.baseOid,
});
const invalidCursor = { kind: "invalidCursor" } as const;
type Options = {
  accounts: Pick<GitHubAccounts, "withGitHubAccount">;
  /** Raw stored mark rows for the asker and this file, under any head. */
  marks(owner: PrincipalId, file: ForgeFileKey): readonly string[];
  now?: () => number;
};
type Asker = { actor: LocalActor };
type Pinned = { kind: "pinned"; remote: ForgeRemote["name"]; baseOid: GitObjectId };

/** Reads GitHub pull requests for a project under its verified account, pinned to the revision the device shows. */
export class PullReads {
  private readonly cache = new Map<string, { expires: number; bytes: number; value: unknown }>();
  private readonly now: () => number;
  constructor(private readonly options: Options) {
    this.now = options.now ?? Date.now;
  }

  /** Null means the asker may not see the project. */
  private async run<T>(
    scope: Asker & { projectId: ForgePullListRequest["projectId"]; repository?: ForgeRepository },
    read: (context: GitHubAccountContext) => Promise<T>,
  ): Promise<T | RepositoryChanged | Unavailable | null> {
    const result = await this.options.accounts.withGitHubAccount(scope, async (context) => {
      try {
        return await read(context);
      } catch (error) {
        if (error instanceof ForgeReadFailure) return forgeUnavailableView(error.reason);
        throw error;
      }
    });
    switch (result.kind) {
      case "completed":
        return result.value;
      case "notFound":
        return null;
      case "repositoryChanged":
        return { kind: "repositoryChanged", repository: result.repository };
      case "unavailable":
        return forgeUnavailableView(result.reason);
    }
  }
  /** Only a successful view is kept. A refusal or a stale answer is asked again next time. */
  private async cached<T extends { kind: string }>(
    context: GitHubAccountContext,
    key: readonly unknown[],
    refresh: boolean | undefined,
    lifetime: (value: T) => number | null,
    read: () => Promise<T>,
  ): Promise<T> {
    const { accountId, repository } = context;
    const name = JSON.stringify([accountId, repository.host, repository.id, ...key]);
    const now = this.now();
    const hit = this.cache.get(name);
    if (hit && !refresh && hit.expires > now) return hit.value as T;
    this.cache.delete(name);
    const value = await read();
    const ttl = lifetime(value);
    if (ttl !== null) {
      const bytes = JSON.stringify(value).length;
      for (const [other, entry] of this.cache) if (entry.expires <= now) this.cache.delete(other);
      let held = bytes;
      for (const entry of this.cache.values()) held += entry.bytes;
      for (const [oldest, entry] of this.cache) {
        if (this.cache.size < CACHE_ENTRIES && held <= CACHE_BYTES) break;
        this.cache.delete(oldest);
        held -= entry.bytes;
      }
      if (bytes <= CACHE_BYTES) this.cache.set(name, { expires: this.now() + ttl, bytes, value });
    }
    return value;
  }
  /** The pull request must hold the same revision before and after the read, or the read is discarded. */
  private async pinned<T>(
    context: GitHubAccountContext,
    pull: ForgePull,
    headOid: GitObjectId,
    baseOid: GitObjectId | null,
    read: (facts: PullFacts) => Promise<T>,
  ): Promise<T | Stale> {
    const facts = await readPull(context, pull.number);
    const before = facts.summary;
    if (before.headOid !== headOid || (baseOid !== null && before.baseOid !== baseOid))
      return stale(before);
    const value = await read(facts);
    const after = (await readPull(context, pull.number)).summary;
    return after.headOid === before.headOid && after.baseOid === before.baseOid
      ? value
      : stale(after);
  }

  async listPulls({
    actor,
    projectId,
    filter,
    cursor,
    refresh,
  }: Asker & ForgePullListRequest): Promise<ForgePullList | null> {
    const listed = await this.run({ actor, projectId }, async (context) => {
      const { accountId, repository } = context;
      const scope = { accountId, repository, number: 0, part: "list:" + filter, headOid: null };
      let page = 1;
      if (cursor !== null) {
        const position = v.safeParse(pageNumber, decodePullCursor(cursor, scope)?.position);
        if (!position.success) return invalidCursor;
        page = position.output;
      }
      return this.cached<ForgePullList>(
        context,
        ["list", filter, page],
        refresh,
        () => PULL_CACHE_MS.list,
        async () => {
          const { pulls, more } = await listOpenPulls(context, page);
          return {
            kind: "listed",
            accountId,
            readAt: this.now(),
            repository,
            filter,
            pulls: pulls
              .filter((facts) =>
                filter === "authored"
                  ? facts.summary.author?.id === accountId
                  : facts.requestedReviewers.includes(accountId),
              )
              .map((facts) => facts.summary),
            nextCursor: more ? encodePullCursor(scope, null, page + 1) : null,
          };
        },
      );
    });
    if (listed?.kind === "repositoryChanged") throw Error("A listing names no repository");
    return listed;
  }

  async readPull({
    actor,
    projectId,
    locator,
    refresh,
  }: Asker & ForgePullLookupRequest): Promise<ForgePullLookup | null> {
    if (!actor.allows("thread.view", { kind: "project", projectId })) return null;
    const address = locator.kind === "url" ? parsePullAddress(locator.url) : null;
    if (locator.kind === "url" && !address) return { kind: "invalidLocator" };
    const number = address?.number ?? (locator.kind === "number" ? locator.number : 0);
    const found = await this.run({ actor, projectId }, async (context) => {
      const { remote, repository } = context;
      if (address) {
        // The address is compared with the project's own repository before anything is asked about it.
        if (address.host !== repository.host)
          return { kind: "foreignLocator", reason: "host" } as const;
        const sameName =
          address.owner.toLowerCase() === remote.owner.toLowerCase() &&
          address.name.toLowerCase() === remote.repository.toLowerCase();
        if (!sameName) {
          let named: string | null;
          try {
            named = await repositoryId(context, address.owner, address.name);
          } catch (error) {
            if (
              !(error instanceof ForgeReadFailure) ||
              (error.reason !== "notVisible" && error.reason !== "forbidden")
            )
              throw error;
            named = null;
          }
          if (named !== repository.id)
            return { kind: "foreignLocator", reason: "repository" } as const;
        }
      }
      return this.cached<ForgePullLookup>(
        context,
        ["detail", number],
        refresh,
        (value) =>
          value.kind !== "found"
            ? null
            : value.detail.state === "merged"
              ? PULL_CACHE_MS.settled
              : PULL_CACHE_MS.detail,
        async () => {
          const facts = await readPull(context, number);
          return {
            kind: "found",
            accountId: context.accountId,
            readAt: this.now(),
            detail: {
              ...facts.summary,
              body: facts.body,
              locked: facts.locked,
              counts: facts.counts,
              actions: pullActions(facts, context),
            },
          };
        },
      );
    });
    if (found?.kind === "repositoryChanged") throw Error("A lookup names no repository");
    return found;
  }

  /** Confirms the pull request still holds this revision and names the remote that serves it. */
  async pinPull({
    actor,
    projectId,
    pull,
    headOid,
  }: Asker & Omit<ForgePullRevisionRequest, "refresh">): Promise<
    Pinned | Stale | RepositoryChanged | Unavailable | null
  > {
    return this.run({ actor, projectId, repository: pull.repository }, async (context) => {
      const now = (await readPull(context, pull.number)).summary;
      return now.headOid === headOid
        ? ({ kind: "pinned", remote: context.remote.name, baseOid: now.baseOid } as const)
        : stale(now);
    });
  }

  async readPullChecks({
    actor,
    projectId,
    pull,
    headOid,
    refresh,
  }: Asker & ForgePullRevisionRequest): Promise<ForgePullChecks | null> {
    return this.run({ actor, projectId, repository: pull.repository }, (context) =>
      this.cached<ForgePullChecks>(
        context,
        ["checks", pull.number, headOid],
        refresh,
        (value) => (value.kind === "checks" ? PULL_CACHE_MS.checks : null),
        () =>
          this.pinned(context, pull, headOid, null, async () => {
            const { checks, sources } = await readCheckSources(context, headOid);
            const counts = {
              passed: 0,
              failed: 0,
              pending: 0,
              other: 0,
              awaitingApproval: 0,
              placeholders: 0,
            };
            for (const check of checks) {
              if (check.kind === "awaitingApproval") counts.awaitingApproval++;
              else if (check.kind === "placeholder") counts.placeholders++;
              else if (check.kind === "status")
                counts[
                  check.state === "success"
                    ? "passed"
                    : check.state === "pending"
                      ? "pending"
                      : "failed"
                ]++;
              else if (check.status !== "completed") counts.pending++;
              else if (check.conclusion === "success") counts.passed++;
              else if (
                check.conclusion === "failure" ||
                check.conclusion === "timedOut" ||
                check.conclusion === "cancelled" ||
                check.conclusion === "actionRequired"
              )
                counts.failed++;
              else counts.other++;
            }
            return {
              kind: "checks",
              accountId: context.accountId,
              readAt: this.now(),
              pull,
              headOid,
              checks,
              counts,
              sources,
            };
          }),
      ),
    );
  }

  async readPullPage({
    actor,
    projectId,
    pull,
    headOid,
    part,
    cursor,
    refresh,
  }: Asker & ForgePullPageRequest): Promise<ForgePullPage | null> {
    return this.run({ actor, projectId, repository: pull.repository }, async (context) => {
      const { accountId, repository } = context;
      const scope = { accountId, repository, number: pull.number, part, headOid };
      const bound = cursor === null ? null : decodePullCursor(cursor, scope);
      if (cursor === null ? part === "reviewThread" : !bound?.baseOid) return invalidCursor;
      const position = bound?.position ?? null;
      const numbered = v.safeParse(pageNumber, position ?? 2);
      const named = v.safeParse(v.nullable(v.pipe(v.string(), v.minLength(1))), position);
      const one = v.safeParse(threadPosition, position);
      if (!(part === "reviewThread" ? one : part === "reviewThreads" ? named : numbered).success)
        return invalidCursor;
      const page = position === null ? 1 : numbered.success ? numbered.output : 1;
      return this.cached<ForgePullPage>(
        context,
        ["page", pull.number, headOid, part, bound?.baseOid ?? null, position],
        refresh,
        (value) =>
          value.kind === "staleRevision" ||
          value.kind === "invalidCursor" ||
          value.kind === "repositoryChanged" ||
          value.kind === "unavailable"
            ? null
            : PULL_CACHE_MS.page,
        () =>
          this.pinned(
            context,
            pull,
            headOid,
            bound?.baseOid ?? null,
            async (facts): Promise<ForgePullPage> => {
              const { baseOid } = facts.summary;
              const origin = { accountId, readAt: this.now(), pull, headOid, baseOid };
              const next = (more: boolean) =>
                more ? encodePullCursor(scope, baseOid, page + 1) : null;
              const shown = (read: ThreadRead): ForgeReviewThread => {
                const { older, ...thread } = read;
                return {
                  ...thread,
                  comments: thread.comments.map((comment) => ({
                    ...comment,
                    body: readForgeReviewBody(comment.body).body,
                  })),
                  olderCursor:
                    older === null
                      ? null
                      : encodePullCursor({ ...scope, part: "reviewThread" }, baseOid, {
                          thread: read.id,
                          before: older,
                        }),
                };
              };
              switch (part) {
                case "commits": {
                  const { commits, more } = await readCommits(context, pull.number, page);
                  return { kind: "commits", ...origin, commits, nextCursor: next(more) };
                }
                case "comments": {
                  const { comments, more } = await readComments(context, pull.number, page);
                  return {
                    kind: "comments",
                    ...origin,
                    // The marker line a review command ends its text with is not the user's text.
                    comments: comments.map((comment) => ({
                      ...comment,
                      body: readForgeReviewBody(comment.body).body,
                    })),
                    commentsTruncated: more,
                    nextCursor: next(more),
                  };
                }
                case "reviewThreads": {
                  const read = await readReviewThreads(
                    context,
                    pull.number,
                    named.success ? named.output : null,
                  );
                  if (read.revision.headOid !== headOid || read.revision.baseOid !== baseOid)
                    return stale(read.revision);
                  return {
                    kind: "reviewThreads",
                    ...origin,
                    threads: read.threads.map(shown),
                    commentsTruncated:
                      read.more || read.threads.some((thread) => thread.commentsTruncated),
                    nextCursor:
                      read.next === null ? null : encodePullCursor(scope, baseOid, read.next),
                  };
                }
                case "reviewThread": {
                  if (!one.success) return invalidCursor;
                  const read = await readReviewThread(
                    context,
                    one.output.thread,
                    one.output.before,
                  );
                  if (!read || read.revision.number !== pull.number) return invalidCursor;
                  if (read.revision.headOid !== headOid || read.revision.baseOid !== baseOid)
                    return stale(read.revision);
                  return { kind: "reviewThread", ...origin, thread: shown(read.thread) };
                }
                case "files": {
                  const { files, more } = await readFiles(context, pull.number, page);
                  const generated = await this.generated(context, headOid);
                  let room = PULL_PATCH_PAGE_BYTES;
                  let truncated = false;
                  const changes = files.map((file): ForgePullFileChange => {
                    const { path, patch: text, ...change } = file;
                    let patch: ForgePullFileChange["patch"];
                    if (text === null) {
                      patch = { kind: "unavailable" };
                      truncated ||= change.additions !== 0 || change.deletions !== 0;
                    } else if (Buffer.byteLength(text) > room) {
                      patch = { kind: "omitted" };
                      truncated = true;
                    } else {
                      room -= Buffer.byteLength(text);
                      patch = { kind: "text", text };
                    }
                    return {
                      key: { accountId, pull, headOid, path },
                      ...change,
                      category: classifyPullFile(path, generated(path)),
                      patch,
                    };
                  });
                  return {
                    kind: "files",
                    ...origin,
                    files: changes,
                    truncated,
                    nextCursor: next(more),
                  };
                }
              }
            },
          ),
      );
    });
  }
  /** The head's own root `.gitattributes` is the only generated-file marking accepted as verified. */
  private async generated(context: GitHubAccountContext, headOid: GitObjectId) {
    const rules = await this.cached<{ kind: "rules"; text: string } | { kind: "unknown" }>(
      context,
      ["attributes", headOid],
      false,
      (value) => (value.kind === "rules" ? PULL_CACHE_MS.settled : null),
      async () => {
        const answer = await readFileAnswer(context, headOid, ".gitattributes");
        if (answer.kind === "deleted") return { kind: "rules", text: "" };
        if (answer.kind !== "blob" || !answer.file) return { kind: "unknown" };
        if (answer.size !== null && answer.size > FORGE_PULL_FILE_LIMIT_BYTES)
          return { kind: "unknown" };
        const bytes = await readBlob(context, answer.oid);
        return bytes ? { kind: "rules", text: bytes.toString("utf8") } : { kind: "unknown" };
      },
    );
    return rules.kind === "rules" ? generatedPaths(rules.text) : () => false;
  }

  /** The driver every pinned file read goes through. It never substitutes the pull request's newest head. */
  driver(context: GitHubAccountContext): Pick<ForgeDriver, "readFile"> {
    return {
      readFile: async (file) => {
        const answer = await readFileAnswer(context, file.headOid, file.path);
        return answer.kind === "blob"
          ? { kind: "blob", oid: answer.oid, mode: answer.mode }
          : answer;
      },
    };
  }
  private async side(
    context: GitHubAccountContext,
    commit: GitObjectId,
    path: string,
    refresh: boolean | undefined,
  ) {
    return this.cached<{ kind: "side"; side: ForgePullFileSide }>(
      context,
      ["side", commit, path],
      refresh,
      (value) => (value.side.value.kind === "noAnswer" ? null : PULL_CACHE_MS.settled),
      async () => {
        const answer = await readFileAnswer(context, commit, path);
        const unavailable = (reason: "deleted" | "noAnswer" | "tooLarge" | "notFile") =>
          ({ kind: "unavailable", reason }) as const;
        if (answer.kind !== "blob")
          return {
            kind: "side",
            side: { commit, path, value: answer, content: unavailable(answer.kind) },
          };
        const value = { kind: "blob", oid: answer.oid, mode: answer.mode } as const;
        let content: ForgePullFileSide["content"];
        if (!answer.file) content = unavailable("notFile");
        else if (answer.size !== null && answer.size > FORGE_PULL_FILE_LIMIT_BYTES)
          content = unavailable("tooLarge");
        else {
          const bytes = await readBlob(context, answer.oid);
          content = bytes
            ? { kind: "bytes", base64: bytes.toString("base64"), size: bytes.length }
            : unavailable("noAnswer");
        }
        return { kind: "side", side: { commit, path, value, content } };
      },
    );
  }
  /** Expands one listed file at the exact key the device shows, with the base side when asked. */
  async readPullFile({
    actor,
    owner = actor.id,
    projectId,
    file,
    left,
    refresh,
  }: Asker & {
    /** Whose marks are shown. Marks belong to the person, whichever device saved them. */
    owner?: PrincipalId;
  } & ForgePullFileRequest): Promise<ForgePullFile | null> {
    return this.run({ actor, projectId, repository: file.pull.repository }, async (context) => {
      const { accountId } = context;
      if (file.accountId !== accountId) return { kind: "accountChanged", accountId } as const;
      const right = (await this.side(context, file.headOid, file.path, refresh)).side;
      const base = left ? (await this.side(context, left.baseOid, left.path, refresh)).side : null;
      return {
        kind: "read",
        accountId,
        readAt: this.now(),
        key: file,
        right,
        left: base,
        ...storedMark(owner, file, this.options.marks(owner, file)),
      } as const;
    });
  }
}

function sameKey(a: ForgeFileKey, b: Omit<ForgeFileKey, "headOid"> & { headOid?: string }) {
  return (
    a.accountId === b.accountId &&
    a.path === b.path &&
    a.pull.number === b.pull.number &&
    sameForgeRepository(a.pull.repository, b.pull.repository)
  );
}
/**
 * The mark shown for a key is the row saved under that exact key. A valid row without a head
 * only reports that older evidence exists. It is never attached to the head being shown.
 */
export function storedMark(
  owner: PrincipalId,
  file: ForgeFileKey,
  rows: readonly string[],
): {
  mark: ForgeReadMark;
  markVersion: ObjectVersion;
  legacy: Extract<ForgePullFile, { kind: "read" }>["legacy"];
} {
  let mark: ForgeReadMark = { kind: "unmarked" };
  let markVersion = "0" as ObjectVersion;
  let legacy: "none" | "noBaseline" | "invalid" = "none";
  for (const data of rows) {
    let raw: unknown;
    try {
      raw = JSON.parse(data);
    } catch {
      legacy = "invalid";
      continue;
    }
    const stored = readStoredForgeMark(raw);
    if (stored.kind === "invalid") legacy = "invalid";
    else if (stored.kind === "noBaseline") {
      if (stored.legacy.owner !== owner || !sameKey(file, stored.legacy.file)) legacy = "invalid";
      else if (legacy === "none") legacy = "noBaseline";
    } else if (stored.row.owner !== owner || !sameKey(file, stored.row.file)) legacy = "invalid";
    else if (stored.row.file.headOid === file.headOid) {
      mark = stored.row.mark;
      markVersion = stored.row.version;
    }
  }
  return { mark, markVersion, legacy };
}

import * as v from "valibot";
import {
  canonicalJson,
  ForgeIssueKeySchema,
  ForgeRepositorySchema,
  ProjectIdSchema,
  REQUEST_METHODS,
  ThreadIdSchema,
  type CommandId,
  type CommandReceipt,
  type ForgeIssue,
  type ForgeIssueKey,
  type ForgeIssueRead,
  type ForgeIssueSearchPage,
  type ForgeIssueSearchRequest,
  type ForgeIssueSourceError,
  type ForgeRepository,
  type ForgeUnavailableReason,
  type IssueThreadPage,
  type ProjectId,
  type ThreadId,
  type ThreadIssuePage,
  type ThreadIssueTarget,
} from "@kraka/protocol";
import { checkCommand, recordCommand, reject, type LocalActor } from "../store/command-receipts";
import { readProject, readThread, type FirstSendStore } from "../store/first-send-store";
import { sameForgeRepository } from "./forge";
import type { GitHubAccountRead, GitHubAccounts, GitHubResponse } from "./forge-account";
import {
  IssueReadFailure,
  listIssues,
  readIssueContent,
  readIssueDiscussion,
  readIssuePulls,
  readIssueRepository,
  type IssueFilters,
  type IssueReader,
} from "./forge-issue-github";
import {
  issueWriteEligibility,
  linkThreadIssue,
  readIssueThreadLinks,
  readThreadIssueLink,
  readThreadIssueLinks,
  unlinkThreadIssue,
} from "./forge-issue-links";

export const THREAD_ISSUE_PAGE_SIZE = 10;
export const ISSUE_THREAD_PAGE_SIZE = 50;
const SOURCE_READS_AT_ONCE = 4;

const SearchCursor = v.strictObject({
  kind: v.literal("search"),
  query: v.string(),
  projectId: ProjectIdSchema,
  repository: v.nullable(ForgeRepositorySchema),
  page: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
});
const ThreadCursor = v.strictObject({
  kind: v.literal("threadIssues"),
  threadId: ThreadIdSchema,
  linkedAt: v.number(),
  issue: ForgeIssueKeySchema,
});
const IssueCursor = v.strictObject({
  kind: v.literal("issueThreads"),
  issue: ForgeIssueKeySchema,
  activityAt: v.number(),
  threadId: ThreadIdSchema,
});
const Cursor = v.variant("kind", [SearchCursor, ThreadCursor, IssueCursor]);
type Cursor = v.InferOutput<typeof Cursor>;
const encode = (cursor: Cursor) => Buffer.from(JSON.stringify(cursor)).toString("base64url");
function decode<K extends Cursor["kind"]>(text: string, kind: K) {
  try {
    const cursor = v.parse(Cursor, JSON.parse(Buffer.from(text, "base64url").toString("utf8")));
    return cursor.kind === kind ? (cursor as Extract<Cursor, { kind: K }>) : null;
  } catch {
    return null;
  }
}
const issuePlace = (issue: ForgeIssueKey) =>
  [issue.repository.host, issue.repository.id, issue.number] as const;
function compareIssues(a: ForgeIssueKey, b: ForgeIssueKey) {
  const [hostA, repositoryA, numberA] = issuePlace(a);
  const [hostB, repositoryB, numberB] = issuePlace(b);
  if (hostA !== hostB) return hostA < hostB ? -1 : 1;
  if (repositoryA !== repositoryB) return repositoryA < repositoryB ? -1 : 1;
  return numberA - numberB;
}
const sameIssue = (a: ForgeIssueKey, b: ForgeIssueKey) =>
  a.number === b.number && sameForgeRepository(a.repository, b.repository);
const unavailable = (reason: ForgeUnavailableReason) => ({ kind: "unavailable", reason }) as const;

type Account = { accountId: string; repository: ForgeRepository };
type Options = {
  store: FirstSendStore;
  accounts: Pick<GitHubAccounts, "withGitHubAccount">;
  /** The GraphQL address of a configured host, on the same origin as its REST root. */
  graphqlUrl(host: string): string | null;
  now?: () => number;
};
type Caller = { actor: LocalActor };

/** Issue reads go to GitHub under the project's account. Links live only in this environment. */
export class IssueService {
  private readonly now: () => number;
  constructor(private readonly options: Options) {
    this.now = options.now ?? Date.now;
  }

  /** Borrows the project's account for one read. A failed platform call becomes a typed reason. */
  private async under<T>(
    scope: Caller & { projectId: ProjectId; repository?: ForgeRepository },
    read: (reader: IssueReader, account: Account) => Promise<T>,
  ): Promise<GitHubAccountRead<T>> {
    const done = await this.options.accounts.withGitHubAccount(scope, async (context) => {
      const address = this.options.graphqlUrl(context.repository.host);
      const reader: IssueReader = {
        request: context.request,
        graphql: async (body): Promise<GitHubResponse> =>
          address === null
            ? { kind: "failed", reason: "unexpectedResponse" }
            : context.request({ path: address, method: "POST", body }),
      };
      try {
        return { read: await read(reader, context) };
      } catch (error) {
        if (error instanceof IssueReadFailure) return { failed: error.reason };
        throw error;
      }
    });
    if (done.kind !== "completed") return done;
    return "failed" in done.value
      ? unavailable(done.value.failed)
      : { kind: "completed", value: done.value.read };
  }

  private viewableProjects(actor: LocalActor) {
    return this.options.store.db
      .query<{ id: string }, [string]>("SELECT id FROM projects WHERE environment=? ORDER BY rowid")
      .all(this.options.store.writer.environmentId)
      .map((row) => v.parse(ProjectIdSchema, row.id))
      .filter((projectId) => actor.allows("thread.view", { kind: "project", projectId }));
  }

  /**
   * One page per project. The project list and filters are fixed by the first page: every cursor
   * carries their digest, and a cursor from another query is refused for its own project only.
   */
  async searchIssues(input: Caller & ForgeIssueSearchRequest): Promise<ForgeIssueSearchPage> {
    const { actor } = input;
    const projects = [...new Set(input.projects ?? this.viewableProjects(actor))];
    const filters: IssueFilters = {
      state: input.state,
      assignee: input.assignee,
      text: input.text?.trim() || null,
    };
    const query = new Bun.CryptoHasher("sha256")
      .update(canonicalJson({ projects, ...filters }))
      .digest("base64url");
    const continued = new Map(input.cursors.map((source) => [source.projectId, source.cursor]));
    const page: ForgeIssueSearchPage = { projects, entries: [], nextCursors: [], errors: [] };
    for (const projectId of continued.keys())
      if (!projects.includes(projectId))
        page.errors.push({ projectId, reason: "invalidCursor", cursor: null });
    const sources = continued.size ? projects.filter((id) => continued.has(id)) : projects;
    const results = new Array<Awaited<ReturnType<IssueService["searchProject"]>>>(sources.length);
    let taken = 0;
    const worker = async () => {
      for (let at = taken++; at < sources.length; at = taken++) {
        const projectId = sources[at];
        if (projectId !== undefined)
          results[at] = await this.searchProject(
            actor,
            projectId,
            filters,
            query,
            continued.get(projectId),
          );
      }
    };
    await Promise.all(Array.from({ length: SOURCE_READS_AT_ONCE }, worker));
    for (const [at, result] of results.entries()) {
      const projectId = sources[at];
      if (!result || projectId === undefined) continue;
      if ("reason" in result) page.errors.push(result);
      else {
        for (const issue of result.issues) page.entries.push({ projectId, issue });
        if (result.next !== null) page.nextCursors.push({ projectId, cursor: result.next });
      }
    }
    return page;
  }

  private async searchProject(
    actor: LocalActor,
    projectId: ProjectId,
    filters: IssueFilters,
    query: string,
    cursor: string | undefined,
  ): Promise<ForgeIssueSourceError | { issues: ForgeIssue[]; next: string | null }> {
    const fail = (
      reason: ForgeIssueSourceError["reason"],
      retry: string | null,
    ): ForgeIssueSourceError => ({ projectId, reason, cursor: retry });
    const start = cursor === undefined ? null : decode(cursor, "search");
    if (cursor !== undefined && (!start || start.query !== query || start.projectId !== projectId))
      return fail("invalidCursor", null);
    const at = { kind: "search", query, projectId, page: start?.page ?? 1 } as const;
    const pinned = start?.repository ?? null;
    const retry = encode({ ...at, repository: pinned });
    const read = await this.under(
      { actor, projectId, ...(pinned ? { repository: pinned } : {}) },
      async (reader, account) => ({
        repository: account.repository,
        ...(await listIssues(reader, account.repository, filters, at.page, this.now)),
      }),
    );
    // A page from another repository cannot continue this listing. The query starts again.
    if (read.kind === "repositoryChanged") return fail("repositoryChanged", null);
    if (read.kind === "notFound") return fail("notFound", retry);
    if (read.kind === "unavailable") return fail(read.reason, retry);
    const { issues, more, repository } = read.value;
    return { issues, next: more ? encode({ ...at, repository, page: at.page + 1 }) : null };
  }

  /**
   * Current content of one issue, read through a project on the same host. Null hides a project the
   * caller cannot view. An issue on another host cannot be read with this project's login.
   */
  async readIssue(
    input: Caller & { projectId: ProjectId; issue: ForgeIssueKey },
  ): Promise<ForgeIssueRead | "crossRepository" | null> {
    const { actor, projectId, issue } = input;
    const read = await this.under({ actor, projectId }, async (reader, account) => {
      if (
        account.repository.platform !== issue.repository.platform ||
        account.repository.host !== issue.repository.host
      )
        return "crossRepository" as const;
      const content = await readIssueContent(reader, issue, this.now);
      if (content.kind === "pullRequest") return content;
      const [target, discussion, pulls] = await Promise.all([
        readIssueRepository(reader, issue.repository),
        readIssueDiscussion(reader, issue),
        readIssuePulls(reader, issue, content.issue.repositoryName),
      ]);
      const verdict = issueWriteEligibility({
        actor,
        projectId,
        bound: account.repository,
        target: issue.repository,
        role: target.role,
        intent: "edit",
      });
      return {
        kind: "issue",
        detail: {
          projectId,
          issue: content.issue,
          body: content.body,
          discussion,
          pulls,
          viewer: { accountId: account.accountId, role: target.role },
          writable: verdict.kind === "eligible",
          readOnly: verdict.kind === "eligible" ? null : verdict.reason,
        },
      } as const;
    });
    if (read.kind === "notFound") return null;
    if (read.kind === "unavailable") return read;
    return read.kind === "repositoryChanged" ? unavailable("notVisible") : read.value;
  }

  /** The thread's stored links, each beside the issue as the platform shows it now. */
  async readThreadIssues(
    input: Caller & { threadId: ThreadId; cursor: string | null },
  ): Promise<ThreadIssuePage | "cursorExpired" | null> {
    const { actor, threadId } = input;
    const { db } = this.options.store;
    if (!actor.allows("thread.view", { kind: "thread", threadId })) return null;
    const thread = readThread(db, threadId);
    if (!thread) return null;
    const after = input.cursor === null ? null : decode(input.cursor, "threadIssues");
    if (input.cursor !== null && after?.threadId !== threadId) return "cursorExpired";
    const rest = readThreadIssueLinks(db, threadId).filter(
      (link) =>
        !after ||
        link.linkedAt > after.linkedAt ||
        (link.linkedAt === after.linkedAt && compareIssues(link.issue, after.issue) > 0),
    );
    const links = rest.slice(0, THREAD_ISSUE_PAGE_SIZE);
    const last = links.at(-1);
    const next =
      last && rest.length > links.length
        ? encode({ kind: "threadIssues", threadId, linkedAt: last.linkedAt, issue: last.issue })
        : null;
    if (!links.length) return { threadId, links: [], next };
    const read = await this.under({ actor, projectId: thread.projectId }, (reader, account) =>
      Promise.all(
        links.map(async (link) => {
          if (link.issue.repository.host !== account.repository.host)
            return unavailable("notVisible");
          try {
            const content = await readIssueContent(reader, link.issue, this.now);
            return content.kind === "issue"
              ? ({ kind: "issue", issue: content.issue } as const)
              : content;
          } catch (error) {
            if (error instanceof IssueReadFailure) return unavailable(error.reason);
            throw error;
          }
        }),
      ),
    );
    const missing = unavailable(read.kind === "unavailable" ? read.reason : "notVisible");
    return {
      threadId,
      links: links.map((link, at) => ({
        link,
        current: read.kind === "completed" ? (read.value[at] ?? missing) : missing,
      })),
      next,
    };
  }

  /** Threads linked to the issue that this caller can view, most recently active first. */
  readIssueThreads(
    input: Caller & { projectId: ProjectId; issue: ForgeIssueKey; cursor: string | null },
  ): IssueThreadPage | "cursorExpired" | null {
    const { actor, projectId, issue } = input;
    const { db, writer } = this.options.store;
    if (
      !actor.allows("thread.view", { kind: "project", projectId }) ||
      readProject(db, projectId)?.environmentId !== writer.environmentId
    )
      return null;
    const after = input.cursor === null ? null : decode(input.cursor, "issueThreads");
    if (input.cursor !== null && (!after || !sameIssue(after.issue, issue))) return "cursorExpired";
    const activity = db.query<{ activity_at: number }, [string]>(
      "SELECT activity_at FROM list_sources WHERE source=?",
    );
    const rows = readIssueThreadLinks(db, issue)
      .flatMap((link) => {
        const thread = readThread(db, link.threadId);
        const lastActivityAt = activity.get(link.threadId)?.activity_at ?? link.linkedAt;
        return thread ? [{ link, thread, lastActivityAt }] : [];
      })
      .sort((a, b) => b.lastActivityAt - a.lastActivityAt || (a.thread.id < b.thread.id ? -1 : 1));
    const links: IssueThreadPage["links"] = [];
    let next: string | null = null;
    for (const row of rows) {
      if (
        after &&
        (row.lastActivityAt > after.activityAt ||
          (row.lastActivityAt === after.activityAt && row.thread.id <= after.threadId))
      )
        continue;
      // View rights are resolved again for every thread on every page.
      if (!actor.allows("thread.view", { kind: "thread", threadId: row.thread.id })) continue;
      if (links.length === ISSUE_THREAD_PAGE_SIZE) {
        const last = links[links.length - 1];
        if (last)
          next = encode({
            kind: "issueThreads",
            issue,
            activityAt: last.lastActivityAt,
            threadId: last.thread.id,
          });
        break;
      }
      links.push(row);
    }
    return { issue, links, next };
  }

  /**
   * Links the issue once. The title and source are read from GitHub under the thread's project, never
   * taken from the device. The row and the command's receipt commit together.
   */
  async linkIssue(input: Caller & { commandId: CommandId } & ThreadIssueTarget) {
    const { actor, commandId, threadId, issue } = input;
    const { db } = this.options.store;
    const context = { actor, commandId, transaction: this.options.store };
    const target = { kind: "thread", threadId } as const;
    const payload: ThreadIssueTarget = { threadId, issue };
    const operation = REQUEST_METHODS.linkForgeIssue;
    const earlier = checkCommand(context, operation, payload, target).receipt;
    if (earlier) return earlier;
    const thread = readThread(db, threadId);
    if (!thread) return reject(commandId, "notFound");
    const outcome = (result: Extract<CommandReceipt, { kind: "accepted" }>["result"]) =>
      ({ kind: "accepted", commandId, result }) satisfies CommandReceipt;
    let seen: ForgeIssue | null = null;
    if (!readThreadIssueLink(db, threadId, issue)) {
      const read = await this.under(
        { actor, projectId: thread.projectId },
        async (reader, account) =>
          account.repository.platform !== issue.repository.platform ||
          account.repository.host !== issue.repository.host
            ? ("crossRepository" as const)
            : readIssueContent(reader, issue, this.now),
      );
      if (read.kind === "notFound") return reject(commandId, "notFound");
      // Nothing was linked. No receipt is stored, so the same command may be sent again.
      if (read.kind !== "completed")
        return outcome({
          kind: "forgeIssueLink",
          outcome: unavailable(read.kind === "unavailable" ? read.reason : "notVisible"),
        });
      if (read.value === "crossRepository")
        return {
          kind: "rejected",
          commandId,
          failure: { kind: "crossRepository" },
        } satisfies CommandReceipt;
      if (read.value.kind === "pullRequest")
        return outcome({ kind: "forgeIssueLink", outcome: read.value });
      seen = read.value.issue;
    }
    return recordCommand(context, operation, payload, target, () => {
      if (!readThread(db, threadId)) return reject(commandId, "notFound");
      // A link another command made meanwhile is the link. Its title and time stay.
      const kept = readThreadIssueLink(db, threadId, issue);
      if (!kept && !seen) return reject(commandId, "invalidState");
      const link =
        kept ??
        linkThreadIssue(db, {
          threadId,
          issue,
          projectId: thread.projectId,
          repositoryName: seen ? seen.repositoryName : "",
          title: seen ? seen.title : "",
          url: seen ? seen.url : "",
          linkedAt: this.now(),
          commandId,
        });
      return { kind: "forgeIssueLink", outcome: { kind: "linked", link } };
    });
  }

  /** Removes the link row and nothing on the platform. Removing an absent link succeeds. */
  unlinkIssue(input: Caller & { commandId: CommandId } & ThreadIssueTarget) {
    const { actor, commandId, threadId, issue } = input;
    const { db } = this.options.store;
    const payload: ThreadIssueTarget = { threadId, issue };
    return recordCommand(
      { actor, commandId, transaction: this.options.store },
      REQUEST_METHODS.unlinkForgeIssue,
      payload,
      { kind: "thread", threadId },
      () => {
        if (!readThread(db, threadId)) return reject(commandId, "notFound");
        unlinkThreadIssue(db, threadId, issue);
        return { kind: "forgeIssueUnlinked", target: payload };
      },
    );
  }
}

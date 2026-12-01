import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import {
  CommandIdSchema,
  HostInstanceIdSchema,
  PrincipalIdSchema,
  ProjectIdSchema,
  REQUEST_METHODS,
  type AuthorizationTarget,
  type CommandReceipt,
  type ForgeIssueKey,
  type ForgeIssueSearchRequest,
  type ForgeRepository,
  type ForgeUnavailableReason,
  type PermissionItem,
  type ProjectId,
  type RequestResult,
  type ThreadId,
} from "@kraka/protocol";
import {
  directRequest,
  issuePeer,
  type PeerIssue,
  type PeerRepository,
} from "../../../../tools/fixtures/shared/forge-issue-peer";
import { removeFixtureState } from "../../../../tools/fixtures/shared/replay-process";
import type { LocalActor } from "../store/command-receipts";
import { acceptFirstInput } from "../thread/thread-commands";
import { registerProject } from "../project/project-register-command";
import { readReceipt, readThread } from "../store/store";
import { openStore } from "../store-features/composition";
import { sameForgeRepository } from "./forge";
import type { GitHubAccounts } from "./forge-account";
import { guardIssueWrite, issueWriteEligibility } from "./forge-issue-links";
import { IssueService, THREAD_ISSUE_PAGE_SIZE } from "./forge-issues";
import { openWriter } from "../store/writer";

const host = "one.example";
const command = () => v.parse(CommandIdSchema, crypto.randomUUID());
const repository = (id: number): ForgeRepository => ({ platform: "github", host, id: String(id) });
const key = (id: number, number: number): ForgeIssueKey => ({ repository: repository(id), number });
const row = (number: number, title: string, extra: Partial<PeerIssue> = {}): PeerIssue => ({
  number,
  title,
  body: "Body of " + title,
  state: "open",
  author: "bob",
  assignees: ["alice"],
  ...extra,
});
function accepted<K extends RequestResult["kind"]>(receipt: CommandReceipt, kind: K) {
  if (receipt.kind !== "accepted" || receipt.result.kind !== kind)
    throw Error(`Expected ${kind}, got ${JSON.stringify(receipt)}`);
  return receipt.result as Extract<RequestResult, { kind: K }>;
}

type Binding = ForgeRepository | { unavailable: ForgeUnavailableReason };
async function scenario(
  repositories: PeerRepository[],
  run: (f: Awaited<ReturnType<typeof open>>) => Promise<void>,
) {
  const dir = mkdtempSync(join(tmpdir(), "kraka-issues-"));
  try {
    const f = await open(dir, repositories);
    try {
      await run(f);
    } finally {
      f.store.db.close(true);
      f.lock.close();
    }
  } finally {
    await removeFixtureState(dir);
  }
}
async function open(dir: string, repositories: PeerRepository[]) {
  const lock = await openWriter(
    dir,
    v.parse(HostInstanceIdSchema, crypto.randomUUID()),
    performance.now() + 1000,
  );
  if (lock.kind !== "writer") throw Error(lock.kind);
  const store = openStore(lock.lease);
  const denied = new Set<string>();
  const place = (target: AuthorizationTarget) =>
    target.kind === "thread" ? target.threadId : target.kind === "project" ? target.projectId : "";
  /** Refusals are named as `right@object`, so one test can take a single right away. */
  const actor: LocalActor = {
    id: v.parse(PrincipalIdSchema, "owner"),
    environmentId: lock.lease.environmentId,
    allows: (right: PermissionItem, target) => !denied.has(right + "@" + place(target)),
  };
  const bindings = new Map<ProjectId, Binding>();
  const calls: { host: string; path: string; method: string }[] = [];
  const peer = issuePeer({ host, origin: () => "https://" + host, repositories });
  const request = directRequest(host, peer.routes, calls);
  const accounts: Pick<GitHubAccounts, "withGitHubAccount"> = {
    async withGitHubAccount(scope, read) {
      const bound = bindings.get(scope.projectId);
      if (
        !bound ||
        !scope.actor.allows("thread.view", { kind: "project", projectId: scope.projectId })
      )
        return { kind: "notFound" };
      if ("unavailable" in bound) return { kind: "unavailable", reason: bound.unavailable };
      if (scope.repository && !sameForgeRepository(scope.repository, bound))
        return { kind: "repositoryChanged", repository: bound };
      return {
        kind: "completed",
        value: await read({
          accountId: "10",
          login: "owner",
          repository: bound,
          remote: { name: "origin", host: bound.host, owner: "kraka", repository: "issues" },
          push: null,
          request,
        }),
      };
    },
  };
  let clock = 1_000;
  const issues = new IssueService({
    store,
    accounts,
    graphqlUrl: () => `https://${host}/graphql`,
    now: () => clock++,
  });
  return {
    store,
    lock,
    actor,
    denied,
    bindings,
    calls,
    peer,
    issues,
    project(name: string, bound: Binding) {
      const path = join(dir, name);
      mkdirSync(path);
      const receipt = registerProject({
        transaction: store,
        actor,
        commandId: command(),
        environmentId: actor.environmentId,
        realPath: path,
      });
      const { project } = accepted(receipt, "projectRegistered");
      bindings.set(project.id, bound);
      return project.id;
    },
    thread(projectId: ProjectId): ThreadId {
      const receipt = acceptFirstInput({
        transaction: store,
        verifiedActor: actor,
        commandId: command(),
        threadStart: v.parse(REQUEST_METHODS.startThread.schema.entries.payload, {
          projectId,
          worktreeId: null,
          content: { text: "work on it", references: [], attachments: [] },
        }),
      });
      return accepted(receipt, "threadStarted").threadId;
    },
    mutations: () => calls.filter((c) => c.method !== "GET" && c.path !== "/graphql"),
  };
}
const search: Omit<ForgeIssueSearchRequest, "projects"> = {
  state: "open",
  assignee: "alice",
  text: null,
  cursors: [],
};

test("one project failure preserves other issue results", { timeout: 30000 }, () =>
  scenario(
    [
      {
        id: 101,
        owner: "team",
        name: "alpha",
        issues: [
          row(1, "Alpha needle first"),
          row(2, "Alpha pull request", { pullRequest: true }),
          row(3, "Alpha needle second"),
          row(4, "Alpha needle closed", { state: "closed" }),
          row(5, "Alpha needle for carol", { assignees: ["carol"] }),
          row(6, "Alpha haystack"),
        ],
      },
      { id: 202, owner: "team", name: "beta", issues: [row(7, "Beta needle")] },
      { id: 303, owner: "team", name: "other", issues: [row(8, "Other needle")] },
    ],
    async (f) => {
      const a = f.project("a", repository(101));
      const b = f.project("b", repository(202));
      const hidden = f.project("hidden", repository(303));
      f.denied.add("thread.view@" + hidden);
      const titles = (page: Awaited<ReturnType<IssueService["searchIssues"]>>) =>
        page.entries.map((entry) => [entry.projectId, entry.issue.title]);

      // Listing by state and assignee reads each repository by its permanent ID.
      const first = await f.issues.searchIssues({ actor: f.actor, projects: null, ...search });
      expect(first.projects).toEqual([a, b]);
      expect(titles(first)).toEqual([
        [a, "Alpha needle first"],
        [b, "Beta needle"],
      ]);
      expect(first.entries[0]?.issue.key).toEqual(key(101, 1));
      expect(first.entries[0]?.issue.repositoryName).toBe("team/alpha");
      expect(first.errors).toEqual([]);
      expect(first.nextCursors.map((source) => source.projectId)).toEqual([a]);
      expect(f.calls.some((call) => call.path.startsWith("/repositories/303"))).toBe(false);

      // The second page of A holds only a pull request. It is not an issue, and more follow.
      const second = await f.issues.searchIssues({
        actor: f.actor,
        ...search,
        projects: first.projects,
        cursors: first.nextCursors,
      });
      expect(second.entries).toEqual([]);
      const third = await f.issues.searchIssues({
        actor: f.actor,
        ...search,
        projects: first.projects,
        cursors: second.nextCursors,
      });
      expect(titles(third)).toEqual([[a, "Alpha needle second"]]);

      // B fails. A's page is still returned and B is named with a reason and a cursor to repeat.
      const beta = f.peer.repositories[1];
      if (!beta) throw Error("Missing repository");
      beta.failure = 503;
      const partial = await f.issues.searchIssues({ actor: f.actor, projects: null, ...search });
      expect(titles(partial)).toEqual([[a, "Alpha needle first"]]);
      expect(partial.errors).toEqual([
        { projectId: b, reason: "unreachable", cursor: expect.any(String) },
      ]);
      expect(partial.nextCursors.map((source) => source.projectId)).toEqual([a]);
      beta.failure = null;
      const retried = await f.issues.searchIssues({
        actor: f.actor,
        ...search,
        projects: partial.projects,
        cursors: partial.errors.flatMap(({ projectId, cursor }) =>
          cursor === null ? [] : [{ projectId, cursor }],
        ),
      });
      expect(titles(retried)).toEqual([[b, "Beta needle"]]);
      expect(retried.errors).toEqual([]);

      // A cursor belongs to the filters and projects it was issued for.
      const changed = await f.issues.searchIssues({
        actor: f.actor,
        ...search,
        state: "all",
        projects: first.projects,
        cursors: first.nextCursors,
      });
      expect(changed).toEqual({
        projects: [a, b],
        entries: [],
        nextCursors: [],
        errors: [{ projectId: a, reason: "invalidCursor", cursor: null }],
      });

      // A source the account cannot use, an unknown project and a hidden one stay typed errors.
      f.bindings.set(b, { unavailable: "loginExpired" });
      const unknown = v.parse(ProjectIdSchema, "missing");
      const mixed = await f.issues.searchIssues({
        actor: f.actor,
        ...search,
        projects: [a, b, unknown, hidden],
      });
      expect(titles(mixed)).toEqual([[a, "Alpha needle first"]]);
      expect(mixed.errors.map((error) => [error.projectId, error.reason])).toEqual([
        [b, "loginExpired"],
        [unknown, "notFound"],
        [hidden, "notFound"],
      ]);
      f.bindings.set(b, repository(202));

      // A cursor pinned to one repository does not continue in another.
      f.bindings.set(a, repository(303));
      const moved = await f.issues.searchIssues({
        actor: f.actor,
        ...search,
        projects: first.projects,
        cursors: first.nextCursors,
      });
      expect(moved.errors).toEqual([{ projectId: a, reason: "repositoryChanged", cursor: null }]);
      f.bindings.set(a, repository(101));

      // Text goes to the search endpoint. Qualifiers typed into it cannot widen the repository:
      // the peer also returns the other repository's hit, and that page comes back empty.
      const found: unknown[] = [];
      let cursors: { projectId: ProjectId; cursor: string }[] = [];
      let pages = 0;
      do {
        const page = await f.issues.searchIssues({
          actor: f.actor,
          projects: [a],
          state: "open",
          assignee: "alice",
          text: " needle repo:team/other ",
          cursors,
        });
        expect(page.errors).toEqual([]);
        found.push(...titles(page));
        cursors = page.nextCursors;
        pages++;
      } while (cursors.length);
      expect(found).toEqual([
        [a, "Alpha needle first"],
        [a, "Alpha needle second"],
      ]);
      expect(pages).toBe(3);
      expect(f.mutations()).toEqual([]);
    },
  ),
);

test("a readable foreign issue stays read-only", { timeout: 30000 }, () =>
  scenario(
    [
      {
        id: 101,
        owner: "team",
        name: "alpha",
        permissions: { pull: true, push: true },
        issues: [row(1, "Own issue"), row(2, "A pull request", { pullRequest: true })],
      },
      {
        id: 202,
        owner: "team",
        name: "beta",
        permissions: { pull: true, push: true, admin: true },
        issues: [
          row(7, "Foreign issue", {
            body: "Literal *body*\r\nwith two lines",
            comments: [
              { id: 1, author: "carol", body: "first" },
              { id: 2, author: "dave", body: "second" },
            ],
            closing: [
              {
                repositoryId: 202,
                repositoryName: "team/beta",
                number: 9,
                title: "Fix it",
                state: "OPEN",
              },
            ],
            mentions: [
              {
                repositoryId: 202,
                repositoryName: "team/beta",
                number: 9,
                title: "Fix it",
                state: "OPEN",
              },
              {
                repositoryId: 101,
                repositoryName: "team/alpha",
                number: 3,
                title: "Mentions it",
                state: "MERGED",
              },
            ],
          }),
        ],
      },
    ],
    async (f) => {
      const a = f.project("a", repository(101));
      const read = await f.issues.readIssue({ actor: f.actor, projectId: a, issue: key(202, 7) });
      if (read === null || read === "crossRepository" || read.kind !== "issue")
        throw Error("Expected the foreign issue");
      const { detail } = read;
      expect(detail.issue.key).toEqual(key(202, 7));
      expect(detail.issue.repositoryName).toBe("team/beta");
      expect(detail.body).toBe("Literal *body*\r\nwith two lines");
      expect(detail.discussion.complete).toBe(true);
      expect(detail.discussion.comments.map((c) => [c.id, c.author, c.body])).toEqual([
        ["1", "carol", "first"],
        ["2", "dave", "second"],
      ]);
      // A pull request named both ways is a closing reference.
      expect(detail.pulls).toEqual({
        coverage: "complete",
        items: [
          {
            pull: { repository: repository(202), number: 9 },
            repositoryName: "team/beta",
            relation: "closing",
            title: "Fix it",
            state: "open",
            url: `https://${host}/team/beta/pull/9`,
          },
          {
            pull: { repository: repository(101), number: 3 },
            repositoryName: "team/alpha",
            relation: "mention",
            title: "Mentions it",
            state: "merged",
            url: `https://${host}/team/alpha/pull/3`,
          },
        ],
      });
      // The account administers B, yet the project is bound to A.
      expect(detail.viewer).toEqual({ accountId: "10", role: "admin" });
      expect(detail.writable).toBe(false);
      expect(detail.readOnly).toBe("crossRepository");
      let dispatched = 0;
      const check = {
        actor: f.actor,
        projectId: a,
        bound: repository(101),
        target: detail.issue.key.repository,
        role: detail.viewer.role,
        intent: "edit",
      } as const;
      expect(
        await guardIssueWrite(check, async () => {
          dispatched++;
        }),
      ).toEqual({ kind: "refused", reason: "crossRepository" });
      expect(dispatched).toBe(0);

      // The same account in the bound repository may edit, until a right is missing.
      const own = await f.issues.readIssue({ actor: f.actor, projectId: a, issue: key(101, 1) });
      if (own === null || own === "crossRepository" || own.kind !== "issue")
        throw Error("Expected the bound issue");
      expect([own.detail.viewer.role, own.detail.writable, own.detail.readOnly]).toEqual([
        "write",
        true,
        null,
      ]);
      const bound = { ...check, target: repository(101) };
      expect(
        await guardIssueWrite({ ...bound, role: "write" }, async () => {
          dispatched++;
          return "sent";
        }),
      ).toEqual({ kind: "dispatched", value: "sent" });
      expect(dispatched).toBe(1);
      expect(issueWriteEligibility({ ...bound, role: "triage" })).toEqual({
        kind: "refused",
        reason: "accountForbidden",
      });
      expect(issueWriteEligibility({ ...bound, role: "triage", intent: "changeState" })).toEqual({
        kind: "eligible",
      });
      expect(issueWriteEligibility({ ...bound, role: null, intent: "comment" })).toEqual({
        kind: "refused",
        reason: "accountForbidden",
      });
      f.denied.add("thread.send@" + a);
      expect(issueWriteEligibility({ ...bound, role: "admin" })).toEqual({
        kind: "refused",
        reason: "missingPermission",
      });
      const viewer = await f.issues.readIssue({ actor: f.actor, projectId: a, issue: key(101, 1) });
      expect(viewer).toMatchObject({
        kind: "issue",
        detail: { writable: false, readOnly: "missingPermission" },
      });

      // Other answers: a pull request, a missing issue, another host, a silent relation read.
      expect(
        await f.issues.readIssue({ actor: f.actor, projectId: a, issue: key(101, 2) }),
      ).toEqual({ kind: "pullRequest", pull: key(101, 2) });
      expect(
        await f.issues.readIssue({ actor: f.actor, projectId: a, issue: key(202, 99) }),
      ).toEqual({ kind: "unavailable", reason: "notVisible" });
      expect(
        await f.issues.readIssue({
          actor: f.actor,
          projectId: a,
          issue: { repository: { ...repository(202), host: "two.example" }, number: 7 },
        }),
      ).toBe("crossRepository");
      const foreign = f.peer.repositories[1];
      if (!foreign) throw Error("Missing repository");
      foreign.name = "renamed";
      const renamed = await f.issues.readIssue({
        actor: f.actor,
        projectId: a,
        issue: key(202, 7),
      });
      expect(renamed).toMatchObject({
        kind: "issue",
        detail: { issue: { key: key(202, 7), repositoryName: "team/renamed" } },
      });
      f.denied.add("thread.view@" + a);
      expect(
        await f.issues.readIssue({ actor: f.actor, projectId: a, issue: key(202, 7) }),
      ).toBeNull();
      expect(f.mutations()).toEqual([]);
    },
  ),
);

test("relinking an issue creates one thread link", { timeout: 30000 }, () =>
  scenario(
    [
      {
        id: 101,
        owner: "team",
        name: "alpha",
        issues: [
          row(1, "Title when linked"),
          row(2, "A pull request", { pullRequest: true }),
          ...Array.from({ length: THREAD_ISSUE_PAGE_SIZE + 1 }, (_, at) => row(20 + at, "Extra")),
        ],
      },
    ],
    async (f) => {
      const a = f.project("a", repository(101));
      const thread = f.thread(a),
        other = f.thread(a);
      const issue = key(101, 1);
      const link = (threadId: ThreadId, target = issue, commandId = command()) =>
        f.issues.linkIssue({ actor: f.actor, commandId, threadId, issue: target });
      const unlink = (threadId: ThreadId, commandId = command()) =>
        f.issues.unlinkIssue({ actor: f.actor, commandId, threadId, issue });
      const fromThread = async (threadId: ThreadId) => {
        const page = await f.issues.readThreadIssues({ actor: f.actor, threadId, cursor: null });
        if (page === null || page === "cursorExpired") throw Error("Thread issues unavailable");
        return page;
      };
      const fromIssue = () => {
        const page = f.issues.readIssueThreads({
          actor: f.actor,
          projectId: a,
          issue,
          cursor: null,
        });
        if (page === null || page === "cursorExpired") throw Error("Issue threads unavailable");
        return page;
      };

      // The platform must answer before a link exists. A failed read stores no receipt.
      const alpha = f.peer.repositories[0];
      const tracked = alpha?.issues[0];
      if (!alpha || !tracked) throw Error("Missing issue");
      const firstCommand = command();
      alpha.failure = 503;
      expect(accepted(await link(thread, issue, firstCommand), "forgeIssueLink").outcome).toEqual({
        kind: "unavailable",
        reason: "unreachable",
      });
      expect(readReceipt(f.store.db, f.actor.id, firstCommand)).toBeNull();
      alpha.failure = null;
      const linked = accepted(await link(thread, issue, firstCommand), "forgeIssueLink").outcome;
      if (linked.kind !== "linked") throw Error("Expected a link");
      expect(linked.link).toEqual({
        threadId: thread,
        issue,
        projectId: a,
        repositoryName: "team/alpha",
        title: "Title when linked",
        url: `https://${host}/team/alpha/issues/1`,
        linkedAt: expect.any(Number),
        commandId: firstCommand,
      });

      // The platform moves on. The stored link keeps what was seen when it was made.
      tracked.title = "Title now";
      tracked.state = "closed";
      tracked.reason = "not_planned";
      const reads = f.calls.length;
      const again = accepted(await link(thread), "forgeIssueLink").outcome;
      expect(again).toEqual(linked);
      expect(accepted(await link(thread, issue, firstCommand), "forgeIssueLink").outcome).toEqual(
        linked,
      );
      expect(f.calls.length).toBe(reads);
      const before = readThread(f.store.db, thread);
      if (!before) throw Error("Missing thread");
      const threadSide = await fromThread(thread);
      expect(threadSide.links).toHaveLength(1);
      expect(threadSide.links[0]?.link).toEqual(linked.link);
      expect(threadSide.links[0]?.current).toMatchObject({
        kind: "issue",
        issue: {
          key: issue,
          title: "Title now",
          state: { category: "closed", label: "Closed as not planned" },
        },
      });
      const issueSide = fromIssue();
      expect(issueSide.links.map((entry) => entry.link)).toEqual([linked.link]);
      // Closing the issue settles nothing. The thread keeps its own lifecycle.
      expect(issueSide.links[0]?.thread).toEqual(before);
      expect(before.lifecycle?.state.kind === "settled").toBe(false);
      expect(readThread(f.store.db, thread)).toEqual(before);

      // A second thread joins the same issue. The reverse lookup hides what the caller cannot view.
      accepted(await link(other), "forgeIssueLink");
      expect(
        fromIssue()
          .links.map((entry) => entry.thread.id)
          .sort(),
      ).toEqual([thread, other].sort());
      f.denied.add("thread.view@" + other);
      expect(fromIssue().links.map((entry) => entry.thread.id)).toEqual([thread]);
      expect(
        await f.issues.readThreadIssues({ actor: f.actor, threadId: other, cursor: null }),
      ).toBeNull();
      f.denied.delete("thread.view@" + other);

      // Unlinking removes the one row both lookups read. Repeats and replays change nothing more.
      const unlinkCommand = command();
      const removed = unlink(thread, unlinkCommand);
      expect(accepted(removed, "forgeIssueUnlinked").target).toEqual({ threadId: thread, issue });
      expect((await fromThread(thread)).links).toEqual([]);
      expect(fromIssue().links.map((entry) => entry.thread.id)).toEqual([other]);
      expect(unlink(thread, unlinkCommand)).toEqual(removed);
      accepted(unlink(thread), "forgeIssueUnlinked");
      // The old link command still answers with its first receipt and revives nothing.
      expect(accepted(await link(thread, issue, firstCommand), "forgeIssueLink").outcome).toEqual(
        linked,
      );
      expect((await fromThread(thread)).links).toEqual([]);
      const relinked = accepted(await link(thread), "forgeIssueLink").outcome;
      if (relinked.kind !== "linked") throw Error("Expected a new link");
      expect(relinked.link.title).toBe("Title now");
      expect(unlink(thread, unlinkCommand)).toEqual(removed);
      expect((await fromThread(thread)).links.map((entry) => entry.link)).toEqual([relinked.link]);
      expect(
        f.store.db.query("SELECT count(*) AS n FROM thread_issue_links WHERE thread=?").get(thread),
      ).toEqual({ n: 1 });

      // Refusals: a changed payload under an old command, a pull request, another host, no right.
      expect(await link(other, issue, firstCommand)).toMatchObject({
        kind: "rejected",
        failure: { kind: "idConflict" },
      });
      expect(accepted(await link(thread, key(101, 2)), "forgeIssueLink").outcome).toEqual({
        kind: "pullRequest",
        pull: key(101, 2),
      });
      expect(
        await link(thread, { repository: { ...repository(101), host: "two.example" }, number: 1 }),
      ).toMatchObject({ kind: "rejected", failure: { kind: "crossRepository" } });
      f.denied.add("thread.send@" + thread);
      expect(await link(thread, key(101, 20))).toMatchObject({
        kind: "rejected",
        failure: { kind: "missingPermission", permission: "thread.send" },
      });
      expect(unlink(thread)).toMatchObject({
        kind: "rejected",
        failure: { kind: "missingPermission" },
      });
      f.denied.delete("thread.send@" + thread);

      // A thread with more links than one page continues from where the page ended.
      for (let at = 0; at <= THREAD_ISSUE_PAGE_SIZE; at++)
        accepted(await link(thread, key(101, 20 + at)), "forgeIssueLink");
      const firstPage = await fromThread(thread);
      expect(firstPage.links).toHaveLength(THREAD_ISSUE_PAGE_SIZE);
      const secondPage = await f.issues.readThreadIssues({
        actor: f.actor,
        threadId: thread,
        cursor: firstPage.next,
      });
      if (secondPage === null || secondPage === "cursorExpired") throw Error("Missing page");
      expect(
        [...firstPage.links, ...secondPage.links].map((entry) => entry.link.issue.number),
      ).toEqual([1, ...Array.from({ length: THREAD_ISSUE_PAGE_SIZE + 1 }, (_, at) => 20 + at)]);
      expect(secondPage.next).toBeNull();
      expect(
        await f.issues.readThreadIssues({
          actor: f.actor,
          threadId: other,
          cursor: firstPage.next,
        }),
      ).toBe("cursorExpired");
      // When the account cannot be used, the stored links are still returned.
      f.bindings.set(a, { unavailable: "notLoggedIn" });
      const offline = await fromThread(other);
      expect(offline.links.map((entry) => [entry.link.title, entry.current])).toEqual([
        ["Title now", { kind: "unavailable", reason: "notLoggedIn" }],
      ]);
      expect(f.mutations()).toEqual([]);
    },
  ),
);

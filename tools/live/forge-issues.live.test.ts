// Live cases 4; required groups ["1.", "2.", "3.", "4."]
import { expect, test } from "bun:test";
import type { ThreadId } from "@kraka/protocol";
import { guardIssueWrite } from "@kraka/environment";
import {
  forgeAccount,
  forgeHost,
  issueKey,
  issueScenario,
  repository,
  type IssueScenario,
} from "../fixtures/forge/forge-issue-live";
import type { PeerIssue, PeerRepository } from "../fixtures/shared/forge-issue-peer";

const row = (number: number, title: string, extra: Partial<PeerIssue> = {}): PeerIssue => ({
  number,
  title,
  body: "Body of " + title,
  state: "open",
  author: "bob",
  assignees: [forgeAccount.login],
  ...extra,
});
const alpha = (issues: PeerIssue[]): PeerRepository => ({
  id: 101,
  owner: "team",
  name: "alpha",
  permissions: { pull: true, push: true },
  issues,
});
const beta = (issues: PeerIssue[]): PeerRepository => ({
  id: 202,
  owner: "team",
  name: "beta",
  permissions: { pull: true, push: true, admin: true },
  issues,
});
/** No request changed the platform, and nothing the device or the log saw carries the login. */
function afterClose(f: IssueScenario) {
  expect(f.mutations()).toEqual([]);
  expect(f.disclosed().includes(forgeAccount.credential)).toBe(false);
  for (const call of f.forge.ledger) if (call.kind === "api") expect(call.matched).toBe(true);
}
const link = async (f: IssueScenario, threadId: ThreadId, issue = issueKey(101, 1)) => {
  const { outcome } = await f.request("forge.issue.link", { threadId, issue }, "forgeIssueLink");
  if (outcome.kind !== "linked") throw Error("Expected a link, got " + JSON.stringify(outcome));
  return outcome.link;
};
const threadIssues = async (f: IssueScenario, threadId: ThreadId) =>
  (await f.request("forge.threadIssues", { threadId, cursor: null }, "forgeThreadIssues")).page;
const issueThreads = async (f: IssueScenario, issue = issueKey(101, 1)) =>
  (
    await f.request(
      "forge.issueThreads",
      { projectId: f.projectA, issue, cursor: null },
      "forgeIssueThreads",
    )
  ).page;

test("1. Partial list keeps the readable project and names the failed one (J-4.1, S-WORK-001)", () => {
  const repositories = [
    alpha([
      row(1, "Alpha needle first"),
      row(3, "Alpha needle second"),
      row(4, "Alpha needle closed", { state: "closed" }),
      row(5, "Alpha needle for carol", { assignees: ["carol"] }),
      row(6, "Alpha haystack"),
    ]),
    beta([
      row(7, "Beta needle"),
      row(8, "Beta needle closed", { state: "closed" }),
      row(9, "Beta needle for carol", { assignees: ["carol"] }),
      row(10, "Beta haystack"),
    ]),
  ];
  const initial = JSON.stringify(repositories);
  return issueScenario(repositories, async (f) => {
    const { projectA: a, projectB: b } = f;
    if (!b) throw Error("Missing project B");
    const filters = { state: "open", assignee: forgeAccount.login, text: "needle" };
    const search = async (projects: string[] | null, cursors: unknown[]) =>
      (await f.request("forge.issues.search", { projects, ...filters, cursors }, "forgeIssues"))
        .page;
    const shown = (page: Awaited<ReturnType<typeof search>>) =>
      page.entries.map((entry) => [entry.projectId, entry.issue.key, entry.issue.title]);

    const first = await search(null, []);
    expect(first.projects).toEqual([a, b]);
    expect(shown(first)).toEqual([
      [a, issueKey(101, 1), "Alpha needle first"],
      [b, issueKey(202, 7), "Beta needle"],
    ]);
    expect(first.entries[0]?.issue).toMatchObject({
      repositoryName: "team/alpha",
      state: { category: "open", label: "Open" },
      assignees: [forgeAccount.login],
      url: `https://${forgeHost}/team/alpha/issues/1`,
    });
    expect(first.errors).toEqual([]);
    expect(first.nextCursors.map((source) => source.projectId)).toEqual([a]);

    // Only B's response changes. A fresh command still returns A and names B's failure.
    const second = repositories[1];
    if (!second) throw Error("Missing repository");
    second.failure = 503;
    const partial = await search(null, []);
    expect(shown(partial)).toEqual([[a, issueKey(101, 1), "Alpha needle first"]]);
    expect(partial.errors).toEqual([
      { projectId: b, reason: "unreachable", cursor: expect.any(String) },
    ]);
    const continued = await search(partial.projects, partial.nextCursors);
    expect(shown(continued)).toEqual([[a, issueKey(101, 3), "Alpha needle second"]]);
    expect(continued.nextCursors).toEqual([]);
    expect(continued.errors).toEqual([]);

    await f.close();
    delete second.failure;
    expect(JSON.stringify(repositories)).toBe(initial);
    afterClose(f);
  });
}, 120000);

test("2. Foreign issue is readable through another project and stays read-only (S-WORK-002)", () => {
  const body = "Literal *body*\r\n<!-- kept -->\nlast line";
  const repositories = [
    alpha([row(1, "Own issue")]),
    beta([
      row(7, "Foreign issue", {
        body,
        comments: [
          { id: 71, author: "carol", body: "first comment" },
          { id: 72, author: "dave", body: "second comment" },
        ],
        closing: [
          {
            repositoryId: 202,
            repositoryName: "team/beta",
            number: 9,
            title: "Fix the foreign issue",
            state: "OPEN",
          },
        ],
      }),
    ]),
  ];
  return issueScenario(
    repositories,
    async (f) => {
      expect(f.projectB).toBeNull();
      // A listing through project A names the repository the project is bound to.
      const { page } = await f.request(
        "forge.issues.search",
        { projects: [f.projectA], state: "all", assignee: null, text: null, cursors: [] },
        "forgeIssues",
      );
      const bound = page.entries[0]?.issue.key.repository;
      expect(bound).toEqual(repository(101));
      if (!bound) throw Error("Project A has no repository");

      const { issue } = await f.request(
        "forge.issue.read",
        { projectId: f.projectA, issue: issueKey(202, 7) },
        "forgeIssue",
      );
      if (issue.kind !== "issue") throw Error("Expected an issue, got " + JSON.stringify(issue));
      const { detail } = issue;
      expect(detail.projectId).toBe(f.projectA);
      expect(detail.issue.key).toEqual(issueKey(202, 7));
      expect(detail.body).toBe(body);
      expect(detail.discussion).toMatchObject({
        complete: true,
        comments: [
          { id: "71", author: "carol", body: "first comment" },
          { id: "72", author: "dave", body: "second comment" },
        ],
      });
      expect(detail.pulls).toEqual({
        coverage: "complete",
        items: [
          {
            pull: { repository: repository(202), number: 9 },
            repositoryName: "team/beta",
            relation: "closing",
            title: "Fix the foreign issue",
            state: "open",
            url: `https://${forgeHost}/team/beta/pull/9`,
          },
        ],
      });
      expect(detail.viewer).toEqual({ accountId: String(forgeAccount.id), role: "admin" });
      expect(detail.writable).toBe(false);
      expect(detail.readOnly).toBe("crossRepository");

      // The production write check runs here with an actor that grants everything, so only the
      // repository binding can refuse. It refuses before it dispatches.
      let dispatched = 0;
      const verdict = await guardIssueWrite(
        {
          actor: { allows: () => true },
          projectId: f.projectA,
          bound,
          target: detail.issue.key.repository,
          role: detail.viewer.role,
          intent: "edit",
        },
        async () => {
          dispatched++;
        },
      );
      expect(verdict).toEqual({ kind: "refused", reason: "crossRepository" });
      expect(dispatched).toBe(0);

      await f.close();
      expect(repositories[1]?.issues[0]?.body).toBe(body);
      afterClose(f);
    },
    true,
  );
}, 120000);

test(
  "3. Bidirectional link holds one relationship from either side (J-4.1, S-WORK-004)",
  () =>
    issueScenario([alpha([row(1, "Tracked issue")]), beta([])], async (f) => {
      const issue = issueKey(101, 1);
      const threadId = await f.thread();
      const opened = await f.request(
        "forge.issue.read",
        { projectId: f.projectA, issue },
        "forgeIssue",
      );
      if (opened.issue.kind !== "issue") throw Error("Expected the tracked issue");
      expect(opened.issue.detail.writable).toBe(true);

      const first = await link(f, threadId, opened.issue.detail.issue.key);
      expect(first).toEqual({
        threadId,
        issue,
        projectId: f.projectA,
        repositoryName: "team/alpha",
        title: "Tracked issue",
        url: `https://${forgeHost}/team/alpha/issues/1`,
        linkedAt: expect.any(Number),
        commandId: expect.any(String),
      });
      const current = await threadIssues(f, threadId);
      expect(current.links).toHaveLength(1);
      expect(current.links[0]).toMatchObject({
        link: first,
        current: { kind: "issue", issue: { key: issue, state: { category: "open" } } },
      });

      // The same tracker, host, repository and number under a fresh command is the same link.
      expect(await link(f, threadId)).toEqual(first);
      expect((await threadIssues(f, threadId)).links.map((entry) => entry.link)).toEqual([first]);
      const reverse = await issueThreads(f);
      expect(reverse.links.map((entry) => entry.link)).toEqual([first]);
      expect(reverse.links[0]?.thread.id).toBe(threadId);

      // From the issue's side: the lookup names the thread to unlink, then to link again.
      const seen = reverse.links[0]?.link;
      if (!seen) throw Error("Missing reverse link");
      const target = { threadId: seen.threadId, issue: seen.issue };
      await f.request("forge.issue.unlink", target, "forgeIssueUnlinked");
      expect((await threadIssues(f, threadId)).links).toEqual([]);
      expect((await issueThreads(f)).links).toEqual([]);
      const again = await link(f, seen.threadId, seen.issue);
      expect(again.linkedAt).toBeGreaterThanOrEqual(first.linkedAt);
      expect((await issueThreads(f)).links.map((entry) => entry.link)).toEqual([again]);

      // From the thread's side: its own list names the issue to unlink.
      const held = (await threadIssues(f, threadId)).links[0]?.link;
      if (!held) throw Error("Missing thread link");
      expect(held).toEqual(again);
      await f.request("forge.issue.unlink", { threadId, issue: held.issue }, "forgeIssueUnlinked");
      await f.request("forge.issue.unlink", { threadId, issue: held.issue }, "forgeIssueUnlinked");
      expect((await threadIssues(f, threadId)).links).toEqual([]);
      expect((await issueThreads(f)).links).toEqual([]);

      await f.close();
      afterClose(f);
    }),
  120000,
);

test("4. Closed issue on an active thread keeps the link title and the thread unsettled (S-THREAD-041)", () => {
  const repositories = [alpha([row(1, "Title when linked")]), beta([])];
  return issueScenario(repositories, async (f) => {
    const issue = issueKey(101, 1);
    const threadId = await f.thread();
    const made = await link(f, threadId);
    expect(made.title).toBe("Title when linked");

    const tracked = repositories[0]?.issues[0];
    if (!tracked) throw Error("Missing issue");
    tracked.title = "Title after the link";
    tracked.state = "closed";
    tracked.reason = "not_planned";

    const reopened = await f.request(
      "forge.issue.read",
      { projectId: f.projectA, issue },
      "forgeIssue",
    );
    if (reopened.issue.kind !== "issue") throw Error("Expected the closed issue");
    expect(reopened.issue.detail.issue).toMatchObject({
      title: "Title after the link",
      state: { category: "closed", label: "Closed as not planned" },
    });
    const beside = await issueThreads(f);
    expect(beside.links).toHaveLength(1);
    const entry = beside.links[0];
    if (!entry) throw Error("Missing linked thread");
    expect(entry.link).toEqual(made);
    expect(entry.link.title).toBe("Title when linked");
    expect(entry.thread.id).toBe(threadId);
    expect(entry.thread.lifecycle?.archivedAt ?? null).toBeNull();
    expect(entry.thread.lifecycle?.state.kind ?? "active").toBe("active");
    expect((await threadIssues(f, threadId)).links[0]).toMatchObject({
      link: { title: "Title when linked" },
      current: {
        kind: "issue",
        issue: {
          title: "Title after the link",
          state: { category: "closed", label: "Closed as not planned" },
        },
      },
    });

    await f.close();
    afterClose(f);
  });
}, 120000);

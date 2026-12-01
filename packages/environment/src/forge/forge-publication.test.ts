import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import {
  AttemptIdSchema,
  CommandIdSchema,
  DirectoryRecordSchema,
  ForgeEditProgressSchema,
  ForgeEditPullSchema,
  ForgePublishSchema,
  ForgeRepositorySchema,
  GitObjectIdSchema,
  REQUEST_METHODS,
  RequestResultSchema,
  ThreadIdSchema,
} from "@kraka/protocol";
import type { CheckoutLease } from "../git/branch-operations";
import type { DirectoryLease } from "../checkpoint/directory-lease";
import { advancePublication, registerPublication, type PublicationBook } from "./forge";
import { rateLimitRetryAt, type GitHubRequest, type GitHubResponse } from "./forge-account";
import { planPullEdit, pullText, settlePullEdit } from "./forge-edits";
import {
  commitObject,
  freezePublication,
  readCommitProof,
  runPublicationGit,
} from "./forge-git-steps";
import {
  encodeMarkerId,
  isShortBranchName,
  publishMarker,
  publishRequestProblem,
  splitPublishMarker,
  withPublishMarker,
} from "./forge-marker";
import {
  forgePublicationTables,
  linkThreadPull,
  readForgeRateLimit,
  readPullSchedule,
  readPullThreadLinks,
  readThreadPullLinks,
  saveForgeRateLimit,
  savePullSchedule,
} from "./forge-publication-store";
import { scopedPullDriver } from "./forge-pulls";
import { FORGE_RECHECK_INTERVAL_MS, planPullVerification } from "./forge-recovery";

const repository = v.parse(ForgeRepositorySchema, {
  platform: "github",
  host: "one.example",
  id: "101",
});
const source = { repository, name: "work" },
  target = { repository, name: "main" };
const command = (text: string) => v.parse(CommandIdSchema, text);
/** Compares values whose literal and branded types the fixtures spell as plain text. */
const same = (actual: unknown, expected: unknown) => expect(actual).toEqual(expected);
const oid = (c: string) => v.parse(GitObjectIdSchema, c.repeat(40));
const request = v.parse(ForgePublishSchema, {
  threadId: "thread",
  projectId: "project",
  worktreeId: "checkout",
  source,
  target,
  createBranch: false,
  commit: { paths: ["a.txt"], message: "Change a" },
  push: true,
  pullRequest: { title: "Change a", body: "Why" },
});

test("a marker keeps every byte of the body and of the command ID", () => {
  const ids = [
    "0c9e6c0e-4a3f-4a55-9d1a-7b1d0a6f1e11",
    "publish_1",
    "50% done",
    "line\nbreak",
    "naïve-命令",
    "a/b c%2F",
    "%",
    "--> <!-- kraka-publish:x",
  ];
  const bodies = [
    "",
    " ",
    "说明\r\n",
    "trailing spaces  ",
    "two\nlines\n\n",
    "\n",
    "ends with a comment <!-- note -->",
  ];
  expect(encodeMarkerId("A-z_0.9")).toBe("A-z_0.9");
  expect(encodeMarkerId("50% é\n")).toBe("50%25%20%C3%A9%0A");
  expect(withPublishMarker("", "id")).toBe("<!-- kraka-publish:id -->");
  expect(withPublishMarker("说明\r\n", "id")).toBe("说明\r\n\n<!-- kraka-publish:id -->");
  for (const id of ids)
    for (const body of bodies) {
      const raw = withPublishMarker(body, id);
      expect(raw.endsWith(publishMarker(id))).toBe(true);
      expect(raw.endsWith("\n")).toBe(false);
      expect(splitPublishMarker(raw)).toEqual({ body, marker: command(id) });
    }
  // Only one well-formed final line is a marker. Everything else is the user's text.
  for (const raw of [
    "text",
    publishMarker("id") + "\n",
    publishMarker("id") + " ",
    "text " + publishMarker("id"),
    "<!-- kraka-publish:a%2fb -->",
    "<!-- kraka-publish:a%ZZ -->",
    "<!-- kraka-publish:%41 -->",
    "<!-- kraka-publish:%FF -->",
    "<!-- kraka-publish: -->",
  ])
    expect(splitPublishMarker(raw)).toEqual({ body: raw, marker: null });
}, 30000);

test("a publication request is checked as written before anything is frozen", () => {
  const problem = (change: object) =>
    publishRequestProblem(v.parse(ForgePublishSchema, { ...request, ...change }));
  const commit = (paths: string[], message = "Change a") => ({ commit: { paths, message } });
  expect(problem({})).toBeNull();
  expect(problem(commit(["dir/a b.txt", "A.txt", "a.txt", "é.txt"]))).toBeNull();
  for (const paths of [["a\\b"], ["a//b"], ["./a"], ["a/./b"], ["a/"]])
    expect(problem(commit(paths))).toBe("invalidPath");
  expect(problem(commit(["a.txt", "b.txt", "a.txt"]))).toBe("duplicatePath");
  expect(problem(commit(["a.txt"], " \n\t"))).toBe("blankText");
  expect(problem({ pullRequest: { title: "  ", body: "" } })).toBe("blankText");
  expect(problem({ pullRequest: { title: "T", body: " \n" } })).toBeNull();
  expect(problem({ pullRequest: { title: "T", body: "x <!-- kraka-publish:other --> y" } })).toBe(
    "reservedMarker",
  );
  for (const name of [
    " work",
    "work ",
    "refs/heads/work",
    "a..b",
    "-work",
    "work.lock",
    "a//b",
    "a b",
    "work.",
    "a/.b",
    "a~1",
    "a:b",
    "@",
    "a@{b",
    "/a",
    "a/",
  ]) {
    expect(isShortBranchName(name)).toBe(false);
    expect(problem({ source: { repository, name } })).toBe("invalidBranch");
  }
  for (const name of ["work", "feature/publish", "Work", "a.b", "é", "a@b"])
    expect(isShortBranchName(name)).toBe(true);
  // The strict payload refuses an edit that changes nothing and a blank new title.
  const edit = {
    threadId: "thread",
    projectId: "project",
    pull: { repository, number: 7 },
    seen: { title: "T", rawBody: "" },
  };
  for (const changes of [{ title: "New" }, { body: "" }, { title: "New", body: "B" }])
    expect(v.is(ForgeEditPullSchema, { ...edit, changes })).toBe(true);
  for (const changes of [{}, { title: " " }, { title: "" }, { body: "B", other: 1 }])
    expect(v.is(ForgeEditPullSchema, { ...edit, changes })).toBe(false);
  expect(REQUEST_METHODS.editForgePull).toMatchObject({
    method: "forge.editPull",
    permission: "workspace.change",
    target: "thread",
  });
  expect(REQUEST_METHODS.readForgeEdit).toMatchObject({
    method: "forge.editOperation",
    permission: "thread.view",
    target: "thread",
  });
}, 30000);

test("an old edit never overwrites a new draft", () => {
  const publication = command("publish");
  const rawBody = withPublishMarker("First body", publication);
  const seen = { title: "First", rawBody };
  const plan = (
    changes: Parameters<typeof planPullEdit>[0]["changes"],
    current = seen,
    expectedMarker: typeof publication | null = publication,
  ) => planPullEdit({ seen, changes, current, expectedMarker });
  // Someone saved a new title after this editor opened. The old draft is not written.
  expect(plan({ title: "Old draft" }, { title: "Newer", rawBody })).toEqual({ kind: "conflict" });
  expect(plan({ body: "Old draft" }, { title: "Newer", rawBody })).toEqual({ kind: "conflict" });
  expect(plan({ title: "Old draft" }, { title: "First", rawBody: rawBody + " " })).toEqual({
    kind: "conflict",
  });
  expect(plan({ title: "Second" })).toEqual({
    kind: "write",
    patch: { title: "Second" },
    target: { title: "Second" },
  });
  const nextRaw = withPublishMarker("Second body\r\n", publication);
  expect(plan({ body: "Second body\r\n" })).toEqual({
    kind: "write",
    patch: { body: nextRaw },
    target: { rawBody: nextRaw },
  });
  expect(plan({ title: "Second", body: "" })).toEqual({
    kind: "write",
    patch: { title: "Second", body: publishMarker(publication) },
    target: { title: "Second", rawBody: publishMarker(publication) },
  });
  expect(plan({ title: "First", body: "First body" })).toEqual({
    kind: "satisfied",
    target: { title: "First", rawBody },
  });
  // A pull request opened elsewhere stays without a marker.
  const plain = { title: "First", rawBody: "Plain" };
  expect(
    planPullEdit({ seen: plain, changes: { body: "B" }, current: plain, expectedMarker: null }),
  ).toEqual({ kind: "write", patch: { body: "B" }, target: { rawBody: "B" } });
  // A marker that is missing, replaced or repeated stops a body edit. A title edit is unaffected.
  for (const broken of [
    "First body",
    withPublishMarker("First body", "someone-else"),
    withPublishMarker(rawBody, publication),
  ]) {
    const current = { title: "First", rawBody: broken };
    const input = { seen: current, current, expectedMarker: publication };
    expect(planPullEdit({ ...input, changes: { body: "B" } })).toEqual({ kind: "conflict" });
    expect(planPullEdit({ ...input, changes: { title: "T" } })).toMatchObject({ kind: "write" });
  }

  const read = (title: string, raw: string) => pullText({ title, rawBody: raw, checkedAt: 5 });
  expect(read("Second", nextRaw)).toEqual({
    title: "Second",
    body: "Second body\r\n",
    rawBody: nextRaw,
    checkedAt: 5,
  });
  const wanted = { rawBody: nextRaw };
  const saved = read("First", nextRaw),
    other = read("First", withPublishMarker("Third", publication));
  const unknown = { kind: "unknown", reason: "unreachable" } as const;
  expect(settlePullEdit(wanted, { kind: "confirmed" }, saved)).toEqual({
    disposition: "verified",
    current: saved,
  });
  expect(settlePullEdit(wanted, { kind: "confirmed" }, other)).toEqual({
    disposition: "changedAfterWrite",
    current: other,
  });
  expect(settlePullEdit(wanted, { kind: "confirmed" }, null)).toEqual({
    disposition: "verify",
    reason: "readbackUnavailable",
  });
  expect(settlePullEdit(wanted, unknown, saved)).toEqual({
    disposition: "verified",
    current: saved,
  });
  expect(settlePullEdit(wanted, unknown, other)).toEqual({
    disposition: "verify",
    reason: "unreachable",
    current: other,
  });
  expect(settlePullEdit(wanted, unknown, null)).toEqual({
    disposition: "verify",
    reason: "unreachable",
  });
  expect(settlePullEdit(wanted, { kind: "refused", reason: "forbidden" }, saved)).toEqual({
    disposition: "failed",
    reason: "forbidden",
    current: saved,
  });
  // Each disposition decodes in its own strict variant.
  const base = {
    key: { threadId: "thread", pull: { repository, number: 7 } },
    commandId: "edit",
    draft: { body: "Second body\r\n" },
  };
  const attemptId = "attempt";
  for (const progress of [
    { ...base, disposition: "pending" },
    { ...base, disposition: "conflict", current: other },
    { ...base, disposition: "verified", current: saved },
    { ...base, disposition: "changedAfterWrite", current: other },
    { ...base, disposition: "failed", reason: "forbidden" },
    { ...base, disposition: "verify", attemptId, reason: "unreachable", current: other },
  ]) {
    expect(v.is(ForgeEditProgressSchema, progress)).toBe(true);
    expect(v.is(RequestResultSchema, { kind: "forgeEdit", edit: progress })).toBe(true);
  }
  for (const progress of [
    { ...base, disposition: "conflict" },
    { ...base, disposition: "verified", current: saved, attemptId },
    { ...base, disposition: "verify", reason: "unreachable" },
    { ...base, disposition: "pending", current: saved },
    { ...base, draft: {}, disposition: "pending" },
  ])
    expect(v.is(ForgeEditProgressSchema, progress)).toBe(false);
}, 30000);

type Call = Parameters<GitHubRequest>[0];
function github(reply: (call: Call) => GitHubResponse | unknown) {
  const calls: Call[] = [];
  const request: GitHubRequest = async (call) => {
    calls.push(call);
    const result = reply(call);
    return result && typeof result === "object" && "kind" in result
      ? (result as GitHubResponse)
      : { kind: "ok", status: 200, body: result, next: null };
  };
  return { calls, driver: scopedPullDriver({ accountId: "10", repository, request }, () => 77) };
}
const repo = { id: 101, full_name: "team/widget" };
const pull = (number: number, change: object = {}) => ({
  number,
  state: "open",
  merged_at: null,
  title: "Title " + number,
  body: null,
  html_url: "https://one.example/team/widget/pull/" + number,
  head: { ref: "work", sha: oid("d"), repo },
  base: { ref: "main", repo },
  user: { id: 10 },
  ...change,
});
const repoRow = { ...repo, owner: { login: "team" }, permissions: { push: true } };

test("a listing reads the permanent repository and keeps each row's own evidence", async () => {
  const pages: Record<string, GitHubResponse> = {
    "/repositories/101/pulls?state=all&head=team%3Awork&base=main&per_page=100": {
      kind: "ok",
      status: 200,
      body: [
        pull(9, { body: withPublishMarker("text", "publish") }),
        pull(11, { head: { ref: "work", sha: oid("e"), repo } }),
      ],
      next: "https://api.one.example/page2",
    },
    "https://api.one.example/page2": {
      kind: "ok",
      status: 200,
      body: [
        pull(12, { state: "closed", merged_at: "2026-01-01T00:00:00Z" }),
        pull(13, { state: "closed", head: { ref: "work", sha: oid("e"), repo: { id: 202 } } }),
      ],
      next: null,
    },
  };
  const { calls, driver } = github((call) =>
    call.path === "/repositories/101"
      ? repoRow
      : call.path === "/repositories/101/git/ref/heads/work"
        ? { object: { sha: oid("d") } }
        : call.path === "/repositories/101/pulls/11/commits?per_page=100"
          ? [{ sha: oid("c") }, { sha: oid("d") }]
          : pages[call.path],
  );
  const listing = await driver.findPulls({ source, target }, true, oid("d"));
  const row = { source, target, state: "open", marker: null, verifiedMember: null };
  same(listing.lookup, {
    source,
    target,
    tip: oid("d"),
    scope: "all",
    complete: true,
    matches: [
      { ...row, number: 9, marker: command("publish"), currentHead: oid("d") },
      // An unmarked open pull request whose head moved is checked for the published commit.
      { ...row, number: 11, currentHead: oid("e"), verifiedMember: oid("d") },
      { ...row, number: 12, state: "merged", currentHead: oid("d") },
      {
        ...row,
        number: 13,
        state: "closed",
        currentHead: oid("e"),
        source: { repository: { ...repository, id: "202" }, name: "work" },
      },
    ],
  });
  expect(listing.failure).toBeNull();
  expect(listing.details.get(9)).toEqual({
    url: "https://one.example/team/widget/pull/9",
    title: "Title 9",
    repositoryName: "team/widget",
  });
  expect(calls.every((call) => call.method === undefined)).toBe(true);
  expect(calls.map((call) => call.path)).toContain(
    "/repositories/101/pulls/11/commits?per_page=100",
  );
}, 30000);

test("a listing that cannot be read whole is reported as incomplete", async () => {
  const limited = { kind: "failed", reason: "rateLimited", retryAt: 900 } as const;
  const open = "/repositories/101/pulls?state=open&head=team%3Awork&base=main&per_page=100";
  const cases: [string, (call: Call) => unknown, object | null][] = [
    ["second page fails", (c) => (c.path === "p2" ? limited : undefined), limited],
    ["a row cannot be decoded", (c) => (c.path === open ? [pull(9), { number: "x" }] : null), null],
    ["the repository is hidden", (c) => (c.path === "/repositories/101" ? limited : null), limited],
    [
      "another repository answers",
      (c) => (c.path === "/repositories/101" ? { ...repoRow, id: 5 } : null),
      null,
    ],
  ];
  for (const [name, override, failure] of cases) {
    const { driver } = github((call) => {
      const special = override(call);
      if (special !== undefined && special !== null) return special;
      if (call.path === "/repositories/101") return repoRow;
      if (call.path.includes("/git/ref/")) return { object: { sha: oid("d") } };
      return call.path === open
        ? { kind: "ok", status: 200, body: [pull(9)], next: "p2" }
        : { kind: "ok", status: 200, body: [], next: null };
    });
    const listing = await driver.findPulls({ source, target }, false);
    expect([name, listing.lookup.complete]).toEqual([name, false]);
    expect([name, listing.lookup.scope]).toEqual([name, "open"]);
    same([name, listing.failure], [name, failure]);
  }
  // A branch GitHub does not have is a complete answer with no head.
  const { driver } = github((call) =>
    call.path === "/repositories/101"
      ? repoRow
      : call.path.includes("/git/ref/")
        ? { kind: "failed", reason: "notVisible" }
        : [],
  );
  expect((await driver.findPulls({ source, target }, false)).lookup).toEqual({
    source,
    target,
    tip: null,
    scope: "open",
    complete: true,
    matches: [],
  });
}, 30000);

test("one create is sent with the marker and its reply is classified once", async () => {
  const effect = {
    commandId: command("publish"),
    attemptId: v.parse(AttemptIdSchema, "attempt"),
    action: "createPullRequest",
    source,
    target,
    tip: oid("d"),
    title: "Change a",
    body: "Why\r\n",
    marker: command("publish"),
  } as const;
  const body = withPublishMarker("Why\r\n", "publish");
  const created = github(() => pull(42, { body }));
  expect(await created.driver.createPull(effect)).toEqual({
    kind: "created",
    match: {
      source,
      target,
      number: 42,
      marker: command("publish"),
      currentHead: oid("d"),
      verifiedMember: null,
      state: "open",
    },
    detail: {
      url: "https://one.example/team/widget/pull/42",
      title: "Title 42",
      repositoryName: "team/widget",
    },
  });
  expect(created.calls).toEqual([
    {
      path: "/repositories/101/pulls",
      method: "POST",
      body: { title: "Change a", head: "work", base: "main", body },
    },
  ]);
  const outcome = async (reply: unknown) => {
    const { driver, calls } = github(() => reply);
    const result = await driver.createPull(effect);
    // Nothing is sent twice, whatever came back.
    expect(calls).toHaveLength(1);
    return result;
  };
  for (const reason of ["loginExpired", "forbidden"] as const)
    expect(await outcome({ kind: "failed", reason })).toEqual({ kind: "refused", reason });
  for (const reason of [
    "unreachable",
    "unexpectedResponse",
    "notVisible",
    "rateLimited",
  ] as const) {
    const failure = { kind: "failed", reason, retryAt: 5 };
    same(await outcome(failure), { kind: "unknown", reason, failure });
  }
  for (const malformed of [null, {}, { number: 42 }, pull(42, { head: { ref: "work" } })])
    expect(await outcome(malformed)).toEqual({
      kind: "unknown",
      reason: "malformedReply",
      failure: null,
    });
}, 30000);

test("pull request text is read and edited by permanent repository and number", async () => {
  const stored = pull(7, { title: "Saved", body: "Raw" });
  const { calls, driver } = github((call) =>
    call.path === "/repositories/101" ? repoRow : stored,
  );
  const seven = { repository, number: 7 };
  expect(await driver.readPullText(seven)).toEqual({
    kind: "read",
    pull: seven,
    title: "Saved",
    rawBody: "Raw",
    checkedAt: 77,
    condition: null,
    mayEdit: true,
  });
  expect(await driver.editPullText(seven, { title: "Next" })).toEqual({ kind: "confirmed" });
  expect(calls.at(-1)).toEqual({
    path: "/repositories/101/pulls/7",
    method: "PATCH",
    body: { title: "Next" },
  });
  // Another repository or number in the answer is not this pull request.
  expect(await driver.readPullText({ repository, number: 8 })).toEqual({
    kind: "unreadable",
    failure: null,
  });
  expect(
    await driver.readPullText({ repository: { ...repository, id: "202" }, number: 7 }),
  ).toEqual({ kind: "unreadable", failure: null });
  const reader = github((call) =>
    call.path === "/repositories/101"
      ? { ...repoRow, permissions: { push: false } }
      : pull(7, { user: { id: 99 } }),
  );
  expect(await reader.driver.readPullText(seven)).toMatchObject({ kind: "read", mayEdit: false });
  const author = github((call) =>
    call.path === "/repositories/101" ? { ...repoRow, permissions: {} } : stored,
  );
  expect(await author.driver.readPullText(seven)).toMatchObject({ kind: "read", mayEdit: true });
  const edited = async (reply: unknown) => github(() => reply).driver.editPullText(seven, {});
  expect(await edited({ kind: "failed", reason: "forbidden" })).toEqual({
    kind: "refused",
    reason: "forbidden",
  });
  expect(await edited({ kind: "failed", reason: "unreachable" })).toMatchObject({
    kind: "unknown",
    reason: "unreachable",
  });
  expect(await edited(pull(8))).toEqual({
    kind: "unknown",
    reason: "malformedReply",
    failure: null,
  });
}, 30000);

test("the latest valid retry bound is kept and a missing one is left to the caller", () => {
  const headers = (values: Record<string, string>) => new Headers(values);
  const now = 1_000_000;
  expect(rateLimitRetryAt(headers({ "retry-after": "30" }), now)).toBe(now + 30_000);
  expect(
    rateLimitRetryAt(
      headers({ "retry-after": "30", "x-ratelimit-remaining": "0", "x-ratelimit-reset": "2000" }),
      now,
    ),
  ).toBe(2_000_000);
  expect(
    rateLimitRetryAt(headers({ "x-ratelimit-remaining": "5", "x-ratelimit-reset": "2000" }), now),
  ).toBeNull();
  expect(rateLimitRetryAt(headers({ "retry-after": "Wed, 21 Oct 2026 07:28:00 GMT" }), now)).toBe(
    Date.parse("Wed, 21 Oct 2026 07:28:00 GMT"),
  );
  expect(rateLimitRetryAt(headers({ "retry-after": "soon" }), now)).toBeNull();
  expect(rateLimitRetryAt(headers({}), now)).toBeNull();
}, 30000);

function temporary<T>(run: (root: string) => T) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "kraka-s39-")));
  const remove = () =>
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  let result: T;
  try {
    result = run(root);
  } catch (error) {
    remove();
    throw error;
  }
  if (result instanceof Promise) return result.finally(remove) as T;
  remove();
  return result;
}

test(
  "a verification deadline and an account limit survive a restart",
  () =>
    temporary((root) => {
      const file = join(root, "environment.sqlite");
      const open = () => {
        const db = new Database(file, { create: true, strict: true });
        db.exec(forgePublicationTables);
        return db;
      };
      const commandId = command("publish"),
        attemptId = v.parse(AttemptIdSchema, "attempt");
      const registered = registerPublication(
        null,
        {
          ...request,
          owner: v.parse(v.pipe(v.string(), v.brand("PrincipalId")), "owner"),
          repository,
        },
        commandId,
        v.parse(ForgePublishSchema, { ...request, commit: null, push: false }),
        {
          parent: oid("a"),
          parentTree: oid("b"),
          selectedTree: oid("b"),
          tip: oid("a"),
          author: { name: "", email: "", timestamp: "" },
          committer: { name: "", email: "", timestamp: "" },
          expectedRemoteTip: null,
        },
      );
      if (registered.kind !== "ok") throw Error(registered.reason);
      const issued = advancePublication(registered.book, {
        commandId,
        attemptId,
        kind: "preparePull",
        lookup: { source, target, tip: oid("a"), scope: "open", complete: true, matches: [] },
      });
      if (issued.kind !== "ok") throw Error(issued.reason);
      const lost = advancePublication(issued.book, {
        commandId,
        attemptId,
        kind: "lost",
        step: "pullRequest",
        reason: "unreachable",
      });
      if (lost.kind !== "ok") throw Error("Expected a pull request step in verify");
      const { progress }: PublicationBook = lost.book;
      const first = { commandId, attemptId, host: repository.host, accountId: "10" };
      let db = open();
      savePullSchedule(db, { ...first, nextCheckAt: 1000, paused: null });
      let schedule = readPullSchedule(db, commandId);
      if (!schedule) throw Error("Missing schedule");
      const read = planPullVerification(progress, schedule, null, 1000);
      if (read.kind !== "read") throw Error("Expected the first read");
      // The reservation is on disk before the read it pays for.
      savePullSchedule(db, read.reservation);
      saveForgeRateLimit(db, { host: repository.host, accountId: "10", until: 500_000 });
      saveForgeRateLimit(db, { host: repository.host, accountId: "10", until: 400_000 });
      saveForgeRateLimit(db, { host: repository.host, accountId: "20", until: 900_000 });
      db.close(true);

      db = open();
      schedule = readPullSchedule(db, commandId);
      expect(schedule).toEqual({
        ...first,
        nextCheckAt: 1000 + FORGE_RECHECK_INTERVAL_MS,
        paused: null,
      });
      if (!schedule) throw Error("Missing schedule after reopening");
      const limit = readForgeRateLimit(db, repository.host, "10");
      // A later, shorter answer never shortens the saved wait, and another account's limit is its own.
      expect(limit).toEqual({ host: repository.host, accountId: "10", until: 500_000 });
      expect(readForgeRateLimit(db, repository.host, "30")).toBeNull();
      expect(planPullVerification(progress, schedule, limit, 300_000)).toEqual({
        kind: "wait",
        until: 500_000,
      });
      expect(planPullVerification(progress, schedule, null, 100_000)).toEqual({
        kind: "wait",
        until: 121_000,
      });
      // After a long stop one overdue read is planned, not one for each missed interval.
      const late = planPullVerification(progress, schedule, limit, 5_000_000);
      expect(late).toEqual({
        kind: "read",
        reservation: { ...schedule, nextCheckAt: 5_000_000 + FORGE_RECHECK_INTERVAL_MS },
      });
      if (late.kind !== "read") throw Error("Expected one overdue read");
      savePullSchedule(db, late.reservation);
      const again = readPullSchedule(db, commandId);
      if (!again) throw Error("Missing reservation");
      expect(planPullVerification(progress, again, limit, 5_000_001)).toEqual({
        kind: "wait",
        until: 5_120_000,
      });
      savePullSchedule(db, { ...again, paused: "credentialInvalid" });
      const paused = readPullSchedule(db, commandId);
      if (!paused) throw Error("Missing paused schedule");
      expect(planPullVerification(progress, paused, limit, 9_000_000)).toEqual({ kind: "paused" });
      // A schedule for an earlier attempt retires even while paused.
      expect(
        planPullVerification(
          progress,
          { ...paused, attemptId: v.parse(AttemptIdSchema, "earlier") },
          limit,
          9_000_000,
        ),
      ).toEqual({ kind: "retired" });
      db.close(true);
    }),
  30000,
);

test("a thread link is stored once and read from both directions", () => {
  const db = new Database(":memory:", { strict: true });
  db.exec(forgePublicationTables);
  const thread = (id: string) => v.parse(ThreadIdSchema, id);
  const input = (threadId: string, number: number, change: object = {}) => ({
    threadId: thread(threadId),
    pull: { repository, number },
    projectId: request.projectId,
    url: "https://one.example/team/widget/pull/" + number,
    source,
    target,
    title: "Title",
    repositoryName: "team/widget",
    lastState: "open" as const,
    checkedAt: 10,
    linkedAt: 10,
    origin: "created" as const,
    commandId: command("publish-" + number),
    ...change,
  });
  expect(linkThreadPull(db, input("one", 42))).toMatchObject({ stackPosition: 1 });
  expect(linkThreadPull(db, input("one", 17, { origin: "existing" }))).toMatchObject({
    stackPosition: 2,
  });
  expect(linkThreadPull(db, input("two", 42, { origin: "recovered" }))).toMatchObject({
    stackPosition: 1,
  });
  // The same thread and pull keep the first relationship, whatever a later proof says.
  const repeated = linkThreadPull(
    db,
    input("one", 42, {
      origin: "recovered",
      title: "Renamed",
      url: "https://one.example/moved/pull/42",
      linkedAt: 99,
      commandId: command("later"),
    }),
  );
  expect(repeated).toMatchObject({
    origin: "created",
    title: "Title",
    linkedAt: 10,
    commandId: command("publish-42"),
    stackPosition: 1,
  });
  expect(
    readThreadPullLinks(db, "one").map((link) => [link.pull.number, link.stackPosition]),
  ).toEqual([
    [42, 1],
    [17, 2],
  ]);
  const both = readPullThreadLinks(db, { repository, number: 42 });
  expect(both.map((link) => [link.threadId, link.origin])).toEqual([
    [thread("one"), "created"],
    [thread("two"), "recovered"],
  ]);
  expect(both[0]).toEqual(readThreadPullLinks(db, "one")[0]);
  // Another host or permanent ID with the same number is a different pull request.
  for (const other of [
    { ...repository, id: "202" },
    { ...repository, host: "two.example" },
  ])
    expect(readPullThreadLinks(db, { repository: other, number: 42 })).toEqual([]);
  db.close(true);
}, 30000);

function git(directory: string, ...args: string[]) {
  const result = Bun.spawnSync(["git", "-C", directory, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0" },
  });
  if (result.exitCode !== 0) throw Error(result.stderr.toString());
  return result.stdout.toString().trimEnd();
}
function checkoutFixture(root: string) {
  const repo = join(root, "repo"),
    bare = join(root, "remote.git"),
    state = join(root, "state"),
    shim = join(root, "ssh-shim.sh");
  mkdirSync(repo);
  mkdirSync(state);
  git(root, "init", "--bare", bare);
  git(repo, "init", "-b", "work");
  const slashes = (path: string) => path.replaceAll("\\", "/");
  writeFileSync(
    shim,
    `#!/bin/sh\ncase "$2" in\n  "git-upload-pack "*) exec git upload-pack '${slashes(bare)}' ;;\n  "git-receive-pack "*) exec git receive-pack '${slashes(bare)}' ;;\nesac\nexit 1\n`,
  );
  chmodSync(shim, 0o755);
  for (const [key, value] of [
    ["user.name", "S39 fixture"],
    ["user.email", "s39@example.invalid"],
    ["core.autocrlf", "false"],
    ["core.eol", "lf"],
    ["core.sshCommand", `sh '${slashes(shim)}'`],
    ["ssh.variant", "simple"],
  ] as const)
    git(repo, "config", key, value);
  git(repo, "remote", "add", "origin", "git@one.example:team/widget.git");
  writeFileSync(join(repo, "a.txt"), "base a\n");
  writeFileSync(join(repo, "b.txt"), "base b\n");
  git(repo, "add", "a.txt", "b.txt");
  git(repo, "commit", "-m", "initial");
  const lease: DirectoryLease = {
    key: {
      environmentId: v.parse(v.pipe(v.string(), v.brand("EnvironmentId")), "environment"),
      directoryId: "directory",
      generation: v.parse(v.pipe(v.string(), v.brand("WorktreeGeneration")), "1"),
      operationId: "operation",
    },
    path: repo,
    acquiredAt: 0,
    revalidate: () => "current",
    installObjects: async () => {},
    async git(args, env = {}, input = Buffer.alloc(0)) {
      const result = Bun.spawnSync(["git", "-C", repo, ...args], {
        stdout: "pipe",
        stderr: "pipe",
        stdin: input.length ? input : "ignore",
        env: {
          ...process.env,
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_TERMINAL_PROMPT: "0",
          LC_ALL: "C",
          ...env,
        },
      });
      return { exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr };
    },
  };
  const checkout = (): CheckoutLease => ({
    directory: repo,
    repository: repo,
    stateDirectory: state,
    binding: v.parse(DirectoryRecordSchema, {
      binding: {
        kind: "managedWorktree",
        directoryId: "directory",
        generation: "1",
        worktreeId: request.worktreeId,
        ownerThreadId: request.threadId,
      },
      projectId: request.projectId,
      environmentId: "environment",
      realPath: repo,
    }),
    threadId: request.threadId,
    resolveRepository: async () => ({
      kind: "resolved",
      account: { id: "10", login: "alice" },
      repository,
    }),
    head: v.parse(GitObjectIdSchema, git(repo, "rev-parse", "HEAD")),
    symbolicHead: git(repo, "symbolic-ref", "HEAD"),
    lease,
  });
  return { repo, bare, checkout };
}

test(
  "a frozen selection commits only its paths and a repeated attempt creates the same commit",
  () =>
    temporary(async (root) => {
      const { repo, bare, checkout } = checkoutFixture(root);
      const base = git(repo, "rev-parse", "HEAD");
      writeFileSync(join(repo, "a.txt"), "selected\n");
      writeFileSync(join(repo, "b.txt"), "not selected\n");
      writeFileSync(join(repo, "staged.txt"), "staged, not selected\n");
      git(repo, "add", "staged.txt");
      const publish = v.parse(ForgePublishSchema, { ...request, pullRequest: null });
      // Another repository behind the same directory is refused before anything is frozen.
      expect(await freezePublication(checkout(), publish, { ...repository, id: "202" })).toEqual({
        kind: "rejected",
        reason: "crossRepository",
      });
      expect(
        await freezePublication(
          checkout(),
          v.parse(ForgePublishSchema, { ...publish, createBranch: true }),
          repository,
        ),
      ).toEqual({ kind: "rejected", reason: "invalidState" });
      const frozen = await freezePublication(checkout(), publish, repository);
      if (frozen.kind !== "frozen") throw Error("Expected frozen inputs");
      const { intent } = frozen;
      expect(intent).toMatchObject({
        parent: base,
        parentTree: git(repo, "rev-parse", base + "^{tree}"),
        author: { name: "S39 fixture", email: "s39@example.invalid" },
        expectedRemoteTip: null,
      });
      expect(intent.tip).not.toBe(base);
      // Freezing writes nothing the person can see.
      expect(git(repo, "rev-parse", "HEAD")).toBe(base);
      expect(git(repo, "status", "--porcelain").split("\n")).toEqual([
        " M a.txt",
        " M b.txt",
        "A  staged.txt",
      ]);
      const pinned = { request: publish, intent };
      if (!publish.commit) throw Error("Expected a commit request");
      const ticket = {
        commandId: command("publish"),
        attemptId: v.parse(AttemptIdSchema, "attempt"),
      };
      const dispatch = {
        ...ticket,
        action: "commit",
        branch: source,
        worktreeId: publish.worktreeId,
        input: publish.commit,
        parent: intent.parent,
        tree: intent.selectedTree,
        expectedCommit: intent.tip,
        author: intent.author,
        committer: intent.committer,
      } as const;
      const proof = {
        step: "commit",
        branch: source,
        worktreeId: publish.worktreeId,
        parent: base,
        tree: intent.selectedTree,
        inBranchHistory: true,
        oid: intent.tip,
        paths: ["a.txt"],
        priorEdits: { kind: "unknown" },
      };
      expect(await readCommitProof(checkout(), pinned, repository)).toBeNull();
      same(await runPublicationGit(checkout(), pinned, dispatch, repository), {
        kind: "proof",
        proof,
      });
      expect(git(repo, "rev-parse", "HEAD")).toBe(intent.tip);
      expect(git(repo, "cat-file", "commit", "HEAD") + "\n").toBe(
        commitObject(intent, "Change a").toString(),
      );
      expect(git(repo, "diff-tree", "-r", "--no-commit-id", "--name-only", base, "HEAD")).toBe(
        "a.txt",
      );
      expect(git(repo, "show", "HEAD:a.txt")).toBe("selected");
      // The unselected edit and the staged file are exactly as the person left them.
      expect(git(repo, "status", "--porcelain").split("\n")).toEqual([" M b.txt", "A  staged.txt"]);
      expect(readFileSync(join(repo, "b.txt"), "utf8")).toBe("not selected\n");
      // A second run of the same attempt finds the same commit already on the branch.
      same(await runPublicationGit(checkout(), pinned, dispatch, repository), {
        kind: "proof",
        proof,
      });
      expect(git(repo, "rev-list", "--count", "HEAD")).toBe("2");
      same(await readCommitProof(checkout(), pinned, repository), proof);

      const push = {
        ...ticket,
        action: "push",
        branch: source,
        expectedOld: null,
        newTip: intent.tip,
        fastForwardOnly: true,
      } as const;
      expect(await runPublicationGit(checkout(), pinned, push, repository)).toEqual({
        kind: "proof",
        proof: { step: "push", branch: source, tip: intent.tip, origin: "pushed" },
      });
      expect(git(bare, "rev-parse", "refs/heads/work")).toBe(intent.tip);
      // The remote no longer holds the expected old value, so this attempt is refused unchanged.
      writeFileSync(join(repo, "a.txt"), "later\n");
      git(repo, "commit", "-am", "later");
      const later = v.parse(GitObjectIdSchema, git(repo, "rev-parse", "HEAD"));
      expect(
        await runPublicationGit(checkout(), pinned, { ...push, newTip: later }, repository),
      ).toEqual({ kind: "refused", reason: "pushRejected" });
      expect(git(bare, "rev-parse", "refs/heads/work")).toBe(intent.tip);
      // An unchanged selection freezes to the parent itself.
      const clean = await freezePublication(checkout(), publish, repository);
      expect(clean).toMatchObject({
        kind: "frozen",
        intent: { parent: later, tip: later, expectedRemoteTip: intent.tip },
      });
      if (clean.kind === "frozen") expect(clean.intent.selectedTree).toBe(clean.intent.parentTree);
    }),
  60000,
);

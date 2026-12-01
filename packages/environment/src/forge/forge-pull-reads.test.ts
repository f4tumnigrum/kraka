import { expect, test } from "bun:test";
import * as v from "valibot";
import {
  ForgePullCheckoutRequestSchema,
  ForgePullPageSchema,
  GitObjectIdSchema,
  PrincipalIdSchema,
  ProjectIdSchema,
  REQUEST_METHODS,
  type ForgeFileKey,
  type ForgePullPage,
} from "@kraka/protocol";
import {
  blobId,
  peerAccounts,
  pullPeer,
  scriptedObjects,
  type FileScript,
} from "../../../../tools/fixtures/shared/forge-pull-peer";
import {
  PULL_CACHE_MS,
  PullReads,
  classifyPullFile,
  generatedPaths,
  parsePullAddress,
} from "./forge-pull-reads";

const oid = (letter: string) => v.parse(GitObjectIdSchema, letter.repeat(40));
const head = oid("a"),
  base = oid("b"),
  moved = oid("c");
const host = "one.example";
const repository = { platform: "github", host, id: "101" } as const;
const remote = { name: "origin", host, owner: "team", repository: "widget" } as const;
const projectId = v.parse(ProjectIdSchema, "project");
const alice = { id: 10, login: "alice" },
  bob = { id: 20, login: "bob" };
const owner = v.parse(PrincipalIdSchema, "owner");
const actor = { id: owner, environmentId: "env" as never, allows: () => true };
const pull = { repository, number: 7 };
const file = (filename: string, extra: Partial<FileScript> = {}): FileScript => ({
  filename,
  status: "modified",
  additions: 1,
  deletions: 0,
  patch: "@@ -1 +1 @@\n-old\n+new",
  ...extra,
});
function setup() {
  const objects = scriptedObjects();
  const peer = pullPeer({
    owner: "team",
    name: "widget",
    id: 101,
    objects,
    pageSize: { files: 2, comments: 2, replies: 2, list: 2 },
  });
  peer.pulls.set(7, {
    number: 7,
    title: "Seven",
    user: alice,
    head,
    base,
    files: [file("src/a.ts"), file("src/b.ts"), file("src/c.ts")],
  });
  const accounts = peerAccounts(peer, remote, repository, { id: "10", login: "alice" });
  const clock = { now: 1_000_000 };
  const rows: string[] = [];
  const reads = new PullReads({ accounts, marks: () => rows, now: () => clock.now });
  const page = (
    part: Parameters<PullReads["readPullPage"]>[0]["part"],
    cursor: string | null = null,
    extra: object = {},
  ) => reads.readPullPage({ actor, projectId, pull, headOid: head, part, cursor, ...extra });
  return { objects, peer, accounts, clock, rows, reads, page };
}
function part<K extends ForgePullPage["kind"]>(page: ForgePullPage | null, kind: K) {
  if (page?.kind !== kind) throw Error(`Expected ${kind}, got ${JSON.stringify(page)}`);
  return page as Extract<ForgePullPage, { kind: K }>;
}

test("a changed head invalidates the second page", async () => {
  const f = setup();
  const first = part(await f.page("files"), "files");
  expect(first.files.map((row) => row.key.path)).toEqual(["src/a.ts", "src/b.ts"]);
  expect(first.baseOid).toBe(base);
  expect(first.nextCursor).not.toBeNull();
  expect(first.files[0]?.key).toEqual({ accountId: "10", pull, headOid: head, path: "src/a.ts" });

  const held = f.peer.hold((call) => /\/pulls\/7\/files\?.*page=2/.test(call.path));
  const second = f.page("files", first.nextCursor);
  expect(await held.reached).toMatchObject({ head });
  const script = f.peer.pulls.get(7);
  if (!script) throw Error("Missing pull request");
  script.head = moved;
  script.files = [file("src/z.ts")];
  held.release();
  expect(await second).toEqual({ kind: "staleRevision", headOid: moved, baseOid: base });

  // A refused page is asked again and still refused. The first page stays a view of the old head.
  expect(await f.page("files", first.nextCursor)).toMatchObject({ kind: "staleRevision" });
  expect(part(await f.page("files"), "files")).toEqual(first);
  expect(await f.page("files", null, { refresh: true })).toMatchObject({
    kind: "staleRevision",
    headOid: moved,
  });
  const fresh = part(
    await f.reads.readPullPage({
      actor,
      projectId,
      pull,
      headOid: moved,
      part: "files",
      cursor: null,
    }),
    "files",
  );
  expect(fresh.files.map((row) => row.key)).toEqual([
    { accountId: "10", pull, headOid: moved, path: "src/z.ts" },
  ]);
  expect(fresh.nextCursor).toBeNull();
}, 30000);

test("account, part, pull request and head mismatches cannot reuse a cursor", async () => {
  const f = setup();
  f.peer.pulls.set(8, { number: 8, title: "Eight", user: bob, head, base, files: [] });
  const first = part(await f.page("files"), "files");
  const cursor = first.nextCursor;
  if (!cursor) throw Error("Missing continuation");
  const before = f.accounts.calls.length;
  const invalid = { kind: "invalidCursor" } as const;
  expect(await f.page("commits", cursor)).toEqual(invalid);
  expect(await f.page("reviewThread", null)).toEqual(invalid);
  expect(await f.page("files", "not-a-cursor")).toEqual(invalid);
  const again = { actor, projectId, part: "files", cursor } as const;
  expect(
    await f.reads.readPullPage({ ...again, pull: { repository, number: 8 }, headOid: head }),
  ).toEqual(invalid);
  expect(await f.reads.readPullPage({ ...again, pull, headOid: moved })).toEqual(invalid);
  f.accounts.state.account = { id: "20", login: "bob" };
  expect(await f.reads.readPullPage({ ...again, pull, headOid: head })).toEqual(invalid);
  expect(f.accounts.calls.length).toBe(before);
  f.accounts.state.account = { id: "10", login: "alice" };
  expect(part(await f.page("files", cursor), "files").files.map((row) => row.key.path)).toEqual([
    "src/c.ts",
  ]);
  // The project now resolves to another repository than the one the page was shown for.
  f.accounts.state.repository = { ...repository, id: "999" };
  expect(await f.page("files", cursor)).toEqual({
    kind: "repositoryChanged",
    repository: { ...repository, id: "999" },
  });
  const hidden = { ...actor, allows: () => false };
  expect(await f.reads.readPullPage({ ...again, actor: hidden, pull, headOid: head })).toBeNull();
}, 30000);

test("an approval and a placeholder remain identifiable", async () => {
  const f = setup();
  f.peer.checks.set(head, {
    runs: [
      {
        id: 1,
        name: "unit",
        status: "completed",
        conclusion: "success",
        html_url: "https://one.example/team/widget/runs/1",
        started_at: "2026-01-02T03:04:05Z",
        completed_at: "2026-01-02T03:05:05Z",
        check_suite: { id: 11 },
      },
      { id: 4, name: "lint", status: "in_progress", conclusion: null, check_suite: { id: 11 } },
    ],
    statuses: [{ id: 5, context: "legacy/ci", state: "failure", target_url: null }],
    workflowRuns: [
      { id: 2, name: "Fork CI", status: "action_required", conclusion: null, check_suite_id: 12 },
      { id: 3, name: "Done", status: "completed", conclusion: "success", check_suite_id: 11 },
    ],
    suites: [
      { id: 11, conclusion: null, latest_check_runs_count: 2, app: { name: "Actions" } },
      { id: 12, conclusion: null, latest_check_runs_count: 0, app: { name: "Actions" } },
      { id: 13, conclusion: null, latest_check_runs_count: 0, app: { name: "Third party" } },
    ],
  });
  const read = () => f.reads.readPullChecks({ actor, projectId, pull, headOid: head });
  const checks = await read();
  if (checks?.kind !== "checks") throw Error("Expected checks");
  expect(checks.checks.map((row) => [row.kind, row.id, row.name])).toEqual([
    ["run", "1", "unit"],
    ["run", "4", "lint"],
    ["status", "5", "legacy/ci"],
    ["awaitingApproval", "2", "Fork CI"],
    ["placeholder", "13", "Third party"],
  ]);
  expect(checks.checks[0]).toMatchObject({
    status: "completed",
    conclusion: "success",
    suiteId: "11",
    startedAt: Date.parse("2026-01-02T03:04:05Z"),
  });
  expect(checks.counts).toEqual({
    passed: 1,
    failed: 1,
    pending: 1,
    other: 0,
    awaitingApproval: 1,
    placeholders: 1,
  });
  expect(checks.sources).toEqual({
    runs: "complete",
    statuses: "complete",
    approvals: "complete",
    placeholders: "complete",
  });

  const asked = f.accounts.calls.length;
  expect(await read()).toEqual(checks);
  expect(f.accounts.calls.length).toBe(asked);
  f.clock.now += PULL_CACHE_MS.checks + 1;
  expect(await read()).toMatchObject({ kind: "checks", readAt: f.clock.now });
  expect(f.accounts.calls.length).toBeGreaterThan(asked);
  expect(await f.reads.readPullChecks({ actor, projectId, pull, headOid: moved })).toEqual({
    kind: "staleRevision",
    headOid: head,
    baseOid: base,
  });
}, 30000);

test("a headless legacy row supplies no baseline", async () => {
  const f = setup();
  f.objects.commit(head, { src: { "a.ts": "new bytes\n" } });
  f.objects.commit(base, { src: { "old.ts": "old bytes\n" } });
  const key: ForgeFileKey = { accountId: "10", pull, headOid: head, path: "src/a.ts" };
  const value = {
    kind: "blob",
    oid: v.parse(GitObjectIdSchema, blobId(Buffer.from("new bytes\n"))),
    mode: "100644",
  } as const;
  const read = () =>
    f.reads.readPullFile({
      actor,
      projectId,
      file: key,
      left: { baseOid: base, path: "src/a.ts" },
    });
  const opened = await read();
  if (opened?.kind !== "read") throw Error("Expected a file");
  expect(opened.key).toEqual(key);
  expect(opened.right).toEqual({
    commit: head,
    path: "src/a.ts",
    value,
    content: { kind: "bytes", base64: Buffer.from("new bytes\n").toString("base64"), size: 10 },
  });
  expect(opened.left).toEqual({
    commit: base,
    path: "src/a.ts",
    value: { kind: "deleted" },
    content: { kind: "unavailable", reason: "deleted" },
  });
  expect(opened).toMatchObject({ mark: { kind: "unmarked" }, markVersion: "0", legacy: "none" });

  const { headOid: _, ...headless } = key;
  const row = { owner, version: "3", mark: { kind: "marked", value } };
  const legacy = JSON.stringify({ ...row, file: headless });
  f.rows.push(legacy);
  expect(await read()).toMatchObject({
    mark: { kind: "unmarked" },
    markVersion: "0",
    legacy: "noBaseline",
  });
  expect(f.rows).toEqual([legacy]);

  // A row saved under this exact key is the mark. One saved under another head is not.
  f.rows.push(JSON.stringify({ ...row, file: { ...key, headOid: moved } }));
  expect(await read()).toMatchObject({ mark: { kind: "unmarked" }, legacy: "noBaseline" });
  f.rows.push(JSON.stringify({ ...row, file: key }));
  expect(await read()).toMatchObject({
    mark: { kind: "marked", value },
    markVersion: "3",
    legacy: "noBaseline",
  });
  f.rows.splice(1);
  f.rows.push("{not json", JSON.stringify({ ...row, file: { ...headless, pull: "seven" } }));
  expect(await read()).toMatchObject({
    mark: { kind: "unmarked" },
    markVersion: "0",
    legacy: "invalid",
  });

  // An answer the platform withholds is not a deletion, and another account's key is not read.
  const missing = await f.reads.readPullFile({
    actor,
    projectId,
    file: { ...key, headOid: moved },
    left: null,
  });
  expect(missing).toMatchObject({
    right: { value: { kind: "noAnswer" }, content: { kind: "unavailable", reason: "noAnswer" } },
    left: null,
  });
  expect(
    await f.reads.readPullFile({
      actor,
      projectId,
      file: { ...key, accountId: "20" },
      left: null,
    }),
  ).toEqual({ kind: "accountChanged", accountId: "10" });
}, 30000);

test("changed files keep their category, side, counts and patch evidence", async () => {
  const f = setup();
  f.objects.commit(head, {
    ".gitattributes":
      "# generated clients\ngen/** linguist-generated\n*.snap linguist-generated=true\ngen/keep.ts -linguist-generated\n",
  });
  const script = f.peer.pulls.get(7);
  if (!script) throw Error("Missing pull request");
  script.files = [
    file("src/api.ts"),
    file("src/api.test.ts", { status: "added" }),
    file("src/__mocks__/api.ts", { status: "removed", additions: 0, deletions: 4 }),
    file("gen/client.ts"),
    file("gen/keep.ts"),
    file("ui/view.snap", { additions: null, deletions: null, patch: null }),
    file("docs/guide.txt"),
    file("NOTES.rst", {
      status: "renamed",
      previous_filename: "OLD.rst",
      additions: 0,
      patch: null,
    }),
  ];
  const seen = [];
  let cursor: string | null = null;
  const truncated: boolean[] = [];
  do {
    const page: Extract<ForgePullPage, { kind: "files" }> = part(
      await f.page("files", cursor),
      "files",
    );
    seen.push(...page.files);
    truncated.push(page.truncated);
    cursor = page.nextCursor;
  } while (cursor);
  expect(seen.map((row) => [row.key.path, row.category, row.side])).toEqual([
    ["src/api.ts", "code", "both"],
    ["src/api.test.ts", "test", "right"],
    ["src/__mocks__/api.ts", "mock", "left"],
    ["gen/client.ts", "generated", "both"],
    ["gen/keep.ts", "code", "both"],
    ["ui/view.snap", "generated", "both"],
    ["docs/guide.txt", "docs", "both"],
    ["NOTES.rst", "docs", "both"],
  ]);
  expect(seen[5]).toMatchObject({
    additions: null,
    deletions: null,
    patch: { kind: "unavailable" },
  });
  expect(seen[7]).toMatchObject({
    key: { path: "NOTES.rst" },
    previousPath: "OLD.rst",
    status: "renamed",
    additions: 0,
    deletions: 0,
    patch: { kind: "unavailable" },
  });
  // Only the page whose patch is missing for a file with unknown counts reports truncation.
  expect(truncated).toEqual([false, false, true, false]);
  expect(seen[0]?.patch).toEqual({ kind: "text", text: "@@ -1 +1 @@\n-old\n+new" });

  expect(classifyPullFile("a/tests/x.py", false)).toBe("test");
  expect(classifyPullFile("a/__tests__/x.js", false)).toBe("test");
  expect(classifyPullFile("a/x.spec.ts", false)).toBe("test");
  expect(classifyPullFile("__mocks__/x.test.ts", false)).toBe("mock");
  expect(classifyPullFile("__mocks__/x.test.ts", true)).toBe("generated");
  expect(classifyPullFile("pkg/docs/x.ts", false)).toBe("code");
  expect(classifyPullFile("README.md", false)).toBe("docs");
  expect(classifyPullFile("testing/contest.ts", false)).toBe("code");
  const generated = generatedPaths("bun.lock linguist-generated\n/dist/ linguist-generated\n");
  expect([generated("bun.lock"), generated("a/bun.lock"), generated("src/dist/x")]).toEqual([
    true,
    true,
    false,
  ]);
}, 30000);

test("a pull request resolves by number or address inside the project's repository", async () => {
  const f = setup();
  f.peer.pulls.set(8, {
    number: 8,
    title: "Eight",
    user: bob,
    reviewers: [10],
    head: moved,
    base,
    updatedAt: "2026-02-02T00:00:00Z",
  });
  f.peer.pulls.set(9, { number: 9, title: "Nine", user: bob, head: moved, base, locked: true });
  const lookup = (locator: Parameters<PullReads["readPull"]>[0]["locator"], refresh = false) =>
    f.reads.readPull({ actor, projectId, locator, refresh });
  const byNumber = await lookup({ kind: "number", number: 7 });
  if (byNumber?.kind !== "found") throw Error("Expected a pull request");
  expect(byNumber.detail).toMatchObject({
    pull,
    title: "Seven",
    state: "open",
    author: { id: "10", login: "alice" },
    headOid: head,
    baseOid: base,
    source: { repository, name: "feature-7" },
    target: { repository, name: "main" },
    counts: { changedFiles: 3 },
  });
  expect(byNumber.detail.actions).toEqual([
    {
      action: "checkout",
      requires: ["thread.view", "workspace.change"],
      platform: { kind: "available" },
    },
    { action: "comment", requires: ["workspace.change"], platform: { kind: "available" } },
    {
      action: "review",
      requires: ["workspace.change"],
      platform: { kind: "unavailable", reason: "ownPullRequest" },
    },
    { action: "edit", requires: ["workspace.change"], platform: { kind: "available" } },
  ]);
  const address = "https://one.example/Team/Widget/pull/7/files";
  expect(await lookup({ kind: "url", url: address })).toEqual(byNumber);

  const asked = f.accounts.calls.length;
  expect(await lookup({ kind: "url", url: "https://two.example/team/widget/pull/7" })).toEqual({
    kind: "foreignLocator",
    reason: "host",
  });
  expect(await lookup({ kind: "url", url: "one.example/team/widget/pull/7" })).toEqual({
    kind: "invalidLocator",
  });
  expect(f.accounts.calls.length).toBe(asked);
  expect(await lookup({ kind: "url", url: "https://one.example/other/widget/pull/7" })).toEqual({
    kind: "foreignLocator",
    reason: "repository",
  });
  expect(f.accounts.calls.slice(asked)).toEqual(["GET /repos/other/widget"]);
  expect(await lookup({ kind: "number", number: 404 })).toMatchObject({
    kind: "unavailable",
    reason: "notVisible",
  });
  for (const text of [
    "https://user@one.example/team/widget/pull/7",
    "https://one.example:8443/team/widget/pull/7",
    "http://one.example/team/widget/pull/7",
    "https://one.example/team/widget/issues/7",
    "https://one.example/team/../pull/7",
    "https://one.example/team/widget/pull/0",
  ])
    expect(parsePullAddress(text)).toBeNull();

  const list = (filter: "authored" | "reviewRequested", cursor: string | null = null) =>
    f.reads.listPulls({ actor, projectId, filter, cursor });
  const authored = await list("authored");
  const requested = await list("reviewRequested");
  if (authored?.kind !== "listed" || requested?.kind !== "listed") throw Error("Expected lists");
  // One platform page of two holds pull requests 8 and 7 or 9. The filter never hides the continuation.
  expect(requested.pulls.map((row) => row.pull.number)).toEqual([8]);
  expect(authored.nextCursor).not.toBeNull();
  const rest = await list("authored", authored.nextCursor);
  if (rest?.kind !== "listed") throw Error("Expected the last page");
  expect([...authored.pulls, ...rest.pulls].map((row) => row.pull.number)).toEqual([7]);
  expect(rest.nextCursor).toBeNull();
  expect(await list("reviewRequested", authored.nextCursor)).toEqual({ kind: "invalidCursor" });

  const locked = await lookup({ kind: "number", number: 9 });
  if (locked?.kind !== "found") throw Error("Expected the locked pull request");
  expect(locked.detail.actions.map((row) => row.platform.kind)).toEqual([
    "available",
    "available",
    "available",
    "available",
  ]);
  // A detail is shown from the cache until it is refreshed.
  const script = f.peer.pulls.get(7);
  if (!script) throw Error("Missing pull request");
  script.title = "Renamed";
  expect(await lookup({ kind: "number", number: 7 })).toEqual(byNumber);
  expect(await lookup({ kind: "number", number: 7 }, true)).toMatchObject({
    detail: { title: "Renamed" },
  });
}, 30000);

test("a discussion reports truncation and continues to older replies", async () => {
  const f = setup();
  const script = f.peer.pulls.get(7);
  if (!script) throw Error("Missing pull request");
  const at = "2026-01-02T03:04:05Z";
  script.comments = [1, 2, 3].map((id) => ({ id, user: bob, body: "comment " + id, at }));
  script.commits = [{ sha: head, message: "Change a\n\nBody", name: "Alice", date: at }];
  script.threads = [
    {
      id: "PRRT_one",
      path: "src/a.ts",
      line: 3,
      side: "RIGHT",
      comments: [
        { id: "c1", body: "oldest", author: bob, at },
        { id: "c2", body: "middle", author: alice, at, replyTo: "c1" },
        { id: "c3", body: "newest", author: bob, at, replyTo: "c1" },
      ],
    },
    {
      id: "PRRT_two",
      path: "src/b.ts",
      line: 1,
      side: "LEFT",
      resolved: true,
      comments: [{ id: "c4", body: "only", author: alice, at }],
    },
  ];
  const threads = part(await f.page("reviewThreads"), "reviewThreads");
  expect(threads.commentsTruncated).toBe(true);
  expect(threads.nextCursor).toBeNull();
  const [one, two] = threads.threads;
  expect(one).toMatchObject({
    id: "PRRT_one",
    path: "src/a.ts",
    line: 3,
    side: "right",
    resolved: false,
    commentsTruncated: true,
  });
  expect(one?.comments.map((row) => row.id)).toEqual(["c2", "c3"]);
  expect(two).toMatchObject({ id: "PRRT_two", side: "left", resolved: true, olderCursor: null });
  expect(two?.commentsTruncated).toBe(false);
  // The continuation of one thread is not a continuation of the thread listing.
  expect(await f.page("reviewThreads", one?.olderCursor ?? null)).toEqual({
    kind: "invalidCursor",
  });
  const older = part(await f.page("reviewThread", one?.olderCursor ?? null), "reviewThread");
  expect(older.thread).toMatchObject({
    id: "PRRT_one",
    commentsTruncated: false,
    olderCursor: null,
    comments: [{ id: "c1", body: "oldest", author: { id: "20", login: "bob" }, replyTo: null }],
  });

  const comments = part(await f.page("comments"), "comments");
  expect(comments.comments.map((row) => row.id)).toEqual(["1", "2"]);
  expect(comments.commentsTruncated).toBe(true);
  const last = part(await f.page("comments", comments.nextCursor), "comments");
  expect(last).toMatchObject({ commentsTruncated: false, nextCursor: null });
  expect(last.comments).toMatchObject([{ id: "3", author: { id: "20", login: "bob" } }]);
  const commits = part(await f.page("commits"), "commits");
  expect(commits.commits).toEqual([
    {
      oid: head,
      message: "Change a\n\nBody",
      author: null,
      authorName: "Alice",
      authoredAt: Date.parse(at),
    },
  ]);
  for (const page of [threads, older, comments, last, commits])
    expect(v.is(ForgePullPageSchema, page)).toBe(true);
}, 30000);

test("checking out a pull request needs workspace change on its thread", () => {
  const method = REQUEST_METHODS.checkoutForgePull;
  expect([method.permission, ...method.additionalPermissions, method.target]).toEqual([
    "workspace.change",
    "thread.view",
    "thread",
  ]);
  for (const name of [
    "listForgePulls",
    "readForgePull",
    "readForgePullChecks",
    "readForgePullPage",
    "readForgePullFile",
  ] as const)
    expect([REQUEST_METHODS[name].permission, REQUEST_METHODS[name].target]).toEqual([
      "thread.view",
      "project",
    ]);
  const request = {
    projectId,
    target: { kind: "project", projectId, directoryId: "d", generation: "1" },
    pull,
    headOid: head,
  };
  expect(v.safeParse(ForgePullCheckoutRequestSchema, request).success).toBe(false);
  expect(
    v.safeParse(ForgePullCheckoutRequestSchema, {
      ...request,
      target: { kind: "thread", threadId: "t", directoryId: "d", generation: "1" },
    }).success,
  ).toBe(true);
}, 30000);

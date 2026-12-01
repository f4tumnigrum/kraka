// Live cases 4; required groups ["1.", "2.", "3.", "4."]
import { expect, test } from "bun:test";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ForgePullPage } from "@kraka/protocol";
import {
  diffFiles,
  forgeAccount,
  forgeHost,
  otherUser,
  pullScenario,
  repository,
  type PullScenario,
} from "../fixtures/forge/forge-pull-live";
import { git } from "../fixtures/shared/seed-git";

const pull = { repository, number: 7 };
const at = "2026-01-02T03:04:05Z";
const base64 = (text: string) => Buffer.from(text).toString("base64");
/** One clean scripted pull request whose head is a real commit published as `refs/pull/7/head`. */
function seed(f: PullScenario, files: Record<string, string | null>) {
  const head = f.push(7, f.base, files, "Pull request head");
  f.peer.pulls.set(7, {
    number: 7,
    title: "Seven",
    body: "Body",
    user: forgeAccount,
    head,
    base: f.base,
    commits: [{ sha: head, message: "Pull request head", name: "Fixture", date: at }],
    files: diffFiles(f.author, f.base, head),
  });
  return head;
}
function page<K extends ForgePullPage["kind"]>(found: ForgePullPage, kind: K) {
  if (found.kind !== kind) throw Error(`Expected ${kind}, got ${JSON.stringify(found)}`);
  return found as Extract<ForgePullPage, { kind: K }>;
}
const api = (f: PullScenario) =>
  f.forge.ledger.flatMap((call) => (call.kind === "api" ? [call] : []));

test(
  "1. Lookup and checkout reach the supplied pull request head (J-4.4)",
  () =>
    pullScenario(async (f) => {
      const head = seed(f, { "src/app.ts": "export const app = 2;\n" });
      f.peer.pulls.set(8, {
        number: 8,
        title: "Eight",
        user: otherUser,
        reviewers: [forgeAccount.id],
        head,
        base: f.base,
      });
      f.peer.pulls.set(9, { number: 9, title: "Nine", user: otherUser, head, base: f.base });
      const { projectId } = f;
      const list = async (filter: string) => {
        const { list } = await f.request(
          "forge.pulls",
          { projectId, filter, cursor: null },
          "forgePulls",
        );
        if (list.kind !== "listed") throw Error(JSON.stringify(list));
        expect(list).toMatchObject({ accountId: String(forgeAccount.id), repository, filter });
        return list.pulls.map((row) => row.pull.number);
      };
      expect(await list("authored")).toEqual([7]);
      expect(await list("reviewRequested")).toEqual([8]);

      const lookup = async (locator: object) =>
        (await f.request("forge.pull", { projectId, locator }, "forgePull")).pull;
      const byNumber = await lookup({ kind: "number", number: 7 });
      if (byNumber.kind !== "found") throw Error(JSON.stringify(byNumber));
      expect(byNumber.detail).toMatchObject({
        pull,
        title: "Seven",
        body: "Body",
        state: "open",
        headOid: head,
        baseOid: f.base,
        author: { id: String(forgeAccount.id), login: forgeAccount.login },
      });
      expect(await lookup({ kind: "url", url: `https://${forgeHost}/team/widget/pull/7` })).toEqual(
        byNumber,
      );
      expect(await lookup({ kind: "url", url: "https://two.example/team/widget/pull/7" })).toEqual({
        kind: "foreignLocator",
        reason: "host",
      });
      expect(byNumber.detail.actions.map((row) => [row.action, row.platform.kind])).toEqual([
        ["checkout", "available"],
        ["comment", "available"],
        ["review", "unavailable"],
        ["edit", "available"],
      ]);
      expect(byNumber.detail.actions[0]?.requires).toEqual(["thread.view", "workspace.change"]);
      const commits = page(
        (
          await f.request(
            "forge.pullPage",
            { projectId, pull, headOid: head, part: "commits", cursor: null },
            "forgePullPage",
          )
        ).page,
        "commits",
      );
      expect(commits.commits.map((row) => [row.oid, row.message])).toEqual([
        [head, "Pull request head"],
      ]);

      const target = await f.thread();
      const before = git(f.project, "rev-parse", "HEAD");
      expect(before).not.toBe(head);
      const stale = await f.request(
        "forge.checkoutPull",
        { projectId, target, pull, headOid: f.base },
        "forgePullCheckout",
      );
      expect(stale.checkout).toEqual({ kind: "staleRevision", headOid: head, baseOid: f.base });
      expect(git(f.project, "rev-parse", "HEAD")).toBe(before);

      const command = f.command();
      const checkout = async () =>
        (
          await f.request(
            "forge.checkoutPull",
            { projectId, target, pull, headOid: head },
            "forgePullCheckout",
            command,
          )
        ).checkout;
      const done = await checkout();
      if (done.kind !== "checkedOut") throw Error(JSON.stringify(done));
      expect(done).toEqual({
        kind: "checkedOut",
        pull,
        headOid: head,
        path: realpathSync.native(f.project),
        head,
      });
      expect(git(done.path, "rev-parse", "HEAD")).toBe(head);
      expect(readFileSync(join(done.path, "src/app.ts"), "utf8")).toBe("export const app = 2;\n");
      // Only the pull request's own ref was fetched, into the environment's private namespace.
      const refs = git(f.project, "for-each-ref", "--format=%(refname) %(objectname)").split("\n");
      expect(refs.filter((ref) => ref.includes("/pulls/"))).toEqual([
        expect.stringMatching(new RegExp(`^refs/kraka/pulls/w-[^/]+/7 ${head}$`)),
      ]);
      expect(refs.some((ref) => ref.startsWith("refs/remotes/"))).toBe(false);
      // The same command answers from its receipt. The checkout is not moved a second time.
      git(f.project, "checkout", "--quiet", "--detach", before);
      expect(await checkout()).toEqual(done);
      expect(git(f.project, "rev-parse", "HEAD")).toBe(before);

      writeFileSync(join(f.project, "version.txt"), "edited locally\n");
      const refused = await f.request(
        "forge.checkoutPull",
        { projectId, target, pull, headOid: head },
        "forgePullCheckout",
      );
      expect(refused.checkout).toEqual({ kind: "refused", reason: "localChanges" });
      expect(git(f.project, "rev-parse", "HEAD")).toBe(before);
      for (const call of api(f)) expect([call.matched, call.version]).toEqual([true, "2026-03-10"]);
    }),
  120000,
);

test(
  "2. Checks and discussion keep approvals, placeholders and truncation apart (J-4.5, S-WORK-017, S-WORK-018)",
  () =>
    pullScenario(async (f) => {
      const head = seed(f, { "src/app.ts": "export const app = 2;\n" });
      const { projectId } = f;
      f.peer.checks.set(head, {
        runs: [
          {
            id: 1,
            name: "unit",
            status: "completed",
            conclusion: "success",
            check_suite: { id: 11 },
          },
        ],
        workflowRuns: [{ id: 2, name: "Fork CI", status: "action_required", check_suite_id: 12 }],
        suites: [
          { id: 11, conclusion: "success", latest_check_runs_count: 1, app: { name: "Actions" } },
          { id: 12, conclusion: null, latest_check_runs_count: 0, app: { name: "Actions" } },
          { id: 13, conclusion: null, latest_check_runs_count: 0, app: { name: "Deploy" } },
        ],
      });
      const { checks } = await f.request(
        "forge.pullChecks",
        { projectId, pull, headOid: head },
        "forgePullChecks",
      );
      if (checks.kind !== "checks") throw Error(JSON.stringify(checks));
      expect(checks.checks).toMatchObject([
        { kind: "run", id: "1", name: "unit", status: "completed", conclusion: "success" },
        { kind: "awaitingApproval", id: "2", name: "Fork CI" },
        { kind: "placeholder", id: "13", name: "Deploy" },
      ]);
      // Only the real success counts as passed.
      expect(checks.counts).toEqual({
        passed: 1,
        failed: 0,
        pending: 0,
        other: 0,
        awaitingApproval: 1,
        placeholders: 1,
      });
      expect(checks).toMatchObject({ pull, headOid: head, accountId: String(forgeAccount.id) });

      const script = f.peer.pulls.get(7);
      if (!script) throw Error("Missing pull request");
      script.threads = [
        {
          id: "PRRT_conversation",
          path: "src/app.ts",
          line: 1,
          side: "RIGHT",
          comments: [
            { id: "PRRC_1", body: "the older reply", author: otherUser, at },
            { id: "PRRC_2", body: "second", author: forgeAccount, at, replyTo: "PRRC_1" },
            { id: "PRRC_3", body: "third", author: otherUser, at, replyTo: "PRRC_1" },
          ],
        },
      ];
      const read = async (part: string, cursor: string | null) =>
        (
          await f.request(
            "forge.pullPage",
            { projectId, pull, headOid: head, part, cursor },
            "forgePullPage",
          )
        ).page;
      const threads = page(await read("reviewThreads", null), "reviewThreads");
      expect(threads.commentsTruncated).toBe(true);
      const [conversation] = threads.threads;
      expect(conversation?.comments.map((row) => row.body)).toEqual(["second", "third"]);
      expect(conversation).toMatchObject({
        id: "PRRT_conversation",
        path: "src/app.ts",
        side: "right",
        commentsTruncated: true,
      });
      const older = page(
        await read("reviewThread", conversation?.olderCursor ?? null),
        "reviewThread",
      );
      expect(older.thread).toMatchObject({
        id: "PRRT_conversation",
        commentsTruncated: false,
        olderCursor: null,
        comments: [
          {
            id: "PRRC_1",
            body: "the older reply",
            author: { id: String(otherUser.id), login: otherUser.login },
          },
        ],
      });
      expect(api(f).filter((call) => call.path === "/graphql").length).toBe(2);
    }),
  120000,
);

test(
  "3. Pinned patch pages never mix two heads (S-WORK-030)",
  () =>
    pullScenario(async (f) => {
      const source = "export const app = 2;\nexport const more = true;\n";
      const head = seed(f, {
        ".gitattributes": "gen/** linguist-generated\n",
        "version.txt": "second\n",
        "src/app.ts": source,
        "src/app.test.ts": "test\n",
        "src/__mocks__/api.ts": "mock\n",
        "gen/client.ts": "generated\n",
        "docs/guide.md": "# Guide\n",
      });
      const script = f.peer.pulls.get(7);
      const large = script?.files?.find((row) => row.filename === "gen/client.ts");
      if (!script || !large) throw Error("Missing scripted files");
      // The platform sends this patch as null, as it does for a change too large to show.
      large.patch = null;
      // A file that exists only in the local checkout was never pushed.
      writeFileSync(join(f.project, "local-only.ts"), "never pushed\n");
      const { projectId } = f;
      const files = async (headOid: string, cursor: string | null, refresh = false) =>
        (
          await f.request(
            "forge.pullPage",
            { projectId, pull, headOid, part: "files", cursor, refresh },
            "forgePullPage",
          )
        ).page;
      const first = page(await files(head, null), "files");
      expect(first.files.map((row) => [row.key.path, row.category])).toEqual([
        [".gitattributes", "code"],
        ["docs/guide.md", "docs"],
        ["gen/client.ts", "generated"],
      ]);
      expect(first.nextCursor).not.toBeNull();
      expect(first.truncated).toBe(true);
      expect(first.files[2]).toMatchObject({ patch: { kind: "unavailable" }, status: "added" });
      expect(first.baseOid).toBe(f.base);
      const keys = first.files.map((row) => row.key);
      for (const key of keys)
        expect(key).toMatchObject({ accountId: String(forgeAccount.id), pull, headOid: head });

      const held = f.peer.hold((call) => /\/pulls\/7\/files\?.*page=2/.test(call.path));
      const second = files(head, first.nextCursor);
      const reached = await held.reached;
      const next = f.push(7, head, { "src/app.ts": "export const app = 3;\n" }, "Second head");
      script.head = next;
      script.files = diffFiles(f.author, f.base, next);
      held.release();
      expect(await second).toEqual({ kind: "staleRevision", headOid: next, baseOid: f.base });
      const checkoutHead = git(f.project, "rev-parse", "HEAD");
      console.log(
        "Pinned patch observation",
        JSON.stringify({
          query: reached.path,
          requestedHead: reached.head,
          movedTo: next,
          keys,
          checkoutHead,
        }),
      );
      expect(reached).toEqual({
        path: "/repos/team/widget/pulls/7/files?per_page=50&page=2",
        head,
      });
      expect(checkoutHead).toBe(f.base);

      // The first page is still a view of the old head. A refresh finds the new one.
      const { pull: refreshed } = await f.request(
        "forge.pull",
        { projectId, locator: { kind: "number", number: 7 }, refresh: true },
        "forgePull",
      );
      expect(refreshed).toMatchObject({ kind: "found", detail: { headOid: next } });
      const listed = [];
      let truncated = false;
      for (let cursor: string | null = null; ; ) {
        const fresh: Extract<ForgePullPage, { kind: "files" }> = page(
          await files(next, cursor),
          "files",
        );
        listed.push(...fresh.files);
        truncated ||= fresh.truncated;
        cursor = fresh.nextCursor;
        if (!cursor) break;
      }
      expect(listed.map((row) => [row.key.path, row.category, row.side])).toEqual([
        [".gitattributes", "code", "right"],
        ["docs/guide.md", "docs", "right"],
        ["gen/client.ts", "generated", "right"],
        ["src/__mocks__/api.ts", "mock", "right"],
        ["src/app.test.ts", "test", "right"],
        ["src/app.ts", "code", "right"],
        ["version.txt", "code", "both"],
      ]);
      expect(truncated).toBe(false);
      expect(listed.every((row) => row.key.headOid === next)).toBe(true);
      expect(listed.some((row) => row.key.path === "local-only.ts")).toBe(false);
      expect(existsSync(join(f.project, "local-only.ts"))).toBe(true);
      expect(listed.at(-1)).toMatchObject({
        additions: 1,
        deletions: 1,
        patch: { kind: "text", text: "@@ -1 +1 @@\n-first\n\\ No newline at end of file\n+second" },
      });

      // The old key still reads the old head's bytes. The new key reads the new ones.
      const expand = async (headOid: string, path: string) => {
        const { file } = await f.request(
          "forge.pullFile",
          {
            projectId,
            file: { accountId: String(forgeAccount.id), pull, headOid, path },
            left: { baseOid: f.base, path },
          },
          "forgePullFile",
        );
        if (file.kind !== "read") throw Error(JSON.stringify(file));
        return file;
      };
      const old = await expand(head, "src/app.ts");
      expect(old.key).toEqual({ accountId: "10", pull, headOid: head, path: "src/app.ts" });
      expect(old.right).toEqual({
        commit: head,
        path: "src/app.ts",
        value: { kind: "blob", oid: f.oid(f.author, `${head}:src/app.ts`), mode: "100644" },
        content: { kind: "bytes", base64: base64(source), size: source.length },
      });
      expect(old.left).toMatchObject({
        commit: f.base,
        value: { kind: "deleted" },
        content: { kind: "unavailable", reason: "deleted" },
      });
      const current = await expand(next, "src/app.ts");
      expect(current.right.content).toEqual({
        kind: "bytes",
        base64: base64("export const app = 3;\n"),
        size: 22,
      });
      const version = await expand(next, "version.txt");
      expect([version.left?.content, version.right.content]).toEqual([
        { kind: "bytes", base64: base64("first"), size: 5 },
        { kind: "bytes", base64: base64("second\n"), size: 7 },
      ]);
      expect(version.left?.value).toEqual({
        kind: "blob",
        oid: f.oid(f.author, `${f.base}:version.txt`),
        mode: "100644",
      });
    }),
  120000,
);

test(
  "4. Legacy mark without a head supplies no baseline",
  () =>
    pullScenario(async (f) => {
      const head = seed(f, { "src/app.ts": "export const app = 2;\n", "src/other.ts": "x\n" });
      const { projectId } = f;
      const key = { accountId: String(forgeAccount.id), pull, path: "src/app.ts" };
      const value = {
        kind: "blob",
        oid: f.oid(f.author, `${head}:src/app.ts`),
        mode: "100644",
      } as const;
      // A genuine saved mark, complete except for the head it was made on.
      const legacy = JSON.stringify({
        owner: f.principalId,
        file: key,
        version: "2",
        mark: { kind: "marked", value },
      });
      f.storeMark("src/app.ts", "", legacy);
      f.storeMark("src/other.ts", "", '{"owner":');
      const before = f.storedMarks();
      const open = async (path: string) => {
        const { file } = await f.request(
          "forge.pullFile",
          { projectId, file: { ...key, path, headOid: head }, left: null },
          "forgePullFile",
        );
        if (file.kind !== "read") throw Error(JSON.stringify(file));
        return file;
      };
      const opened = await open("src/app.ts");
      expect(opened.key).toEqual({ ...key, headOid: head });
      expect(opened.right.value).toEqual(value);
      // The legacy evidence reads as no baseline. The fresh full key has no saved mark.
      expect(opened).toMatchObject({
        legacy: "noBaseline",
        mark: { kind: "unmarked" },
        markVersion: "0",
        left: null,
      });
      expect(await open("src/other.ts")).toMatchObject({
        legacy: "invalid",
        mark: { kind: "unmarked" },
        markVersion: "0",
      });
      expect(f.storedMarks()).toEqual(before);
      expect(before).toEqual([
        { path: "src/app.ts", head: "", data: legacy },
        { path: "src/other.ts", head: "", data: '{"owner":' },
      ]);
    }),
  120000,
);

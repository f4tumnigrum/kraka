// Live cases 4; required groups ["1.", "2.", "3.", "4."]
import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import * as v from "valibot";
import {
  GitObjectIdSchema,
  type CommandReceipt,
  type ForgeFileReading,
  type ForgePullPage,
  type ForgeReviewWrite,
} from "@kraka/protocol";
import {
  diffFiles,
  forgeAccount,
  otherUser,
  pullScenario,
  repository,
  type PullScenario,
} from "../fixtures/forge/forge-pull-live";
import type { ReviewPage } from "../fixtures/forge/forge-review-browser";
import { git } from "../fixtures/shared/seed-git";

const pull = { repository, number: 7 };
const at = "2026-01-02T03:04:05Z";
const accountId = String(forgeAccount.id);
const entry = "tools/fixtures/forge/forge-review-browser.ts";
const source = "line one\nline two\nline three\n";
type Device = PullScenario["first"];

/** A pull request by another user, so the logged-in account may review it. */
function seed(f: PullScenario, files: Record<string, string | null>) {
  const head = f.push(7, f.base, files, "Pull request head");
  f.peer.pulls.set(7, {
    number: 7,
    title: "Seven",
    body: "Body",
    user: otherUser,
    head,
    base: f.base,
    commits: [{ sha: head, message: "Pull request head", name: "Fixture", date: at }],
    files: diffFiles(f.author, f.base, head),
  });
  return head;
}
/** Moves the scripted pull request to a commit that is already published as its ref. */
function move(f: PullScenario, head: string) {
  const script = f.peer.pulls.get(7);
  if (!script) throw Error("Missing pull request");
  script.head = head;
  script.files = diffFiles(f.author, f.base, head);
}
function page<K extends ForgePullPage["kind"]>(found: ForgePullPage, kind: K) {
  if (found.kind !== kind) throw Error(`Expected ${kind}, got ${JSON.stringify(found)}`);
  return found as Extract<ForgePullPage, { kind: K }>;
}
/** Always asks the platform again, so nothing a write changed is answered from the cache. */
async function uncached<K extends ForgePullPage["kind"]>(
  f: PullScenario,
  headOid: string,
  part: K,
  device: Device = f.first,
) {
  const { projectId } = f;
  const found = await device.request(
    "forge.pullPage",
    { projectId, pull, headOid, part, cursor: null, refresh: true },
    "forgePullPage",
  );
  return page(found.page, part);
}
const key = (headOid: string, path: string) => ({
  accountId,
  pull,
  headOid: v.parse(GitObjectIdSchema, headOid),
  path,
});
async function value(f: PullScenario, headOid: string, path: string) {
  const { file } = await f.request(
    "forge.pullFile",
    { projectId: f.projectId, file: key(headOid, path), left: null },
    "forgePullFile",
  );
  if (file.kind !== "read") throw Error(JSON.stringify(file));
  const seen = file.right.value;
  if (seen.kind === "noAnswer") throw Error("The platform did not answer for " + path);
  return { ...file, seen };
}
function read(reading: ForgeFileReading) {
  if (reading.kind !== "read") throw Error(JSON.stringify(reading));
  return reading;
}
function published(write: ForgeReviewWrite) {
  if (write.kind !== "published") throw Error(JSON.stringify(write));
  return write;
}
const writes = (f: PullScenario) =>
  f.forge.ledger.filter(
    (call) => call.kind === "api" && call.method !== "GET" && call.path !== "/graphql",
  );

test(
  "1. Two heads and two devices keep each mark on the head it was made on",
  () =>
    pullScenario(async (f) => {
      const headA = seed(f, {
        "src/app.ts": source,
        "src/tool.sh": "#!/bin/sh\n",
        "docs/guide.md": "one\n",
      });
      const { threadId } = await f.thread();
      const a = key(headA, "src/app.ts");
      // The reviewer opens the file at A.
      const shown = await value(f, headA, "src/app.ts");
      expect(shown).toMatchObject({ mark: { kind: "unmarked" }, markVersion: "0" });
      const { seen } = shown;
      // The pull request moves to B, which only changes a document, before the reviewer clicks.
      const headB = f.push(7, headA, { "docs/guide.md": "two\n" }, "Second head");
      move(f, headB);
      const b = key(headB, "src/app.ts");

      const reading = async (file: object, compareHeadOid?: string, device: Device = f.first) =>
        read(
          (
            await device.request(
              "forge.fileReading",
              { threadId, file, ...(compareHeadOid ? { compareHeadOid } : {}) },
              "forgeFileReading",
            )
          ).reading,
        );
      const mark = (
        device: Device,
        file: object,
        baseVersion: string,
        state: object,
        commandId?: string,
      ) =>
        device.receipt("forge.markFile", { threadId, file, baseVersion, mark: state }, commandId);
      const saved = (receipt: CommandReceipt) => {
        if (receipt.kind !== "accepted" || receipt.result.kind !== "forgeFileReading")
          throw Error(JSON.stringify(receipt));
        return read(receipt.result.reading);
      };
      const original = f.command();
      const first = await mark(f.first, a, "0", { kind: "marked", value: seen }, original);
      expect(saved(first)).toMatchObject({
        principalId: f.principalId,
        file: a,
        version: "1",
        result: { kind: "equal", before: seen, now: seen },
      });
      expect(await reading(b)).toMatchObject({ version: "0", result: { kind: "unmarked" } });
      expect(await value(f, headB, "src/app.ts")).toMatchObject({
        mark: { kind: "unmarked" },
        markVersion: "0",
      });
      expect(await value(f, headA, "src/app.ts")).toMatchObject({
        mark: { kind: "marked", value: seen },
        markVersion: "1",
      });

      // Both heads hold the same bytes and mode for this path.
      expect(await reading(a, headB)).toMatchObject({
        file: a,
        version: "1",
        comparedHeadOid: headB,
        result: { kind: "equal", before: seen, now: seen },
      });
      // A third head changes the file's content and makes the script executable.
      const tool = key(headA, "src/tool.sh");
      const toolSeen = (await value(f, headA, "src/tool.sh")).seen;
      saved(await mark(f.first, tool, "0", { kind: "marked", value: toolSeen }));
      git(f.author, "checkout", "--quiet", "--detach", headB);
      writeFileSync(join(f.author, "src/app.ts"), source + "line four\n");
      git(f.author, "add", "--", "src/app.ts");
      git(f.author, "update-index", "--chmod=+x", "src/tool.sh");
      git(f.author, "commit", "--quiet", "-m", "Third head");
      git(f.author, "push", "--quiet", "--force", "origin", "HEAD:refs/pull/7/head");
      const headC = f.oid(f.author, "HEAD");
      expect((await reading(a, headC)).result).toMatchObject({
        kind: "changed",
        before: seen,
        now: { kind: "blob", oid: f.oid(f.author, `${headC}:src/app.ts`), mode: "100644" },
      });
      expect((await reading(tool, headC)).result).toEqual({
        kind: "changed",
        before: toolSeen,
        now: { kind: "blob", oid: f.oid(f.author, `${headA}:src/tool.sh`), mode: "100755" },
      });
      expect(await reading(key(headC, "src/app.ts"))).toMatchObject({
        version: "0",
        result: { kind: "unmarked" },
      });

      // A second browser of the same owner clears A at the version it reads.
      const second = await f.device();
      expect(await reading(a, undefined, second)).toMatchObject({ version: "1" });
      const stale = await mark(second, a, "0", { kind: "unmarked" });
      expect(stale).toMatchObject({ kind: "rejected", failure: { kind: "invalidState" } });
      expect(saved(await mark(second, a, "1", { kind: "unmarked" }))).toMatchObject({
        version: "2",
        result: { kind: "unmarked" },
      });
      // The original click, sent again, only answers with its first receipt.
      expect(await mark(f.first, a, "0", { kind: "marked", value: seen }, original)).toEqual(first);
      expect(await reading(a)).toMatchObject({ version: "2", result: { kind: "unmarked" } });
      expect(await mark(f.first, b, "0", { kind: "marked", value: seen }, original)).toMatchObject({
        kind: "rejected",
        failure: { kind: "idConflict" },
      });
      expect(saved(await mark(f.first, b, "0", { kind: "marked", value: seen }))).toMatchObject({
        file: b,
        version: "1",
      });
      expect(await reading(a)).toMatchObject({ version: "2", result: { kind: "unmarked" } });

      // An older row without a head gives no baseline and is left as it was.
      const legacy = JSON.stringify({
        owner: f.principalId,
        file: { accountId, pull, path: "docs/guide.md" },
        version: "3",
        mark: { kind: "marked", value: seen },
      });
      f.storeMark("docs/guide.md", "", legacy);
      expect(await reading(key(headB, "docs/guide.md"))).toMatchObject({
        version: "0",
        result: { kind: "noBaseline" },
        legacy: "noBaseline",
      });
      expect(new Set(f.storedMarks().map((row) => row.path + " " + row.head))).toEqual(
        new Set([
          "docs/guide.md ",
          "src/app.ts " + headA,
          "src/app.ts " + headB,
          "src/tool.sh " + headA,
        ]),
      );
      expect(f.storedMarks()[0]?.data).toBe(legacy);
      // Marks are the environment's own records. Nothing was written to the platform.
      expect(writes(f)).toEqual([]);
      expect(f.review.mutations).toEqual([]);
    }, entry),
  120000,
);

test(
  "2. Discussion actions are published once and read back (J-4.5, J-4.6)",
  () =>
    pullScenario(async (f) => {
      const head = seed(f, { "src/app.ts": source });
      const script = f.peer.pulls.get(7);
      if (!script) throw Error("Missing pull request");
      script.comments = [{ id: 41, user: otherUser, body: "Please review.", at }];
      script.threads = [
        {
          id: "PRRT_conversation",
          path: "src/app.ts",
          line: 2,
          side: "RIGHT",
          comments: [
            { id: "PRRC_1", body: "the older reply", author: otherUser, at },
            { id: "PRRC_2", body: "second", author: otherUser, at, replyTo: "PRRC_1" },
            { id: "PRRC_3", body: "third", author: otherUser, at, replyTo: "PRRC_1" },
          ],
        },
      ];
      const { projectId } = f;
      const { threadId } = await f.thread();
      const { pull: selected } = await f.request(
        "forge.pull",
        { projectId, locator: { kind: "number", number: 7 } },
        "forgePull",
      );
      if (selected.kind !== "found") throw Error(JSON.stringify(selected));
      expect(selected.detail).toMatchObject({ pull, headOid: head, state: "open" });
      // The discussion arrives in pages. The write addresses the thread ID the read returned.
      const listed = await uncached(f, head, "reviewThreads");
      const [conversation] = listed.threads;
      if (!conversation?.olderCursor) throw Error("Expected a truncated discussion");
      expect(listed.commentsTruncated).toBe(true);
      const older = page(
        (
          await f.request(
            "forge.pullPage",
            {
              projectId,
              pull,
              headOid: head,
              part: "reviewThread",
              cursor: conversation.olderCursor,
            },
            "forgePullPage",
          )
        ).page,
        "reviewThread",
      );
      expect(older.thread.comments.map((row) => row.id)).toEqual(["PRRC_1"]);

      const write = async (action: object, commandId = f.command()) =>
        (
          await f.request(
            "forge.reviewWrite",
            { threadId, pull, headOid: head, action },
            "forgeReviewWrite",
            commandId,
          )
        ).write;
      const comment = published(await write({ kind: "comment", body: "Reviewed from kraka." }));
      if (comment.publication.kind !== "comment") throw Error("Expected a comment");
      const { id } = comment.publication.comment;
      expect(comment).toMatchObject({ accountId, pull, proof: "response" });
      const readComment = async () =>
        (await uncached(f, head, "comments")).comments.filter((row) => row.id === id);
      expect(await readComment()).toEqual([comment.publication.comment]);
      expect(comment.publication.comment).toMatchObject({
        body: "Reviewed from kraka.",
        author: { id: accountId, login: forgeAccount.login },
      });

      const edited = published(
        await write({ kind: "editComment", commentId: id, body: "Reviewed, with one note." }),
      );
      if (edited.publication.kind !== "comment") throw Error("Expected a comment");
      expect(edited.publication.comment).toMatchObject({ id, body: "Reviewed, with one note." });
      expect((await readComment()).map((row) => row.body)).toEqual(["Reviewed, with one note."]);
      // Another author's comment cannot be edited, and nothing is sent for the attempt.
      expect(await write({ kind: "editComment", commentId: "41", body: "Changed" })).toEqual({
        kind: "refused",
        reason: "notAuthor",
        sent: false,
      });

      const replyId = f.command();
      const replyAction = { kind: "reply", discussionId: conversation.id, body: "Answered here." };
      const reply = published(await write(replyAction, replyId));
      if (reply.publication.kind !== "reply") throw Error("Expected a reply");
      const thread = async () => {
        const [found] = (await uncached(f, head, "reviewThreads")).threads;
        if (!found) throw Error("Missing discussion");
        return found;
      };
      const afterReply = await thread();
      expect(afterReply.comments.at(-1)).toMatchObject({
        id: reply.publication.comment.id,
        body: "Answered here.",
        author: { id: accountId },
      });
      expect(afterReply).toMatchObject({ id: conversation.id, resolved: false });
      // The same command asked again answers from its receipt.
      expect(await write(replyAction, replyId)).toEqual(reply);

      const resolved = published(await write({ kind: "resolve", discussionId: conversation.id }));
      expect(resolved.publication).toEqual({
        kind: "discussion",
        discussionId: conversation.id,
        resolved: true,
      });
      expect((await thread()).resolved).toBe(true);
      const reopened = published(await write({ kind: "reopen", discussionId: conversation.id }));
      expect(reopened.publication).toMatchObject({ resolved: false });
      expect((await thread()).resolved).toBe(false);

      expect(f.review.mutations).toEqual([
        { kind: "comment", pull: 7, commit: head, id },
        { kind: "edit", pull: 7, commit: head, id },
        {
          kind: "reply",
          pull: 7,
          commit: head,
          id: reply.publication.comment.id,
          discussion: conversation.id,
        },
        {
          kind: "resolve",
          pull: 7,
          commit: head,
          id: conversation.id,
          discussion: conversation.id,
        },
        { kind: "reopen", pull: 7, commit: head, id: conversation.id, discussion: conversation.id },
      ]);
    }, entry),
  120000,
);

test(
  "3. Anchors and decision are checked against the reviewed head",
  () =>
    pullScenario(async (f) => {
      const headA = seed(f, { "src/app.ts": source, "version.txt": "second\n" });
      const { threadId } = await f.thread();
      const files = async (headOid: string) => (await uncached(f, headOid, "files")).files;
      const anchor = async (headOid: string, path: string, side: string, line: number) => ({
        file: key(headOid, path),
        value: (await value(f, headOid, path)).seen,
        side,
        line,
      });
      const shown = await files(headA);
      expect(shown.map((row) => row.key)).toEqual([
        key(headA, "src/app.ts"),
        key(headA, "version.txt"),
      ]);
      const review = (headOid: string, comments: object[], commandId = f.command()) =>
        f.first.receipt(
          "forge.reviewWrite",
          {
            threadId,
            pull,
            headOid,
            action: { kind: "review", decision: "approve", body: "Ship it.", comments },
          },
          commandId,
        );
      const write = (receipt: CommandReceipt) => {
        if (receipt.kind !== "accepted" || receipt.result.kind !== "forgeReviewWrite")
          throw Error(JSON.stringify(receipt));
        return receipt.result.write;
      };
      // A line the pinned patch does not show.
      expect(
        write(
          await review(headA, [
            { anchor: await anchor(headA, "src/app.ts", "right", 2), body: "kept" },
            { anchor: await anchor(headA, "src/app.ts", "right", 9), body: "past the end" },
          ]),
        ),
      ).toEqual({ kind: "staleLine", anchors: [1] });
      expect(f.review.mutations).toEqual([]);
      expect(writes(f)).toEqual([]);

      // The head moves after the reviewer saw A and before the review is submitted.
      const viewed = [
        { anchor: await anchor(headA, "src/app.ts", "right", 2), body: "On the new file." },
        { anchor: await anchor(headA, "version.txt", "left", 1), body: "On the old line." },
      ];
      const headB = f.push(7, headA, { "src/app.ts": source + "line four\n" }, "Second head");
      move(f, headB);
      const moved = f.command();
      expect(write(await review(headA, viewed, moved))).toEqual({
        kind: "staleRevision",
        headOid: headB,
        baseOid: f.base,
      });
      expect(f.review.mutations).toEqual([]);
      expect(writes(f)).toEqual([]);

      // After a refresh the reviewer submits against B with anchors on both sides.
      expect((await files(headB)).map((row) => row.key.headOid)).toEqual([headB, headB]);
      const fresh = [
        { anchor: await anchor(headB, "src/app.ts", "right", 4), body: "On the new file." },
        { anchor: await anchor(headB, "version.txt", "left", 1), body: "On the old line." },
      ];
      const decided = f.command();
      const receipt = await review(headB, fresh, decided);
      const done = published(write(receipt));
      if (done.publication.kind !== "review") throw Error("Expected a review");
      expect(done).toMatchObject({ accountId, pull, proof: "response" });
      expect(done.publication).toMatchObject({
        commitOid: headB,
        decision: "approve",
        body: "Ship it.",
        comments: [
          { path: "src/app.ts", side: "right", line: 4, body: "On the new file." },
          { path: "version.txt", side: "left", line: 1, body: "On the old line." },
        ],
      });
      expect(await review(headB, fresh, decided)).toEqual(receipt);
      expect(f.review.mutations).toEqual([
        {
          kind: "review",
          pull: 7,
          commit: headB,
          id: done.publication.reviewId,
          decision: "APPROVED",
          anchors: [
            { path: "src/app.ts", side: "RIGHT", line: 4 },
            { path: "version.txt", side: "LEFT", line: 1 },
          ],
        },
      ]);
      expect(
        writes(f).map((call) => [call.kind === "api" && call.method, "path" in call && call.path]),
      ).toEqual([["POST", "/repos/team/widget/pulls/7/reviews"]]);
      // The inline comments are read back through the ordinary discussion pages.
      const threads = (await uncached(f, headB, "reviewThreads")).threads;
      expect(threads.map((row) => [row.path, row.side, row.line, row.comments[0]?.body])).toEqual([
        ["src/app.ts", "right", 4, "On the new file."],
        ["version.txt", "left", 1, "On the old line."],
      ]);
    }, entry),
  120000,
);

test(
  "4. Lost reply keeps the draft until the original comment is found",
  () =>
    pullScenario(async (f) => {
      const head = seed(f, { "src/app.ts": source });
      const { threadId } = await f.thread();
      const environmentId = f.credentials.identity.id;
      const commandId = f.command();
      const request = {
        threadId,
        pull,
        headOid: head,
        action: { kind: "comment", body: "Draft that must not be lost." },
      };
      type Api = typeof globalThis & { ReviewPage: ReviewPage };
      /** The page stores the draft, then submits it under the draft's own command ID. */
      const submit = (device: Device, input: { commandId: string; request: object }) =>
        device.client.evaluate(
          (client, sent) =>
            (globalThis as Api).ReviewPage.submit(
              client as never,
              sent.environmentId as never,
              sent.commandId as never,
              sent.request as never,
            ),
          { environmentId, ...input },
        );
      const write = (receipt: CommandReceipt) => {
        if (receipt.kind !== "accepted" || receipt.result.kind !== "forgeReviewWrite")
          throw Error(JSON.stringify(receipt));
        return receipt.result.write;
      };
      // The peer applies the comment, withholds it from every read and cuts the response short.
      const lost = f.review.cut(
        (call) => call.method === "POST" && call.path.endsWith("/issues/7/comments"),
        { conceal: true },
      );
      const sent = await submit(f.first, { commandId, request });
      const created = await lost.applied;
      expect(write(sent.receipt)).toEqual({ kind: "deliveryUnknown", platformIds: [] });
      expect(sent.released).toBe(false);
      expect(sent.pending).toMatchObject([{ commandId, request, delivery: "unknown" }]);

      // The page is opened again. The draft and its command ID come back from its storage.
      const reopened = await f.reopen(f.first.page);
      const kept = await reopened.page.evaluate(
        (id) => (globalThis as Api).ReviewPage.pending(id as never),
        environmentId,
      );
      expect(kept).toMatchObject([{ commandId, request, delivery: "unknown" }]);
      const [draft] = kept;
      if (!draft) throw Error("The draft was not kept");
      const again = await submit(reopened, { commandId: draft.commandId, request: draft.request });
      expect(write(again.receipt)).toEqual({ kind: "deliveryUnknown", platformIds: [] });
      expect(again.pending.length).toBe(1);
      expect((await uncached(f, head, "comments", reopened)).comments).toEqual([]);

      // The platform shows the original comment again. The same command finds it by its marker.
      f.review.reveal(created.id);
      const found = await submit(reopened, { commandId: draft.commandId, request: draft.request });
      const done = published(write(found.receipt));
      expect(done).toMatchObject({
        proof: "reconciled",
        publication: {
          kind: "comment",
          comment: { id: created.id, body: "Draft that must not be lost." },
        },
      });
      expect(found.released).toBe(true);
      expect(found.pending).toEqual([]);
      const comments = (await uncached(f, head, "comments", reopened)).comments;
      expect(comments.map((row) => [row.id, row.body])).toEqual([
        [created.id, "Draft that must not be lost."],
      ]);
      // One create reached the peer, however often the command was asked.
      expect(f.review.mutations).toEqual([
        { kind: "comment", pull: 7, commit: head, id: created.id },
      ]);
      expect(writes(f).length).toBe(1);
    }, entry),
  120000,
);

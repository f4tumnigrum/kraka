import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import {
  CommandIdSchema,
  FORGE_REVIEW_MARKER_PREFIX,
  GitObjectIdSchema,
  HostInstanceIdSchema,
  PrincipalIdSchema,
  encodeForgeReviewCommand,
  markForgeReviewBody,
  readForgeReviewBody,
  type CommandReceipt,
  type ForgeFileReading,
  type ForgeReviewAction,
  type ForgeReviewWrite,
  type RequestResult,
} from "@kraka/protocol";
import {
  blobId,
  pullPeer,
  scriptedObjects,
} from "../../../../tools/fixtures/shared/forge-pull-peer";
import { reviewAccounts, reviewPeer } from "../../../../tools/fixtures/shared/forge-review-peer";
import { removeFixtureState } from "../../../../tools/fixtures/shared/replay-process";
import { acceptFirstInput } from "../thread/thread-commands";
import { registerProject } from "../project/project-register-command";
import { openStore } from "../store-features/composition";
import { ForgeReviews } from "./forge-review";
import { patchLines } from "./forge-review-github";
import { openWriter } from "../store/writer";

const oid = (letter: string) => v.parse(GitObjectIdSchema, letter.repeat(40));
const headA = oid("a"),
  headB = oid("b"),
  headC = oid("c"),
  base = oid("d"),
  unread = oid("f");
const host = "one.example";
const repository = { platform: "github", host, id: "101" } as const;
const remote = { name: "origin", host, owner: "team", repository: "widget" } as const;
const alice = { id: 10, login: "alice" },
  bob = { id: 20, login: "bob" };
const pull = { repository, number: 7 };
const at = "2026-01-02T03:04:05Z";
const command = () => v.parse(CommandIdSchema, crypto.randomUUID());
const source = "one\ntwo\nthree\n";
const patch = "@@ -1,2 +1,3 @@\n one\n-old\n+two\n+three";
const blob = (text: string, mode = "100644") =>
  ({ kind: "blob", oid: v.parse(GitObjectIdSchema, blobId(Buffer.from(text))), mode }) as const;

async function fixture() {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "kraka-forge-review-")));
  const lock = await openWriter(
    dir,
    v.parse(HostInstanceIdSchema, crypto.randomUUID()),
    performance.now() + 3000,
  );
  if (lock.kind !== "writer") throw Error(lock.kind);
  const store = openStore(lock.lease);
  const environmentId = lock.lease.environmentId;
  const owner = v.parse(PrincipalIdSchema, "owner");
  const device = (id: string) => ({
    id: v.parse(PrincipalIdSchema, id),
    environmentId,
    allows: () => true,
  });
  const actor = device("owner");
  const root = join(dir, "project");
  mkdirSync(root);
  const registered = registerProject({
    transaction: store,
    actor,
    environmentId,
    realPath: root,
    commandId: command(),
  });
  if (registered.kind !== "accepted" || registered.result.kind !== "projectRegistered")
    throw Error("Project registration failed");
  const started = acceptFirstInput({
    transaction: store,
    verifiedActor: actor,
    commandId: command(),
    threadStart: {
      projectId: registered.result.project.id,
      worktreeId: null,
      content: { text: "thread", references: [], attachments: [] },
    },
  });
  if (started.kind !== "accepted" || started.result.kind !== "threadStarted")
    throw Error("Thread creation failed");
  const { threadId } = started.result;

  const objects = scriptedObjects();
  objects.commit(headA, { "a.ts": source, "gone.ts": "x\n" });
  objects.commit(headB, { "a.ts": source });
  // The same bytes with the executable bit, and one changed file, at a third head.
  objects.trees.set(headC, [
    { path: "a.ts", mode: "100755", type: "blob", sha: blob(source).oid },
    { path: "gone.ts", mode: "100644", type: "blob", sha: blob("y\n").oid },
  ]);
  const pulls = pullPeer({
    owner: "team",
    name: "widget",
    id: 101,
    objects,
    pageSize: { replies: 2 },
  });
  pulls.pulls.set(7, {
    number: 7,
    title: "Seven",
    user: bob,
    head: headA,
    base,
    files: [{ filename: "a.ts", status: "modified", additions: 2, deletions: 1, patch }],
    threads: [
      {
        id: "PRRT_one",
        path: "a.ts",
        line: 2,
        side: "RIGHT",
        comments: [{ id: "PRRC_1", body: "why?", author: bob, at }],
      },
    ],
  });
  const peer = reviewPeer(pulls, { owner: "team", name: "widget", account: alice });
  const accounts = reviewAccounts((call, body) => peer.routes(call, body), remote, repository, {
    id: "10",
    login: "alice",
  });
  const reviews = new ForgeReviews({ store, accounts });
  const key = (headOid: string, path = "a.ts") => ({
    accountId: "10",
    pull,
    headOid: v.parse(GitObjectIdSchema, headOid),
    path,
  });
  return {
    store,
    actor,
    owner,
    device,
    threadId,
    pulls,
    peer,
    accounts,
    reviews,
    key,
    async read(file: ReturnType<typeof key>, compareHeadOid?: string, as = owner, by = actor) {
      const reading = await reviews.readFileMark({
        actor: by,
        owner: as,
        request: { threadId, file, ...(compareHeadOid ? { compareHeadOid } : {}) } as never,
      });
      if (!reading) throw Error("Thread not visible");
      return reading;
    },
    mark(
      file: ReturnType<typeof key>,
      baseVersion: string,
      mark: object,
      commandId = command(),
      by = actor,
      as = owner,
    ) {
      return reviews.markFile({
        actor: by,
        owner: as,
        commandId,
        request: { threadId, file, baseVersion, mark } as never,
      });
    },
    async write(action: ForgeReviewAction, commandId = command(), headOid: string = headA) {
      return written(
        await reviews.submit({
          actor,
          commandId,
          request: { threadId, pull, headOid: v.parse(GitObjectIdSchema, headOid), action },
        }),
      );
    },
    rows: () =>
      store.db
        .query<{ owner: string; head: string; data: string }, []>(
          "SELECT owner,head,data FROM forge_file_marks ORDER BY owner,head",
        )
        .all(),
    async close() {
      store.db.close(true);
      lock.close();
      await removeFixtureState(dir);
    },
  };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
async function withFixture(run: (f: Fixture) => Promise<void>) {
  const f = await fixture();
  try {
    await run(f);
  } finally {
    await f.close();
  }
}
function result<K extends RequestResult["kind"]>(receipt: CommandReceipt, kind: K) {
  if (receipt.kind !== "accepted" || receipt.result.kind !== kind)
    throw Error(`Expected ${kind}, got ${JSON.stringify(receipt)}`);
  return receipt.result as Extract<RequestResult, { kind: K }>;
}
const reading = (receipt: CommandReceipt) => read(result(receipt, "forgeFileReading").reading);
function read(found: ForgeFileReading) {
  if (found.kind !== "read") throw Error(JSON.stringify(found));
  return found;
}
const written = (receipt: CommandReceipt) => result(receipt, "forgeReviewWrite").write;
function published(write: ForgeReviewWrite) {
  if (write.kind !== "published") throw Error(JSON.stringify(write));
  return write;
}
const failure = (receipt: CommandReceipt) =>
  receipt.kind === "rejected" ? receipt.failure.kind : receipt.kind;
const marked = (text: string) => ({ kind: "marked", value: blob(text) }) as const;

test(
  "moving HEAD leaves the old mark on its old key",
  () =>
    withFixture(async (f) => {
      const a = f.key(headA),
        b = f.key(headB);
      // The reviewer saw A. The pull request moves to B before the click arrives.
      const script = f.pulls.pulls.get(7);
      if (!script) throw Error("Missing pull request");
      script.head = headB;
      const first = command();
      const saved = await f.mark(a, "0", marked(source), first);
      expect(reading(saved)).toMatchObject({
        principalId: f.owner,
        file: a,
        version: "1",
        result: { kind: "equal", before: blob(source), now: blob(source) },
      });
      expect(read(await f.read(b))).toMatchObject({ version: "0", result: { kind: "unmarked" } });
      expect(f.rows().map((row) => row.head)).toEqual([headA]);

      // A second device of the same owner sees the same row and clears it at version 1.
      const phone = f.device("phone");
      expect(read(await f.read(a, undefined, f.owner, phone))).toMatchObject({ version: "1" });
      const stale = await f.mark(a, "0", { kind: "unmarked" }, command(), phone);
      expect(failure(stale)).toBe("invalidState");
      const cleared = await f.mark(a, "1", { kind: "unmarked" }, command(), phone);
      expect(reading(cleared)).toMatchObject({ version: "2", result: { kind: "unmarked" } });

      // The first device's original command only answers with its first receipt.
      expect(await f.mark(a, "0", marked(source), first)).toEqual(saved);
      expect(read(await f.read(a))).toMatchObject({ version: "2", result: { kind: "unmarked" } });
      // The same ID under another head, version or value is a different command.
      expect(failure(await f.mark(b, "0", marked(source), first))).toBe("idConflict");
      expect(failure(await f.mark(a, "2", marked(source), first))).toBe("idConflict");
      expect(failure(await f.mark(a, "0", { kind: "unmarked" }, first))).toBe("idConflict");
      // A new head starts its own count.
      expect(reading(await f.mark(b, "0", marked(source)))).toMatchObject({
        file: b,
        version: "1",
      });
      expect(read(await f.read(a))).toMatchObject({ version: "2", result: { kind: "unmarked" } });
      expect(f.rows().map((row) => [row.owner, row.head])).toEqual([
        ["owner", headA],
        ["owner", headB],
      ]);

      // Another owner and another account each have their own rows.
      const other = v.parse(PrincipalIdSchema, "other");
      expect(read(await f.read(b, undefined, other, f.device("other")))).toMatchObject({
        principalId: other,
        version: "0",
        result: { kind: "unmarked" },
      });
      f.accounts.state.account = { id: "20", login: "bob" };
      expect(await f.read(b)).toEqual({ kind: "accountChanged", accountId: "20" });
      expect(failure(await f.mark(b, "1", { kind: "unmarked" }))).toBe("invalidState");
      f.accounts.state.account = { id: "10", login: "alice" };
      f.accounts.state.repository = { ...repository, id: "202" };
      expect(failure(await f.mark(b, "1", { kind: "unmarked" }))).toBe("crossRepository");
      f.accounts.state.repository = repository;
      expect(read(await f.read(b))).toMatchObject({ version: "1", result: { kind: "equal" } });
      const blind = { ...f.actor, allows: () => false };
      expect(failure(await f.mark(b, "1", { kind: "unmarked" }, command(), blind))).toBe(
        "missingPermission",
      );
      expect(failure(await f.mark(b, "1", { kind: "noBaseline" }))).toBe("invalidState");
    }),
  60000,
);

test(
  "a changed mode needs another read",
  () =>
    withFixture(async (f) => {
      const a = f.key(headA),
        gone = f.key(headA, "gone.ts");
      await f.mark(a, "0", marked(source));
      await f.mark(gone, "0", { kind: "marked", value: blob("x\n") });
      const before = f.rows();
      // Equal bytes and mode at another head.
      expect(read(await f.read(a, headB))).toMatchObject({
        file: a,
        version: "1",
        comparedHeadOid: headB,
        result: { kind: "equal", before: blob(source), now: blob(source) },
      });
      // The same blob with another mode is a change.
      expect(read(await f.read(a, headC)).result).toEqual({
        kind: "changed",
        before: blob(source),
        now: blob(source, "100755"),
      });
      expect(read(await f.read(gone, headC)).result).toMatchObject({ kind: "changed" });
      // A proven deletion is a change. A head the platform cannot show is no answer.
      expect(read(await f.read(gone, headB)).result).toEqual({
        kind: "changed",
        before: blob("x\n"),
        now: { kind: "deleted" },
      });
      expect(read(await f.read(gone, unread)).result).toEqual({ kind: "noAnswer" });
      const deleted = f.key(headB, "gone.ts");
      await f.mark(deleted, "0", { kind: "marked", value: { kind: "deleted" } });
      expect(read(await f.read(deleted)).result).toEqual({
        kind: "equal",
        before: { kind: "deleted" },
        now: { kind: "deleted" },
      });
      expect(read(await f.read(deleted, unread)).result).toEqual({ kind: "noAnswer" });
      // The head being compared has no mark of its own, and comparing saved nothing.
      expect(read(await f.read(f.key(headC))).result).toEqual({ kind: "unmarked" });
      expect(f.rows().filter((row) => row.head !== headB)).toEqual(before);
    }),
  60000,
);

test(
  "a legacy mark needs a new baseline",
  () =>
    withFixture(async (f) => {
      const a = f.key(headA);
      const { headOid: _, ...headless } = a;
      const legacy = JSON.stringify({
        owner: f.owner,
        file: headless,
        version: "4",
        mark: marked(source),
      });
      const insert = (path: string, head: string, data: string) =>
        f.store.db
          .query(
            "INSERT INTO forge_file_marks(owner,account,host,repository,pull,path,head,data) VALUES(?,?,?,?,?,?,?,?)",
          )
          .run(f.owner, "10", host, "101", 7, path, head, data);
      insert("a.ts", "", legacy);
      expect(read(await f.read(a))).toMatchObject({
        version: "0",
        result: { kind: "noBaseline" },
        legacy: "noBaseline",
      });
      expect(read(await f.read(a, headC)).result).toEqual({ kind: "noBaseline" });
      expect(f.rows()).toEqual([{ owner: "owner", head: "", data: legacy }]);
      // A fresh explicit mark starts at version 0 and supplies the baseline. The old row stays.
      expect(reading(await f.mark(a, "0", marked(source)))).toMatchObject({ version: "1" });
      expect(read(await f.read(a, headC)).result).toMatchObject({ kind: "changed" });
      expect(f.rows()[0]).toEqual({ owner: "owner", head: "", data: legacy });

      // A row that cannot be read is neither used nor replaced.
      const gone = f.key(headA, "gone.ts");
      insert("gone.ts", headA, '{"owner":');
      expect(read(await f.read(gone))).toMatchObject({
        version: "0",
        result: { kind: "unmarked" },
        legacy: "invalid",
      });
      expect(failure(await f.mark(gone, "0", { kind: "marked", value: blob("x\n") }))).toBe(
        "invalidState",
      );
      expect(f.rows().some((row) => row.data === '{"owner":')).toBe(true);
    }),
  60000,
);

const anchor = (f: Fixture, side: "left" | "right", line: number, head: string = headA) => ({
  file: f.key(head),
  value: blob(source),
  side,
  line,
});
test(
  "a repeated review creates one result",
  () =>
    withFixture(async (f) => {
      const review = (comments: { anchor: ReturnType<typeof anchor>; body: string }[]) =>
        ({ kind: "review", decision: "requestChanges", body: "Please look.", comments }) as const;
      // A line the reviewed patch does not show, then a head that moved. Neither sends anything.
      expect(
        await f.write(
          review([
            { anchor: anchor(f, "right", 2), body: "fine" },
            { anchor: anchor(f, "right", 9), body: "nowhere" },
            { anchor: anchor(f, "left", 3), body: "nowhere either" },
          ]),
        ),
      ).toEqual({ kind: "staleLine", anchors: [1, 2] });
      expect(
        await f.write(
          review([{ anchor: { ...anchor(f, "right", 2), value: blob("z") }, body: "x" }]),
        ),
      ).toEqual({ kind: "refused", reason: "anchorMismatch", sent: false });
      const script = f.pulls.pulls.get(7);
      if (!script) throw Error("Missing pull request");
      script.head = headB;
      const moved = command();
      const wanted = review([
        { anchor: anchor(f, "right", 3), body: "new line" },
        { anchor: anchor(f, "left", 2), body: "old line" },
      ]);
      expect(await f.write(wanted, moved)).toEqual({
        kind: "staleRevision",
        headOid: headB,
        baseOid: base,
      });
      expect(f.peer.mutations).toEqual([]);

      // Nothing was reserved for that ID, so the same command goes through once the head is back.
      script.head = headA;
      const first = await f.reviews.submit({
        actor: f.actor,
        commandId: moved,
        request: { threadId: f.threadId, pull, headOid: headA, action: wanted },
      });
      const done = published(written(first));
      expect(done).toMatchObject({
        accountId: "10",
        pull,
        proof: "response",
        publication: {
          kind: "review",
          commitOid: headA,
          decision: "requestChanges",
          body: "Please look.",
          comments: [
            { path: "a.ts", side: "right", line: 3, body: "new line" },
            { path: "a.ts", side: "left", line: 2, body: "old line" },
          ],
        },
      });
      const again = () =>
        f.reviews.submit({
          actor: f.actor,
          commandId: moved,
          request: { threadId: f.threadId, pull, headOid: headA, action: wanted },
        });
      expect(await Promise.all([again(), again()])).toEqual([first, first]);
      expect(f.peer.mutations).toEqual([
        {
          kind: "review",
          pull: 7,
          commit: headA,
          id: done.publication.kind === "review" ? done.publication.reviewId : "",
          decision: "CHANGES_REQUESTED",
          anchors: [
            { path: "a.ts", side: "RIGHT", line: 3 },
            { path: "a.ts", side: "LEFT", line: 2 },
          ],
        },
      ]);
      expect(f.peer.reviews[0]?.body).toBe(
        markForgeReviewBody("Please look.", encodeForgeReviewCommand(moved)),
      );
      // The same ID with other text is another command.
      expect(
        failure(
          await f.reviews.submit({
            actor: f.actor,
            commandId: moved,
            request: {
              threadId: f.threadId,
              pull,
              headOid: headA,
              action: { ...wanted, body: "Changed." },
            },
          }),
        ),
      ).toBe("idConflict");
      // Reviewing one's own pull request, or without a word, is refused before anything is sent.
      expect(
        await f.write({ kind: "review", decision: "comment", body: " ", comments: [] }),
      ).toEqual({ kind: "refused", reason: "emptyReview", sent: false });
      script.user = alice;
      expect(await f.write(review([]))).toEqual({
        kind: "refused",
        reason: "ownPullRequest",
        sent: false,
      });
      expect(f.peer.mutations.length).toBe(1);
    }),
  60000,
);

test(
  "a lost answer stays unknown until its own marker is read",
  () =>
    withFixture(async (f) => {
      const id = command();
      const action = { kind: "comment", body: "Looks right to me." } as const;
      // The peer applies the comment, withholds it from every read and cuts the answer.
      const lost = f.peer.cut(
        (call) => call.method === "POST" && call.path.endsWith("/issues/7/comments"),
        { conceal: true },
      );
      const cut = f.reviews.submit({
        actor: f.actor,
        commandId: id,
        request: { threadId: f.threadId, pull, headOid: headA, action },
      });
      const applied = () => f.peer.mutations.filter((row) => row.kind === "comment");
      const created = await lost.applied;
      expect(written(await cut)).toEqual({ kind: "deliveryUnknown", platformIds: [] });
      // Another comment with the same words is not evidence.
      f.pulls.pulls.get(7)?.comments?.push({ id: 77, user: alice, body: action.body, at });
      expect(await f.write(action, id)).toEqual({ kind: "deliveryUnknown", platformIds: [] });
      expect(applied().length).toBe(1);

      f.peer.reveal(created.id);
      const found = published(await f.write(action, id));
      expect(found).toMatchObject({
        proof: "reconciled",
        publication: {
          kind: "comment",
          comment: { id: created.id, body: action.body, author: { id: "10", login: "alice" } },
        },
      });
      expect(await f.write(action, id)).toEqual(found);
      expect(applied().length).toBe(1);
      const stored = f.pulls.pulls.get(7)?.comments?.find((row) => String(row.id) === created.id);
      expect(readForgeReviewBody(stored?.body ?? "")).toEqual({
        body: action.body,
        marker: encodeForgeReviewCommand(id),
      });
      expect(
        await f.write({ kind: "comment", body: `x ${FORGE_REVIEW_MARKER_PREFIX}y -->` }),
      ).toEqual({ kind: "refused", reason: "reservedText", sent: false });
    }),
  60000,
);

test(
  "discussion writes are read back from the platform",
  () =>
    withFixture(async (f) => {
      const comment = published(await f.write({ kind: "comment", body: "First." }));
      if (comment.publication.kind !== "comment") throw Error("Expected a comment");
      const { id } = comment.publication.comment;
      const edit = command();
      const edited = published(
        await f.write({ kind: "editComment", commentId: id, body: "First, edited." }, edit),
      );
      expect(edited.publication).toMatchObject({
        kind: "comment",
        comment: { id, body: "First, edited." },
      });
      // The edit keeps the marker the comment was published with.
      const stored = f.pulls.pulls.get(7)?.comments?.find((row) => String(row.id) === id);
      expect(readForgeReviewBody(stored?.body ?? "").body).toBe("First, edited.");
      expect(readForgeReviewBody(stored?.body ?? "").marker).not.toBeNull();
      f.pulls.pulls.get(7)?.comments?.push({ id: 88, user: bob, body: "Bob's", at });
      expect(await f.write({ kind: "editComment", commentId: "88", body: "Mine now" })).toEqual({
        kind: "refused",
        reason: "notAuthor",
        sent: false,
      });
      expect(await f.write({ kind: "editComment", commentId: "404", body: "None" })).toEqual({
        kind: "refused",
        reason: "targetMissing",
        sent: false,
      });

      const reply = published(
        await f.write({ kind: "reply", discussionId: "PRRT_one", body: "Because." }),
      );
      expect(reply.publication).toMatchObject({
        kind: "reply",
        discussionId: "PRRT_one",
        comment: { body: "Because.", author: { id: "10" } },
      });
      expect(await f.write({ kind: "reply", discussionId: "PRRT_none", body: "?" })).toEqual({
        kind: "refused",
        reason: "targetMissing",
        sent: false,
      });
      const resolved = published(await f.write({ kind: "resolve", discussionId: "PRRT_one" }));
      expect(resolved.publication).toEqual({
        kind: "discussion",
        discussionId: "PRRT_one",
        resolved: true,
      });
      // Resolving what is already resolved is settled by reading. Nothing is sent.
      const before = f.peer.mutations.length;
      expect(published(await f.write({ kind: "resolve", discussionId: "PRRT_one" })).proof).toBe(
        "reconciled",
      );
      expect(f.peer.mutations.length).toBe(before);
      expect(
        published(await f.write({ kind: "reopen", discussionId: "PRRT_one" })).publication,
      ).toMatchObject({ resolved: false });
      expect(f.peer.mutations.map((row) => row.kind)).toEqual([
        "comment",
        "edit",
        "reply",
        "resolve",
        "reopen",
      ]);
      const blind = { ...f.actor, allows: () => false };
      expect(
        failure(
          await f.reviews.submit({
            actor: blind,
            commandId: command(),
            request: {
              threadId: f.threadId,
              pull,
              headOid: headA,
              action: { kind: "comment", body: "No." },
            },
          }),
        ),
      ).toBe("missingPermission");
    }),
  60000,
);

test("patch lines are counted on each side", () => {
  const lines = patchLines(
    "@@ -3,3 +3,4 @@ fn\n keep\n-drop\n+add\n+more\n last\n\\ No newline at end of file",
  );
  expect([...lines.left]).toEqual([3, 4, 5]);
  expect([...lines.right]).toEqual([3, 4, 5, 6]);
}, 30000);

test("the marker keeps the user's bytes and encodes any command ID", () => {
  const id = "a b%c/é~(1)";
  const encoded = encodeForgeReviewCommand(id);
  expect(encoded).toBe("a%20b%25c%2F%C3%A9%7E%281%29");
  expect(encodeForgeReviewCommand("7f3c-A_b.9")).toBe("7f3c-A_b.9");
  for (const body of ["", "text", "ends with CRLF\r\n", "two spaces  ", "line\n\nline"]) {
    const platform = markForgeReviewBody(body, encoded);
    expect(platform.endsWith(`${FORGE_REVIEW_MARKER_PREFIX}${encoded} -->`)).toBe(true);
    expect(readForgeReviewBody(platform)).toEqual({ body, marker: encoded });
  }
  expect(readForgeReviewBody("plain\ntext")).toEqual({ body: "plain\ntext", marker: null });
  expect(readForgeReviewBody(`${FORGE_REVIEW_MARKER_PREFIX}x --> trailing`).marker).toBeNull();
}, 30000);

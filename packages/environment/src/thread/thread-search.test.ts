import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import * as v from "valibot";
import {
  CommandIdSchema,
  EnvironmentIdSchema,
  ProjectIdSchema,
  HistoryPageSchema,
  PrincipalIdSchema,
  SyncPositionSchema,
  ThreadIdSchema,
  type SearchHit,
  type SearchLocator,
  type SearchPage,
  type SearchQuery,
  type ThreadId,
} from "@kraka/protocol";
import { forgePublicationTables, linkThreadPull } from "../forge/forge-publication-store";
import { ThreadJournal } from "./thread-journal";
import { searchPageSize, searchSnapshotMs } from "./thread-search";
import { ThreadSearch, refreshThreadPullLink, threadSearchTables } from "./thread-search-store";

const actor = v.parse(PrincipalIdSchema, "person");
const environmentId = v.parse(EnvironmentIdSchema, "environment");
const thread = (id: string) => v.parse(ThreadIdSchema, id);
const row = (value: unknown) => v.parse(HistoryPageSchema.entries.rows.item, value);

function fixture() {
  const db = new Database(":memory:", { strict: true });
  db.exec(
    `CREATE TABLE threads(id TEXT PRIMARY KEY,data TEXT NOT NULL); CREATE TABLE messages(id TEXT PRIMARY KEY,data TEXT NOT NULL); CREATE TABLE rounds(id TEXT PRIMARY KEY,data TEXT NOT NULL);
     CREATE TABLE projects(id TEXT PRIMARY KEY,path TEXT NOT NULL); CREATE TABLE managed_worktrees(id TEXT PRIMARY KEY,thread TEXT NOT NULL,data TEXT NOT NULL);`,
  );
  db.exec(forgePublicationTables);
  const journal = ThreadJournal.open(db, environmentId);
  db.exec(threadSearchTables);
  const search = new ThreadSearch({ db, sync: journal, writer: { environmentId } });
  let now = 1_000_000;
  search.clock = () => now;
  const hidden = new Set<string>();
  const access = {
    actor,
    visibility: "visible",
    canRead: (id: ThreadId) => !hidden.has(id),
  };
  const record = (rows: unknown[]) => db.transaction(() => journal.record(rows.map(row)))();
  return {
    db,
    journal,
    search,
    hidden,
    access,
    advanceClock(by: number) {
      now += by;
    },
    project(id: string, path: string) {
      db.run("INSERT INTO projects VALUES(?,?)", [id, path]);
    },
    thread(id: string, title = id, projectId = "project", lineage: unknown = { kind: "root" }) {
      const value = { id, projectId, worktreeId: null, title, lineage, version: "1" };
      db.run("INSERT INTO threads VALUES(?,?)", [id, JSON.stringify(value)]);
      record([{ objectType: "thread", value }]);
    },
    message(
      threadId: string,
      id: string,
      text: string,
      options: { person?: boolean; roundId?: string; version?: string } = {},
    ) {
      const roundId = options.roundId ?? null;
      record([
        {
          objectType: "message",
          value: {
            id,
            threadId,
            roundId,
            author:
              options.person === false
                ? { kind: "executor", id: "executor" }
                : { kind: "person", id: "person" },
            text,
            references: [],
            attachments: [],
            version: options.version ?? "1",
          },
        },
        ...(roundId
          ? [
              {
                objectType: "round",
                value: {
                  id: roundId,
                  threadId,
                  messageId: id,
                  place: "1",
                  attempt: {
                    attemptId: "attempt-" + roundId,
                    deliveryId: "delivery-" + roundId,
                    phase: { kind: "notDelivered", reason: "stopped", lateReceipt: null },
                  },
                  version: "1",
                },
              },
            ]
          : []),
      ]);
    },
    /** One claimed checkout of the thread. A thread that moved its checkout holds several. */
    branch(threadId: string, branch: string, claim = "worktree-" + threadId) {
      db.run("INSERT INTO managed_worktrees VALUES(?,?,?)", [
        claim,
        threadId,
        JSON.stringify({ claim: { branch } }),
      ]);
    },
    link(threadId: string, repository: string, number: number, name: string) {
      return linkThreadPull(db, {
        threadId: thread(threadId),
        pull: { repository: { platform: "github", host: "one.example", id: repository }, number },
        projectId: v.parse(ProjectIdSchema, "project"),
        url: `https://one.example/${name}/pull/${number}`,
        source: {
          repository: { platform: "github", host: "one.example", id: repository },
          name: "feature/" + threadId,
        },
        target: {
          repository: { platform: "github", host: "one.example", id: repository },
          name: "main",
        },
        title: "Pull " + number,
        repositoryName: name,
        lastState: "open",
        checkedAt: null,
        linkedAt: 1,
        origin: "explicit",
        commandId: v.parse(CommandIdSchema, "command"),
      });
    },
    read(query: SearchQuery, continuation: string | null = null) {
      const result = search.search({ ...access, query, continuation });
      if (result.kind !== "page") throw Error("Expected a page, got " + result.kind);
      return result.page;
    },
    drain(query: SearchQuery) {
      const pages: SearchPage[] = [];
      let page = this.read(query);
      pages.push(page);
      while (page.next) {
        page = this.read(query, page.next);
        pages.push(page);
      }
      return pages;
    },
    locate(locator: SearchLocator, timelineItems = true) {
      return search.locate({
        ...access,
        locator,
        shape: { timelineItems, directoryDiff: false, protocolMinor: 1 },
      });
    },
  };
}
const timelineHits = (page: SearchPage) =>
  page.hits.flatMap((hit) => (hit.kind === "timeline" ? [hit] : []));
const threadsOf = (hits: SearchHit[]): string[] =>
  hits.map((hit) => (hit.kind === "timeline" ? hit.locator.viewingThreadId : hit.threadId));
/** Identifiers are branded strings. The seeds they are compared with are plain text. */
const same = (actual: unknown, expected: unknown) => expect(actual).toEqual(expected);
const within = (threadId: string, text: string): SearchQuery => ({
  kind: "timeline",
  threadId: thread(threadId),
  text,
});
const across = (text: string): SearchQuery => ({ kind: "threads", text });

test("two messages with the same words reopen different source items", () => {
  const f = fixture();
  try {
    f.thread("notes");
    f.message("notes", "first", "Retry the upload after a timeout");
    f.message("notes", "second", "Retry the upload after a timeout");
    const page = f.read(within("notes", "retry the upload"));
    expect(page.coverage).toBe("complete");
    const hits = timelineHits(page);
    expect(hits.map((hit) => hit.locator.itemId)).toEqual(["first", "second"]);
    const [first, second] = hits.map((hit) => f.locate(hit.locator));
    if (first?.kind !== "located" || second?.kind !== "located") throw Error("Expected sources");
    expect(first.item).toMatchObject({ kind: "message", message: { id: "first" } });
    expect(second.item).toMatchObject({ kind: "message", message: { id: "second" } });
    expect(first.position).not.toBe(second.position);
    expect(first.locator.anchor).not.toBe(second.locator.anchor);
    // A locator that names the other item's position no longer describes one source.
    expect(f.locate({ ...first.locator, createdPosition: second.position })).toEqual({
      kind: "stale",
    });
  } finally {
    f.db.close(true);
  }
}, 30000);

test("an index rebuild cannot turn an incomplete scan into no matches", () => {
  const f = fixture();
  try {
    f.thread("old", "Old thread");
    f.message("old", "old-message", "the lantern protocol is here");
    const head = f.search.advance();
    // The reader is held at the position it had proven before the rebuild.
    f.search.rebuild();
    f.search.hold = v.parse(SyncPositionSchema, "0");
    const empty = f.read(across("lantern"));
    expect(empty.hits).toEqual([]);
    expect(empty.coverage).toBe("partial");
    expect(empty.next).not.toBeNull();
    const still = f.read(across("lantern"), empty.next);
    expect(still.hits).toEqual([]);
    expect(still.coverage).toBe("partial");
    f.search.hold = null;
    const found = f.read(across("lantern"), still.next);
    expect(found.coverage).toBe("complete");
    expect(found.snapshot.through).toBe(head);
    expect(timelineHits(found).map((hit) => hit.locator.itemId)).toEqual(["old-message"]);
  } finally {
    f.db.close(true);
  }
}, 30000);

test("a changed PR link disappears from a fresh query", () => {
  const f = fixture();
  try {
    f.thread("alpha");
    f.thread("beta");
    f.thread("gamma");
    f.link("alpha", "101", 7, "team/widget");
    f.link("beta", "101", 7, "team/widget");
    // The same number in another repository on the same host.
    f.link("gamma", "202", 7, "team/gadget");
    const byRepository = (page: SearchPage) =>
      page.hits.flatMap((hit) =>
        hit.kind === "pull" ? [[hit.link.pull.repository.id, hit.threadId, hit.field]] : [],
      );
    expect(byRepository(f.read(across("7")))).toEqual([
      ["101", "alpha", "number"],
      ["101", "beta", "number"],
      ["202", "gamma", "number"],
    ]);
    const widget = "https://one.example/team/widget/pull/7";
    expect(byRepository(f.read(across(widget)))).toEqual([
      ["101", "alpha", "url"],
      ["101", "beta", "url"],
    ]);
    expect(byRepository(f.read(across("https://ONE.example/team/gadget/pull/7")))).toEqual([
      ["202", "gamma", "url"],
    ]);
    // A hidden thread is filtered before the page counts or returns it.
    f.hidden.add("beta");
    const visible = f.read(across(widget));
    expect(byRepository(visible)).toEqual([["101", "alpha", "url"]]);
    expect(visible.checked).toBe(2);
    f.hidden.clear();
    // The repository was renamed. The link keeps its key and answers to the new address only.
    for (const id of ["alpha", "beta"])
      refreshThreadPullLink(
        f.db,
        {
          threadId: thread(id),
          pull: { repository: { platform: "github", host: "one.example", id: "101" }, number: 7 },
        },
        {
          repositoryName: "team/renamed",
          url: "https://one.example/team/renamed/pull/7",
          title: "Renamed",
          checkedAt: 5,
        },
      );
    expect(byRepository(f.read(across(widget)))).toEqual([]);
    const renamed = f.read(across("https://one.example/team/renamed/pull/7"));
    expect(byRepository(renamed)).toEqual([
      ["101", "alpha", "url"],
      ["101", "beta", "url"],
    ]);
    expect(renamed.hits.every((hit) => hit.kind === "pull" && hit.link.title === "Renamed")).toBe(
      true,
    );
    // An unlinked pair is gone from the next query.
    f.db.run("DELETE FROM thread_pull_links WHERE thread='alpha'");
    expect(byRepository(f.read(across("#7")))).toEqual([
      ["101", "beta", "number"],
      ["202", "gamma", "number"],
    ]);
  } finally {
    f.db.close(true);
  }
}, 30000);

test("a fork reads its parent's text up to the fork and nothing after it", () => {
  const f = fixture();
  try {
    f.thread("parent");
    f.message("parent", "before", "ship the harbor change", { roundId: "round-1" });
    f.search.commitPlan({
      threadId: thread("parent"),
      planId: "plan-before",
      roundId: null,
      items: [{ id: "1", text: "Survey the harbor wall", state: "pending" }],
    });
    f.message("parent", "inside", "second harbor note", { roundId: "round-1" });
    f.thread("fork", "fork", "project", {
      kind: "fork",
      parentThreadId: "parent",
      sourceRoundId: "round-1",
      sideChat: false,
    });
    f.message("parent", "after", "harbor work after the fork", { roundId: "round-2" });
    f.message("fork", "own", "the fork's own harbor message");
    const page = f.read(within("fork", "harbor"));
    expect(page.coverage).toBe("complete");
    expect(
      timelineHits(page).map((hit) => [
        hit.locator.sourceThreadId,
        hit.field,
        hit.locator.itemId,
        hit.locator.viewingThreadId,
      ]),
    ).toEqual([
      ["parent", "message", "before", "fork"],
      ["parent", "plan", "plan-before", "fork"],
      ["parent", "message", "inside", "fork"],
      ["fork", "message", "own", "fork"],
    ]);
    const parent = timelineHits(f.read(within("parent", "after the fork")))[0];
    if (!parent) throw Error("Expected the parent's later message");
    expect(f.locate(parent.locator).kind).toBe("located");
    // The same source is outside the fork's authorized timeline.
    expect(f.locate({ ...parent.locator, viewingThreadId: thread("fork") })).toEqual({
      kind: "unavailable",
    });
    const plan = timelineHits(page)[1];
    if (!plan) throw Error("Expected the inherited plan");
    const located = f.locate(plan.locator);
    if (located.kind !== "located" || located.item.kind !== "plan") throw Error("Expected a plan");
    expect(located.item.plan.items[0]?.text).toBe("Survey the harbor wall");
    expect(located.position).toBe(plan.locator.createdPosition);
    const history = f.journal.history(
      {
        threadId: thread("fork"),
        environmentId,
        canRead: () => true,
        timelineItems: true,
        protocolMinor: 1,
      },
      "visible",
      actor,
      located.locator.anchor,
    );
    expect(
      history?.rows.flatMap((item): string[] =>
        item.objectType === "message" ? [item.value.id] : [],
      ),
    ).toContain("before");
    // A parent the caller cannot read hides the inherited sources.
    f.hidden.add("parent");
    expect(threadsOf(f.read(within("fork", "harbor")).hits)).toEqual(["fork"]);
    expect(f.locate(plan.locator)).toEqual({ kind: "unavailable" });
  } finally {
    f.db.close(true);
  }
}, 30000);

test("every claimed branch of a thread finds it, and the thread is listed once", () => {
  const f = fixture();
  try {
    f.project("project", "/work/atlas-notes");
    f.thread("moved");
    f.thread("other");
    // The thread claimed one checkout, then moved to a second. Both claims stay on record.
    f.branch("moved", "kraka/harbor-first", "claim-1");
    f.branch("moved", "kraka/lantern-second", "claim-2");
    f.branch("other", "kraka/harbor-elsewhere");
    for (const [term, name] of [
      ["harbor-first", "kraka/harbor-first"],
      ["lantern-second", "kraka/lantern-second"],
    ] as const)
      expect(
        f
          .read(across(term))
          .hits.map((hit) => (hit.kind === "thread" ? [hit.threadId, hit.field, hit.matched] : [])),
      ).toEqual([["moved", "branch", name]]);
    // A term both of its branches hold lists the thread once, under one branch hit.
    f.branch("moved", "kraka/harbor-third", "claim-3");
    const shared = f.read(across("harbor"));
    expect(threadsOf(shared.hits)).toEqual(["moved", "other"]);
    expect(shared.hits.filter((hit) => hit.kind === "thread" && hit.threadId === "moved")).toEqual([
      expect.objectContaining({ field: "branch", matched: "kraka/harbor-first" }),
    ]);
  } finally {
    f.db.close(true);
  }
}, 30000);

test("cross-thread results keep one best body hit per thread in the seeded order", () => {
  const f = fixture();
  try {
    f.project("project", "/work/atlas-notes");
    f.project("other", "/work/quiet-garden");
    f.thread("b-title", "Meridian");
    f.thread("a-prefix", "meridian rollout");
    f.thread("c-body");
    f.thread("d-project", "Elsewhere", "other");
    f.thread("e-branch");
    f.branch("e-branch", "feature/meridian-fix");
    f.message("c-body", "c-executor", "meridian", { person: false });
    f.message("c-body", "c-person-old", "meridian");
    f.message("c-body", "c-person-new", "meridian");
    f.message("c-body", "c-substring", "about the meridian line");
    const page = f.read(across("MERIDIAN"));
    expect(page.coverage).toBe("complete");
    expect(
      page.hits.map((hit): string[] => [
        hit.quality,
        hit.kind === "timeline" ? hit.locator.viewingThreadId : hit.threadId,
        hit.field,
      ]),
    ).toEqual([
      ["exact", "b-title", "title"],
      ["exact", "c-body", "message"],
      ["prefix", "a-prefix", "title"],
      ["substring", "e-branch", "branch"],
    ]);
    // Equal quality prefers the person's message, then the newer one.
    expect(timelineHits(page)[0]?.locator.itemId).toBe("c-person-new");
    expect(threadsOf(f.read(across("quiet-gar")).hits)).toEqual(["d-project"]);
    expect(threadsOf(f.read(across("atlas")).hits)).toEqual([
      "a-prefix",
      "b-title",
      "c-body",
      "e-branch",
    ]);
  } finally {
    f.db.close(true);
  }
}, 30000);

test("a continuation stays at its snapshot, binds its caller and expires", () => {
  const f = fixture();
  try {
    const seeded: string[] = [];
    for (let index = 0; index < searchPageSize + 1; index++) {
      const id = "thread-" + String(index).padStart(2, "0");
      seeded.push(id);
      f.thread(id);
      f.message(id, "message-" + id, "the quartz ledger entry");
    }
    const query = across("quartz ledger");
    const first = f.read(query);
    expect(first.hits).toHaveLength(searchPageSize);
    expect(first.coverage).toBe("partial");
    // A match committed after the first page is outside its snapshot.
    f.thread("thread-late");
    f.message("thread-late", "message-late", "the quartz ledger entry");
    const rest = f.read(query, first.next);
    expect(rest.coverage).toBe("complete");
    expect(rest.snapshot).toEqual(first.snapshot);
    expect(threadsOf([...first.hits, ...rest.hits])).toEqual(seeded);
    expect(f.drain(query).flatMap((page) => threadsOf(page.hits))).toEqual([
      ...seeded,
      "thread-late",
    ]);
    const token = first.next;
    if (!token) throw Error("Expected a continuation");
    const other = v.parse(PrincipalIdSchema, "someone-else");
    expect(f.search.search({ ...f.access, actor: other, query, continuation: token }).kind).toBe(
      "cursorExpired",
    );
    expect(
      f.search.search({ ...f.access, query: across("quartz"), continuation: token }).kind,
    ).toBe("cursorExpired");
    expect(
      f.search.search({ ...f.access, visibility: "changed", query, continuation: token }).kind,
    ).toBe("cursorExpired");
    f.advanceClock(searchSnapshotMs + 1);
    expect(f.search.search({ ...f.access, query, continuation: token }).kind).toBe("cursorExpired");
  } finally {
    f.db.close(true);
  }
}, 30000);

test("short terms scan in bounded steps and report every unexamined range", () => {
  const f = fixture();
  try {
    f.thread("cjk");
    f.thread("latin");
    f.message("cjk", "cjk-message", "需要调整重试策略");
    f.message("latin", "latin-message", "unrelated text");
    const short = f.read(across("重试"));
    expect(short.coverage).toBe("complete");
    expect(short.checked).toBe(4);
    expect(timelineHits(short).map((hit) => hit.locator.itemId)).toEqual(["cjk-message"]);
    expect(timelineHits(f.read(across("重试策略"))).map((hit) => hit.locator.itemId)).toEqual([
      "cjk-message",
    ]);
    // An edit replaces the indexed text. The superseded words stop matching.
    f.message("cjk", "cjk-message", "改成别的内容", { version: "2" });
    expect(f.read(across("重试")).hits).toEqual([]);
    expect(
      timelineHits(f.read(across("别的内容"))).map((hit): string => hit.locator.observedVersion),
    ).toEqual(["2"]);
  } finally {
    f.db.close(true);
  }
}, 30000);

test("a located working item keeps its identity and position while its outcome changes", () => {
  const f = fixture();
  try {
    f.thread("work");
    f.message("work", "ask", "run the build", { roundId: "round-1" });
    const event = {
      threadId: thread("work"),
      instanceId: "instance",
      nativeSessionId: "session",
      epoch: 1,
      callId: "call-w",
      attemptId: "attempt-round-1",
      nativeRootTurnId: "root",
      inputJson: JSON.stringify({ command: "bun run build" }),
      outputText: null,
      exitCode: null,
    };
    expect(
      f.journal.recordToolActivity({ ...event, eventId: "event-1", phase: "started", at: 1 }),
    ).toBe("stored");
    const scope = {
      threadId: thread("work"),
      environmentId,
      canRead: () => true,
      timelineItems: true,
      protocolMinor: 1,
    };
    const running = f.journal
      .read(scope, "visible")
      .rows.flatMap((item) => (item.row.objectType === "timelineItem" ? [item] : []))[0];
    if (!running) throw Error("Expected the working item");
    const locator: SearchLocator = {
      environmentId,
      viewingThreadId: thread("work"),
      sourceThreadId: thread("work"),
      kind: "timelineItem",
      itemId: running.row.value.id,
      createdPosition: running.created,
      observedVersion: running.row.value.version,
      anchor: null,
    };
    const before = f.locate(locator);
    if (before.kind !== "located" || before.item.kind !== "timelineItem") throw Error("Expected W");
    expect(before.item.item).toMatchObject({ kind: "toolActivity", phase: "started" });
    for (let index = 0; index < 45; index++)
      f.message("work", "later-" + index, "later entry " + index);
    expect(
      f.journal.recordToolActivity({
        ...event,
        eventId: "event-2",
        phase: "ended",
        outputText: "done",
        exitCode: 0,
        at: 2,
      }),
    ).toBe("stored");
    // The saved hit still carries the first anchor and version. Both are only reading aids now.
    const after = f.locate(before.locator);
    if (after.kind !== "located" || after.item.kind !== "timelineItem") throw Error("Expected W");
    expect(after.item.item).toMatchObject({ id: locator.itemId, phase: "ended" });
    expect(after.position).toBe(before.position);
    expect(after.locator.anchor).not.toBe(before.locator.anchor);
    expect(BigInt(after.locator.observedVersion)).toBeGreaterThan(BigInt(locator.observedVersion));
    expect(after.verifiedAt.through).not.toBe(before.verifiedAt.through);
    const page = f.journal.history(scope, "visible", actor, after.locator.anchor);
    expect(
      page?.rows.some(
        (item) => item.objectType === "timelineItem" && item.value.id === locator.itemId,
      ),
    ).toBe(true);
    // A reader without timeline items cannot open it, and a removed plan says so.
    expect(f.locate(locator, false)).toEqual({ kind: "unavailable" });
    const plan = f.search.commitPlan({
      threadId: thread("work"),
      planId: "plan",
      roundId: null,
      items: [{ id: "1", text: "Check the build", state: "active" }],
    });
    const planLocator: SearchLocator = {
      ...locator,
      kind: "plan",
      itemId: plan.id,
      createdPosition: plan.createdPosition,
      observedVersion: plan.version,
    };
    expect(f.locate(planLocator).kind).toBe("located");
    expect(f.search.removePlan(thread("work"), "plan")).toBe(true);
    expect(f.locate(planLocator)).toEqual({ kind: "removed" });
    expect(f.locate({ ...planLocator, itemId: "never" })).toEqual({ kind: "unavailable" });
  } finally {
    f.db.close(true);
  }
}, 30000);

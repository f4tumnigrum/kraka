import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import * as v from "valibot";
import {
  EnvironmentIdSchema,
  HistoryPageSchema,
  ProjectIdSchema,
  PrincipalIdSchema,
  ThreadIdSchema,
  type HistoryRow,
} from "@kraka/protocol";
import { ThreadJournal } from "./thread-journal";
import { executorTables } from "../executor/executor-registry";
import { worktreeTables } from "../worktree/worktree-storage";

function fixture() {
  const db = new Database(":memory:");
  db.exec(
    "CREATE TABLE threads(id TEXT PRIMARY KEY,data TEXT NOT NULL); CREATE TABLE messages(id TEXT PRIMARY KEY,data TEXT NOT NULL); CREATE TABLE rounds(id TEXT PRIMARY KEY,data TEXT NOT NULL);",
  );
  db.exec(worktreeTables + executorTables);
  const journal = ThreadJournal.open(db, v.parse(EnvironmentIdSchema, "environment"));
  const record = (
    id: string,
    lifecycle: unknown = {
      archivedAt: null,
      state: {
        kind: "active",
        pinnedAt: null,
        pinPosition: null,
        manualPosition: null,
        snoozedUntil: null,
      },
    },
    lineage: unknown = { kind: "root" },
  ) => {
    const value = v.parse(HistoryPageSchema.entries.rows.item, {
      objectType: "thread",
      value: {
        id,
        projectId: "project",
        worktreeId: null,
        title: id,
        version: "1",
        lineage,
        lifecycle,
      },
    });
    db.transaction(() => journal.record([value]))();
  };
  return { db, journal, record };
}

test("recent settlement pages keep every rank-boundary tie exactly once", () => {
  const f = fixture();
  try {
    for (let index = 0; index < 24; index++)
      f.record(`settled-${index}`, {
        archivedAt: null,
        state: { kind: "settled", at: 124 - index, reason: "manual" },
      });
    for (const id of ["tie-a", "tie-b", "tie-c", "tie-d"])
      f.record(id, { archivedAt: null, state: { kind: "settled", at: 100, reason: "manual" } });
    f.record("older", { archivedAt: null, state: { kind: "settled", at: 99, reason: "manual" } });
    for (let index = 0; index < 27; index++) f.record(`active-${index}`);
    const actor = v.parse(PrincipalIdSchema, "person"),
      query = { kind: "recent" as const, projectId: v.parse(ProjectIdSchema, "project") },
      read = (continuation: string | null, visibility = "visible") =>
        f.journal.readThreadPage({
          actor,
          query,
          continuation,
          visibility,
          canRead: () => true,
          canAnswer: () => false,
        });
    const ids: string[] = [];
    let page = read(null);
    while (page.kind === "page") {
      ids.push(...page.page.rows.map(({ summary }) => summary.threadId));
      if (!page.page.next) break;
      page = read(page.page.next);
    }
    expect(ids).toHaveLength(55);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain("tie-a");
    expect(ids).toContain("tie-b");
    expect(ids).toContain("tie-c");
    expect(ids).toContain("tie-d");
    expect(ids).not.toContain("older");
    const older = f.journal.readThreadPage({
      actor,
      query: { kind: "settled", projectId: v.parse(ProjectIdSchema, "project") },
      continuation: null,
      visibility: "visible",
      canRead: () => true,
      canAnswer: () => false,
    });
    if (older.kind !== "page") throw Error("Expected older settled page");
    expect(older.page.rows.map(({ summary }) => String(summary.threadId))).toEqual(["older"]);
  } finally {
    f.db.close(true);
  }
}, 30000);

test("related pages include authorized parent, siblings and fork lineage, and bind the continuation", () => {
  const f = fixture();
  try {
    f.record("parent");
    const active = {
      archivedAt: null,
      state: {
        kind: "active" as const,
        pinnedAt: null,
        pinPosition: null,
        manualPosition: null,
        snoozedUntil: null,
      },
    };
    f.record("child", active, {
      kind: "fork",
      parentThreadId: "parent",
      sourceRoundId: "source-round",
      sideChat: false,
    });
    f.record("sibling", active, {
      kind: "child",
      parentThreadId: "parent",
    });
    const actor = v.parse(PrincipalIdSchema, "person"),
      query = { kind: "related" as const, threadId: v.parse(ThreadIdSchema, "child") },
      first = f.journal.readThreadPage({
        actor,
        query,
        continuation: null,
        visibility: "visible",
        canRead: () => true,
        canAnswer: () => false,
      });
    if (first.kind !== "page") throw Error("Expected related page");
    expect(first.page.rows.map(({ summary }) => String(summary.threadId))).toEqual([
      "parent",
      "sibling",
    ]);
    const relatedParent = first.page.rows.find(({ summary }) => summary.threadId === "parent");
    expect(relatedParent?.lineage).toEqual({ kind: "root" });
    const siblings = f.journal.readThreadPage({
      actor,
      query: { kind: "related", threadId: v.parse(ThreadIdSchema, "parent") },
      continuation: null,
      visibility: "visible",
      canRead: () => true,
      canAnswer: () => false,
    });
    if (siblings.kind !== "page") throw Error("Expected parent related page");
    expect(
      JSON.stringify(
        siblings.page.rows.find(({ summary }) => summary.threadId === "child")?.lineage,
      ),
    ).toBe(
      JSON.stringify({
        kind: "fork",
        parentThreadId: "parent",
        sourceRoundId: "source-round",
        sideChat: false,
      }),
    );
    const many = fixture();
    try {
      for (let index = 0; index < 26; index++) many.record(`thread-${index}`);
      const projectId = v.parse(ProjectIdSchema, "project"),
        largeQuery = { kind: "recent" as const, projectId },
        firstPage = many.journal.readThreadPage({
          actor,
          query: largeQuery,
          continuation: null,
          visibility: "visible",
          canRead: () => true,
          canAnswer: () => false,
        });
      if (firstPage.kind !== "page" || !firstPage.page.next) throw Error("Expected continuation");
      const continued = many.journal.readThreadPage({
        actor,
        query: largeQuery,
        continuation: firstPage.page.next,
        visibility: "visible",
        canRead: () => true,
        canAnswer: () => false,
      });
      expect(
        many.journal.readThreadPage({
          actor,
          query: largeQuery,
          continuation: firstPage.page.next,
          visibility: "visible",
          canRead: () => true,
          canAnswer: () => false,
        }),
      ).toEqual(continued);
      expect(
        many.journal.readThreadPage({
          actor,
          query: { kind: "archived", projectId },
          continuation: firstPage.page.next,
          visibility: "visible",
          canRead: () => true,
          canAnswer: () => false,
        }),
      ).toEqual({ kind: "cursorExpired" });
      expect(
        many.journal.readThreadPage({
          actor,
          query: largeQuery,
          continuation: firstPage.page.next,
          visibility: "revoked",
          canRead: () => true,
          canAnswer: () => false,
        }),
      ).toEqual({ kind: "cursorExpired" });
    } finally {
      many.db.close(true);
    }
  } finally {
    f.db.close(true);
  }
}, 30000);

test("an empty activity selection retains its older anchor for the following page", () => {
  const f = fixture();
  try {
    f.record("thread");
    const threadId = v.parse(ThreadIdSchema, "thread");
    f.journal.recordToolActivity({
      threadId,
      instanceId: "codex",
      nativeSessionId: "session",
      epoch: 1,
      eventId: "activity-start",
      callId: "call",
      attemptId: "attempt",
      nativeRootTurnId: "root",
      phase: "started",
      inputJson: JSON.stringify({ command: "printf\n" }),
      outputText: null,
      exitCode: null,
      at: 1,
    });
    const rows: HistoryRow[] = [];
    for (let index = 0; index < 81; index++)
      rows.push(
        v.parse(HistoryPageSchema.entries.rows.item, {
          objectType: "message",
          value: {
            id: `message-${index}`,
            threadId,
            roundId: null,
            author: { kind: "person", id: "person" },
            text: `message ${index}`,
            references: [],
            attachments: [],
            version: "1",
          },
        }),
      );
    f.db.transaction(() => f.journal.record(rows))();
    const actor = v.parse(PrincipalIdSchema, "person"),
      scope = {
        threadId,
        environmentId: v.parse(EnvironmentIdSchema, "environment"),
        canRead: () => true,
        timelineItems: true,
        protocolMinor: 2,
      },
      first = f.journal.history(scope, "visible", actor, null);
    if (!first?.olderAnchor) throw Error("Expected an older history page");
    expect(first.rows.filter((row) => row.objectType === "timelineItem")).toEqual([]);
    const older = f.journal.history(scope, "visible", actor, first.olderAnchor);
    expect(older?.rows.some((row) => row.objectType === "timelineItem")).toBe(true);
  } finally {
    f.db.close(true);
  }
}, 30000);

test("a family continuation expires when its stored fork relationships change", () => {
  const f = fixture();
  try {
    f.record("parent");
    for (let index = 0; index < 26; index++)
      f.record(`child-${index}`, undefined, {
        kind: "child",
        parentThreadId: "parent",
      });
    const actor = v.parse(PrincipalIdSchema, "person"),
      query = { kind: "related" as const, threadId: v.parse(ThreadIdSchema, "parent") },
      first = f.journal.readThreadPage({
        actor,
        query,
        continuation: null,
        visibility: "visible",
        canRead: () => true,
        canAnswer: () => false,
      });
    if (first.kind !== "page" || !first.page.next) throw Error("Expected a family continuation");
    const replacement = v.parse(HistoryPageSchema.entries.rows.item, {
      objectType: "thread",
      value: {
        id: "child-25",
        projectId: "project",
        worktreeId: null,
        title: "child-25",
        lineage: { kind: "root" },
        version: "2",
      },
    });
    f.db.transaction(() => f.journal.record([replacement]))();
    expect(
      f.journal.readThreadPage({
        actor,
        query,
        continuation: first.page.next,
        visibility: "visible",
        canRead: () => true,
        canAnswer: () => false,
      }),
    ).toEqual({ kind: "cursorExpired" });
  } finally {
    f.db.close(true);
  }
}, 30000);

test("thread pages omit lineage when its parent is outside the authorized view", () => {
  const f = fixture();
  try {
    f.record("hidden-parent");
    f.record("visible-parent", undefined, { kind: "child", parentThreadId: "hidden-parent" });
    f.record("child", undefined, { kind: "child", parentThreadId: "visible-parent" });
    const actor = v.parse(PrincipalIdSchema, "person"),
      page = f.journal.readThreadPage({
        actor,
        query: { kind: "recent", projectId: v.parse(ProjectIdSchema, "project") },
        continuation: null,
        visibility: "visible",
        canRead: (id) => id !== "hidden-parent",
        canAnswer: () => false,
      });
    if (page.kind !== "page") throw Error("Expected a recent page");
    expect(
      page.page.rows.find(({ summary }) => summary.threadId === "visible-parent")?.lineage,
    ).toBe(null);
    expect(
      JSON.stringify(page.page.rows.find(({ summary }) => summary.threadId === "child")?.lineage),
    ).toBe(JSON.stringify({ kind: "child", parentThreadId: "visible-parent" }));
  } finally {
    f.db.close(true);
  }
}, 30000);

test("an empty related family is a verified empty page", () => {
  const f = fixture();
  try {
    f.record("root");
    const page = f.journal.readThreadPage({
      actor: v.parse(PrincipalIdSchema, "person"),
      query: { kind: "related", threadId: v.parse(ThreadIdSchema, "root") },
      continuation: null,
      visibility: "visible",
      canRead: () => true,
      canAnswer: () => false,
    });
    expect(page).toMatchObject({ kind: "page", page: { rows: [], next: null } });
  } finally {
    f.db.close(true);
  }
}, 30000);

import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import * as v from "valibot";
import {
  EnvironmentIdSchema,
  ExecutorInstanceIdSchema,
  NativeItemIdSchema,
  RoundIdSchema,
  ThreadSchema,
  TIMELINE_DETAIL_MINOR,
  type Message,
} from "@kraka/protocol";
import { ThreadJournal } from "./thread-journal";
import { turnContent } from "./turn-content";

const environmentId = v.parse(EnvironmentIdSchema, "environment");
function store() {
  const db = new Database(":memory:");
  db.exec(
    "CREATE TABLE threads(id TEXT PRIMARY KEY,data TEXT NOT NULL); CREATE TABLE messages(id TEXT PRIMARY KEY,data TEXT NOT NULL); CREATE TABLE rounds(id TEXT PRIMARY KEY,data TEXT NOT NULL);",
  );
  const sync = ThreadJournal.open(db, environmentId);
  const thread = v.parse(ThreadSchema, {
    id: "thread",
    projectId: "project",
    worktreeId: null,
    title: "thread",
    lineage: { kind: "root" },
    version: "1",
  });
  db.transaction(() => sync.record([{ objectType: "thread", value: thread }]))();
  return { db, sync, threadId: thread.id };
}
function messages(f: ReturnType<typeof store>, protocolMinor: number) {
  const view = f.sync.read(
    {
      threadId: f.threadId,
      environmentId,
      canRead: () => true,
      timelineItems: true,
      protocolMinor,
    },
    "visible",
  );
  return {
    shapeVersion: view.head.shapeVersion,
    messages: view.rows
      .flatMap(({ row }): Message[] => (row.objectType === "message" ? [row.value] : []))
      .sort((a, b) => a.text.length - b.text.length),
  };
}

test("executor text keeps its first-seen time across replacements and older peers read no time", () => {
  const f = store();
  try {
    let clock = 1_000;
    const content = turnContent(
      f,
      { id: v.parse(RoundIdSchema, "round"), threadId: f.threadId },
      v.parse(ExecutorInstanceIdSchema, "instance"),
      () => clock,
    );
    const first = v.parse(NativeItemIdSchema, "first"),
      second = v.parse(NativeItemIdSchema, "second");
    content(first, "Hel", null);
    clock = 2_000;
    content(first, "lo", null);
    clock = 3_000;
    content(second, "", "Bye");
    clock = 4_000;
    content(first, "", "Hello.");

    const current = messages(f, TIMELINE_DETAIL_MINOR);
    expect(
      current.messages.map(({ text, createdAt, nativeItemId, version }) => ({
        text,
        createdAt,
        nativeItemId: String(nativeItemId),
        version: String(version),
      })),
    ).toEqual([
      { text: "Bye", createdAt: 3_000, nativeItemId: "second", version: "1" },
      { text: "Hello.", createdAt: 1_000, nativeItemId: "first", version: "3" },
    ]);
    expect(content.text()).toBe("Hello.\nBye");

    const older = messages(f, TIMELINE_DETAIL_MINOR - 1);
    expect(older.messages.map((message) => message.text)).toEqual(["Bye", "Hello."]);
    expect(
      older.messages.every((message) => !("createdAt" in message) && !("nativeItemId" in message)),
    ).toBe(true);
    expect(older.shapeVersion).not.toBe(current.shapeVersion);
  } finally {
    f.db.close();
  }
}, 30000);

test("executor text that starts in the same millisecond as an earlier tool or thought is placed after it", () => {
  const f = store();
  try {
    const content = turnContent(
      f,
      { id: v.parse(RoundIdSchema, "round"), threadId: f.threadId },
      v.parse(ExecutorInstanceIdSchema, "instance"),
      () => 5_000,
    );
    content.after(5_000);
    content(v.parse(NativeItemIdSchema, "answer"), "", "Done.");
    content.after(9_000);
    content(v.parse(NativeItemIdSchema, "answer"), "", "Done again.");
    expect(messages(f, TIMELINE_DETAIL_MINOR).messages.map((message) => message.createdAt)).toEqual(
      [5_001],
    );
  } finally {
    f.db.close();
  }
}, 30000);

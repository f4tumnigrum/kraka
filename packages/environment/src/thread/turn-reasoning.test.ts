import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import * as v from "valibot";
import {
  AttemptIdSchema,
  EnvironmentIdSchema,
  ExecutorInstanceIdSchema,
  NativeItemIdSchema,
  NativeRootTurnIdSchema,
  NativeSessionIdSchema,
  RoundIdSchema,
  ThreadSchema,
  TIMELINE_DETAIL_MINOR,
  type TimelineItem,
} from "@kraka/protocol";
import { ThreadJournal } from "./thread-journal";
import { planThreadPass } from "./thread-pass";
import { planItemId, recordPlan } from "./turn-plan";
import { REASONING_TEXT_LIMIT, turnReasoning } from "./turn-reasoning";

const environmentId = v.parse(EnvironmentIdSchema, "environment");
const roundId = v.parse(RoundIdSchema, "round");
const attemptId = v.parse(AttemptIdSchema, "attempt");
const root = v.parse(NativeRootTurnIdSchema, "root");
const item = (id: string) => v.parse(NativeItemIdSchema, id);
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
  const binding = {
    threadId: thread.id,
    attemptId,
    instanceId: v.parse(ExecutorInstanceIdSchema, "instance"),
    nativeSessionId: v.parse(NativeSessionIdSchema, "session"),
    epoch: 1,
  };
  const scope = (protocolMinor: number) => ({
    threadId: thread.id,
    environmentId,
    canRead: () => true,
    timelineItems: true,
    protocolMinor,
  });
  const items = (protocolMinor = TIMELINE_DETAIL_MINOR) =>
    sync
      .read(scope(protocolMinor), "visible")
      .rows.flatMap(({ row }): TimelineItem[] =>
        row.objectType === "timelineItem" ? [row.value] : [],
      );
  return { db, sync, binding, threadId: thread.id, scope, items };
}

test("streamed reasoning is one item per native item, replaced as it grows and closed by its final text", () => {
  const f = store();
  try {
    let clock = 1_000;
    const reasoning = turnReasoning(f, f.binding, roundId, { streamed: true, now: () => clock });
    const first = { eventId: "event-1", root };
    reasoning(item("thought"), "", null, first);
    expect(f.items()).toEqual([]);
    reasoning(item("thought"), "Weigh", null, first);
    const [opened] = f.items();
    expect(opened).toMatchObject({
      kind: "reasoning",
      source: {
        instanceId: "instance",
        nativeSessionId: "session",
        epoch: 1,
        eventId: "event-1",
        sourceId: "thought",
        itemId: "thought",
      },
      assignment: {
        kind: "attempt",
        attemptId,
        relationship: { kind: "root", nativeRootTurnId: root },
      },
      text: "Weigh",
      state: "streaming",
      truncated: false,
      createdAt: 1_000,
      version: "1",
    });
    clock = 1_050;
    reasoning(item("thought"), "ing two", null, { eventId: "event-2", root });
    expect(f.items()).toMatchObject([{ text: "Weigh", version: "1" }]);
    clock = 1_300;
    reasoning(item("thought"), " outlines", null, { eventId: "event-3", root });
    expect(f.items()).toMatchObject([{ text: "Weighing two outlines", version: "2" }]);
    clock = 1_310;
    reasoning(item("thought"), "", "Weighing two outlines.", { eventId: "event-4", root });
    reasoning(item("thought"), " ignored", null, { eventId: "event-5", root });
    reasoning.finish();
    expect(f.items()).toEqual([
      {
        ...opened,
        text: "Weighing two outlines.",
        state: "final",
        version: "3",
      } as TimelineItem,
    ]);

    const again = turnReasoning(f, f.binding, roundId, { streamed: true, now: () => clock });
    again(item("thought"), "replayed", null, { eventId: "event-6", root: null });
    again.finish();
    expect(f.items()).toMatchObject([
      { id: opened?.id, text: "Weighing two outlines.", version: "3" },
    ]);
  } finally {
    f.db.close();
  }
}, 30000);

test("final-only families store reasoning once, an unclosed item closes with its round, and long text keeps its head", () => {
  const f = store();
  try {
    const reasoning = turnReasoning(f, f.binding, roundId, { streamed: false, now: () => 5 });
    reasoning(item("closed"), "par", null, { eventId: "a", root: null });
    reasoning(item("open"), "left ", null, { eventId: "b", root: null });
    reasoning(item("open"), "open", null, { eventId: "c", root: null });
    expect(f.items()).toEqual([]);
    reasoning(item("closed"), "", "whole", { eventId: "d", root: null });
    expect(f.items()).toMatchObject([
      {
        text: "whole",
        state: "final",
        version: "1",
        assignment: { relationship: { kind: "item", nativeItemId: "closed" } },
      },
    ]);
    const long = `${"x".repeat(REASONING_TEXT_LIMIT - 1)}😀tail`;
    reasoning(item("long"), "", long, { eventId: "e", root: null });
    reasoning.finish();
    reasoning.finish();
    const stored = f.items().flatMap((i) => (i.kind === "reasoning" ? [i] : []));
    expect(
      stored
        .map((i) => [
          String(i.source.itemId),
          String(i.state),
          i.truncated,
          String(i.version),
          i.text.length,
        ])
        .sort(),
    ).toEqual([
      ["closed", "final", false, "1", 5],
      ["long", "final", true, "1", REASONING_TEXT_LIMIT - 1],
      ["open", "final", false, "1", 9],
    ]);
    expect(
      f.db
        .query<{ round: string | null }, []>(
          "SELECT DISTINCT round FROM sync_rows WHERE json_extract(key,'$[0]')='timelineItem'",
        )
        .all(),
    ).toEqual([{ round: roundId }]);
  } finally {
    f.db.close();
  }
}, 30000);

test("a plan is one item per attempt, and reasoning and plans reach only peers that negotiated them", () => {
  const f = store();
  try {
    let clock = 10;
    const plan = (
      steps: { id: string; text: string; state: "pending" | "active" | "complete" }[],
    ) => recordPlan(f, { threadId: f.threadId, roundId, attemptId, steps }, () => clock);
    const first = plan([{ id: "1", text: "Draft", state: "active" }]);
    expect(first).toMatchObject({
      kind: "plan",
      id: planItemId(attemptId),
      roundId,
      attemptId,
      createdAt: 10,
      updatedAt: 10,
      version: "1",
    });
    clock = 20;
    expect(plan([{ id: "1", text: "Draft", state: "active" }])).toEqual(first);
    const next = plan([
      { id: "1", text: "Draft", state: "complete" },
      { id: "2", text: "Review", state: "pending" },
    ]);
    expect(next).toMatchObject({
      id: first.id,
      createdAt: 10,
      updatedAt: 20,
      createdPosition: first.createdPosition,
      version: "2",
    });
    const reasoning = turnReasoning(f, f.binding, roundId, { streamed: true });
    reasoning(item("thought"), "", "Thinking.", { eventId: "event", root });

    const pass = (protocolMinor: number) => {
      const scope = f.scope(protocolMinor);
      const planned = planThreadPass({
        authorizedScope: scope,
        readView: f.sync.read(scope, "visible"),
        after: null,
        knownWindow: [],
        recheckTodos: [],
      });
      if (planned.kind !== "pass") throw Error(planned.kind);
      return planned;
    };
    const current = pass(TIMELINE_DETAIL_MINOR);
    expect(
      current.changes.flatMap((change) =>
        change.kind === "timeline.plan" || change.kind === "timeline.reasoning"
          ? [[String(change.kind), String(change.item.id), String(change.item.version)]]
          : [],
      ),
    ).toEqual([
      ["timeline.plan", String(next.id), "2"],
      ["timeline.reasoning", String(f.items().find((i) => i.kind === "reasoning")?.id), "1"],
    ]);
    expect(current.members.map(({ key }) => key.objectType).sort()).toEqual([
      "thread",
      "timelineItem",
      "timelineItem",
    ]);

    const older = pass(TIMELINE_DETAIL_MINOR - 1);
    expect(older.changes.map((change) => change.kind)).toEqual(["object.replace", "window.enter"]);
    expect(older.members.map(({ key }) => key.objectType)).toEqual(["thread"]);
    expect(f.items(TIMELINE_DETAIL_MINOR - 1)).toHaveLength(2);
    expect(older.through.shapeVersion).not.toBe(current.through.shapeVersion);
  } finally {
    f.db.close();
  }
}, 30000);

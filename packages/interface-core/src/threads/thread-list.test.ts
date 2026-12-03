import { expect, test } from "bun:test";
import {
  alertsBetween,
  moveThread,
  placeThread,
  snoozeUntil,
  threadOffers,
  threadSections,
  wantsAttention,
  working,
  type ListLifecycle,
  type ListRow,
  type ListThread,
  type ThreadState,
} from "./thread-list";

const active = (
  fields: Partial<Extract<ListLifecycle["state"], { kind: "active" }>> = {},
): ListLifecycle => ({
  archivedAt: null,
  state: {
    kind: "active",
    pinnedAt: null,
    pinPosition: null,
    manualPosition: null,
    snoozedUntil: null,
    ...fields,
  },
});

function thread(id: string, fields: Partial<ListThread> = {}): ListThread {
  return {
    threadId: id,
    projectId: "p1",
    parentThreadId: null,
    version: "1",
    threadVersion: "1",
    lineage: "root",
    title: id,
    createdAt: 100,
    lastActivityAt: 100,
    lifecycle: active(),
    openTodos: 0,
    activeRounds: 0,
    ...fields,
  };
}

function row(summary: ListThread, state: ThreadState = "ready", needsHuman = false): ListRow {
  return { summary, state, needsHuman };
}

const ids = (rows: readonly ListRow[]) => rows.map((r) => r.summary.threadId);

test("the list splits into pinned, active, working, snoozed and settled, and hides side chats and children of shown parents", () => {
  const rows = [
    row(thread("pin", { lifecycle: active({ pinnedAt: 5 }) })),
    row(thread("busy", { lastActivityAt: 300 }), "work"),
    row(thread("asks", { lastActivityAt: 200 }), "approval", true),
    row(thread("held", { lastActivityAt: 150 }), "preparation", true),
    row(thread("calm", { lastActivityAt: 400 })),
    row(thread("later", { lifecycle: active({ snoozedUntil: 9_000 }) })),
    row(thread("woke", { lifecycle: active({ snoozedUntil: 10 }) })),
    row(thread("side", { parentThreadId: "calm", lineage: "sideChat" })),
    row(thread("child", { parentThreadId: "calm", lineage: "child" })),
    row(thread("orphan", { parentThreadId: "gone", lineage: "child" })),
    row(thread("fork", { parentThreadId: "calm", lineage: "fork" })),
    row(
      thread("done", {
        lifecycle: { archivedAt: null, state: { kind: "settled", at: 50, reason: "idle" } },
      }),
    ),
    row(thread("gone", { lifecycle: { ...active(), archivedAt: 20 } })),
  ];
  const sections = threadSections(rows, 1_000);
  expect(ids(sections.pinned)).toEqual(["pin"]);
  expect(ids(sections.working)).toEqual(["busy"]);
  expect(ids(sections.active)).toEqual(["calm", "asks", "held", "woke", "orphan", "fork"]);
  expect(ids(sections.snoozed)).toEqual(["later"]);
  expect(ids(sections.settled)).toEqual(["done"]);
});

test("a project scope keeps only that project's threads in every section", () => {
  const rows = [
    row(thread("a1", { projectId: "a", lastActivityAt: 10 })),
    row(thread("b1", { projectId: "b", lastActivityAt: 30 }), "work"),
    row(thread("a2", { projectId: "a", lastActivityAt: 20 }), "failure", true),
    row(thread("a3", { projectId: "a", lifecycle: active({ pinnedAt: 1 }) })),
    row(
      thread("b2", {
        projectId: "b",
        lifecycle: { archivedAt: null, state: { kind: "settled", at: 5, reason: "manual" } },
      }),
    ),
  ];
  const scoped = threadSections(rows, 0, "a");
  expect(ids(scoped.pinned)).toEqual(["a3"]);
  expect(ids(scoped.active)).toEqual(["a2", "a1"]);
  expect(scoped.working).toEqual([]);
  expect(scoped.settled).toEqual([]);
  expect(ids(threadSections(rows, 0, "b").working)).toEqual(["b1"]);
});

const ordered = (id: string, position: string | null, lastActivityAt = 100) =>
  thread(id, { lastActivityAt, lifecycle: active({ manualPosition: position }) });
const moves = (placed: ReturnType<typeof moveThread>) =>
  placed.map((p) => [p.thread.threadId, p.change]);

test("moving within arranged threads takes one midpoint position", () => {
  const list = [ordered("a", "100"), ordered("b", "200"), ordered("c", "300")];
  expect(moves(moveThread(list, "a", 1, false))).toEqual([
    ["a", { kind: "order", position: "250" }],
  ]);
  expect(moves(moveThread(list, "c", -1, false))).toEqual([
    ["c", { kind: "order", position: "150" }],
  ]);
  const tight = [ordered("a", "100"), ordered("b", "101"), ordered("c", "102")];
  expect(moves(moveThread(tight, "a", 1, false))).toEqual([
    ["a", { kind: "order", position: "1125" }],
    ["c", { kind: "order", position: "2149" }],
  ]);
  expect(moveThread(list, "a", -1, false)).toEqual([]);
  expect(moveThread(list, "c", 1, false)).toEqual([]);
});

test("moving a new thread arranges only what must move, and leaves the new threads above alone", () => {
  const list = [
    ordered("n1", null, 900),
    ordered("n2", null, 800),
    ordered("n3", null, 700),
    ordered("a", "1000"),
  ];
  expect(moves(moveThread(list, "n2", 1, false))).toEqual([
    ["n2", { kind: "order", position: "499" }],
  ]);
  expect(moves(moveThread(list, "n1", 1, false))).toEqual([
    ["n1", { kind: "order", position: "332" }],
    ["n3", { kind: "order", position: "666" }],
  ]);
  expect(moves(moveThread(list, "a", -1, false))).toEqual([
    ["n3", { kind: "order", position: "2024" }],
  ]);
});

test("pinned threads keep their own order, with unarranged pins last", () => {
  const pinned = (id: string, position: string | null, createdAt = 100) =>
    thread(id, { createdAt, lifecycle: active({ pinnedAt: 1, pinPosition: position }) });
  const list = [pinned("a", "10"), pinned("b", null, 300), pinned("c", null, 200)];
  expect(moves(moveThread(list, "b", -1, true))).toEqual([["b", { kind: "pin", position: "4" }]]);
  expect(moves(moveThread(list, "a", 1, true))).toEqual([["b", { kind: "pin", position: "4" }]]);
  expect(moves(moveThread(list, "c", -1, true))).toEqual([
    ["c", { kind: "pin", position: "1034" }],
  ]);
});

test("dropping a pin anywhere arranges only what must move, and pins a thread that comes from outside", () => {
  const pinned = (id: string, position: string | null, createdAt = 100) =>
    thread(id, { createdAt, lifecycle: active({ pinnedAt: 1, pinPosition: position }) });
  const list = [pinned("a", "100"), pinned("b", "200"), pinned("c", "300"), pinned("d", "400")];
  expect(moves(placeThread(list, list[3] as ListThread, 0, true))).toEqual([
    ["d", { kind: "pin", position: "49" }],
  ]);
  expect(moves(placeThread(list, list[0] as ListThread, 3, true))).toEqual([
    ["a", { kind: "pin", position: "1424" }],
  ]);
  expect(placeThread(list, list[1] as ListThread, 1, true)).toEqual([]);
  const outside = thread("x", { createdAt: 500 });
  expect(moves(placeThread(list, outside, 2, true))).toEqual([
    ["x", { kind: "pin", position: "250" }],
  ]);
  expect(moves(placeThread([pinned("a", "100")], outside, 1, true))).toEqual([
    ["x", { kind: "pin", position: null }],
  ]);
  expect(moves(placeThread([], outside, 0, true))).toEqual([
    ["x", { kind: "pin", position: null }],
  ]);
  const loose = [pinned("a", "10"), pinned("n", null, 300)];
  expect(moves(placeThread(loose, thread("old", { createdAt: 50 }), 2, true))).toEqual([
    ["old", { kind: "pin", position: null }],
  ]);
  expect(moves(placeThread(loose, outside, 2, true))).toEqual([
    ["x", { kind: "pin", position: null }],
    ["n", { kind: "pin", position: "1034" }],
  ]);
});

test("menus follow the lifecycle, permission and server support", () => {
  const context = { canSend: true, now: 0, up: false, down: true };
  const actions = (offers: ReturnType<typeof threadOffers>) =>
    offers.map((o) => (o.reason === null ? o.action : `${o.action}:${o.reason}`));
  expect(actions(threadOffers(thread("a"), "ready", context))).toEqual([
    "rename",
    "pin",
    "moveDown",
    "snooze",
    "settle",
    "archive",
    "copyLink",
    "copyId",
    "remove",
  ]);
  expect(
    actions(threadOffers(thread("a", { lifecycle: active({ snoozedUntil: 5 }) }), "work", context)),
  ).toContain("wake");
  expect(actions(threadOffers(thread("a"), "approval", context))).toContain("snooze:busy");
  const settled = thread("s", {
    lifecycle: { archivedAt: null, state: { kind: "settled", at: 1, reason: "manual" } },
  });
  expect(actions(threadOffers(settled, null, context))).toEqual([
    "rename",
    "unsettle",
    "archive",
    "copyLink",
    "copyId",
    "remove",
  ]);
  const old = { ...thread("o") };
  delete (old as { threadVersion?: string }).threadVersion;
  expect(actions(threadOffers(old, "ready", context))).toContain("settle:outdated");
  expect(actions(threadOffers(old, "ready", context))).toContain("rename");
  expect(actions(threadOffers(thread("a"), "ready", { ...context, canSend: false }))).toEqual([
    "rename:permission",
    "pin:permission",
    "moveDown:permission",
    "snooze:permission",
    "settle:permission",
    "archive:permission",
    "copyLink",
    "copyId",
    "remove:permission",
  ]);
});

test("snooze choices land on the next hour marks and next weekday mornings", () => {
  const wednesday = new Date(2026, 11, 2, 15, 30).getTime();
  expect(snoozeUntil("hour", wednesday)).toBe(wednesday + 3_600_000);
  expect(new Date(snoozeUntil("tomorrow", wednesday))).toEqual(new Date(2026, 11, 3, 9));
  expect(new Date(snoozeUntil("week", wednesday))).toEqual(new Date(2026, 11, 7, 9));
  const monday = new Date(2026, 11, 7, 8).getTime();
  expect(new Date(snoozeUntil("week", monday))).toEqual(new Date(2026, 11, 14, 9));
});

test("an alert fires when a listed thread starts needing its owner, or needs them for a new reason", () => {
  const before = [
    row(thread("a"), "work"),
    row(thread("b"), "approval", true),
    row(thread("c"), "approval", true),
    row(thread("d"), "work"),
  ];
  const after = [
    row(thread("a"), "check", true),
    row(thread("b"), "approval", true),
    row(thread("c"), "failure", true),
    row(thread("d"), "ready"),
    row(thread("new"), "approval", true),
    row(thread("gone", { lifecycle: { ...active(), archivedAt: 5 } }), "approval", true),
  ];
  expect(ids(alertsBetween(before, after))).toEqual(["a", "c"]);
});

test("the window is working while any unarchived thread runs, prepares or waits", () => {
  expect(working([row(thread("a")), row(thread("b"), "wait")])).toBe(true);
  expect(working([row(thread("a"), "approval", true)])).toBe(false);
  expect(working([row(thread("a", { lifecycle: { ...active(), archivedAt: 5 } }), "work")])).toBe(
    false,
  );
});

test("the hidden sidebar calls for attention only for another thread that needs its owner", () => {
  const rows = [row(thread("a"), "approval", true), row(thread("b"), "work")];
  expect(wantsAttention(rows, null)).toBe(true);
  expect(wantsAttention(rows, "a")).toBe(false);
  const settled: ListLifecycle = {
    archivedAt: null,
    state: { kind: "settled", at: 5, reason: "manual" },
  };
  expect(wantsAttention([row(thread("a", { lifecycle: settled }), "check", true)], null)).toBe(
    false,
  );
});

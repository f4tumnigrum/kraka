import { ScheduledTaskSchema, ScheduledTriggerSchema, SyncPositionSchema } from "@kraka/protocol";
import { expect, test } from "bun:test";
import * as v from "valibot";
import {
  activeTasks,
  emptyTaskView,
  installTaskPage,
  latestTrigger,
  noteTaskChange,
  owedTaskRead,
} from "../src/scheduled-tasks";

const at = (value: number) => v.parse(SyncPositionSchema, String(value));
const key = { kind: "scheduled", scheduleRevision: "1", dueAt: 60_000 };
function task(changed: number, fields: object = {}) {
  return v.parse(ScheduledTaskSchema, {
    id: "task",
    projectId: "project",
    title: "Build watch",
    prompt: "Check the build",
    enabled: true,
    target: { kind: "newThread" },
    rule: { kind: "interval", everyMs: 60_000 },
    selection: { instanceId: null, model: null, workspace: "projectRoot", mode: null },
    resolved: null,
    creator: "owner",
    version: "1",
    scheduleRevision: "1",
    nextDueAt: 60_000,
    dispatchCount: 0,
    lastTrigger: null,
    lastResult: null,
    state: "active",
    createdAt: 0,
    changed: String(changed),
    ...fields,
  });
}
function trigger(changed: number, state: string) {
  return v.parse(ScheduledTriggerSchema, {
    taskId: "task",
    key,
    source: "timer",
    creator: "owner",
    actor: null,
    dueAt: 60_000,
    recordedAt: 60_000,
    dispatch: {
      kind: "queued",
      commandId: "command",
      threadId: "thread",
      messageId: "message",
      roundId: "round",
      attemptId: "attempt",
      deliveryId: "delivery",
      createdThread: false,
    },
    selection: null,
    round: {
      state,
      place: "1",
      held: false,
      attemptId: "attempt",
      deliveryId: "delivery",
      startedAt: null,
      endedAt: null,
    },
    changed: String(changed),
  });
}

test("a page installs rows by their own change position and an older page changes nothing", () => {
  const opened = installTaskPage(emptyTaskView, {
    position: at(3),
    tasks: [task(3)],
    triggers: [],
  });
  expect(opened.position).toBe(at(3));
  const dispatched = installTaskPage(opened, {
    position: at(6),
    tasks: [task(6, { dispatchCount: 1, lastTrigger: key, lastResult: "queued" })],
    triggers: [trigger(5, "queued")],
  });
  expect(dispatched.tasks.get("task")?.dispatchCount).toBe(1);
  expect(latestTrigger(dispatched, task(6, { lastTrigger: key }))?.round?.state).toBe("queued");
  // A late copy of the opening page and a repeat of the newest one leave the view as it is.
  for (const page of [
    { position: at(3), tasks: [task(3)], triggers: [] },
    { position: at(6), tasks: [task(6, { dispatchCount: 9 })], triggers: [trigger(5, "failed")] },
  ])
    expect(installTaskPage(dispatched, page)).toEqual(dispatched);
  const settled = installTaskPage(dispatched, {
    position: at(8),
    tasks: [],
    triggers: [trigger(8, "failed")],
  });
  expect(settled.position).toBe(at(8));
  expect(settled.tasks).toEqual(dispatched.tasks);
  expect([...settled.triggers.values()].map((row) => row.round?.state)).toEqual(["failed"]);
});

test("a notice that arrives before the opening page is kept and read after it", () => {
  const early = noteTaskChange(emptyTaskView, { position: at(7) });
  // Nothing is installed yet, so there is no position to read after.
  expect(owedTaskRead(early)).toBeNull();
  const opened = installTaskPage(early, { position: at(5), tasks: [task(5)], triggers: [] });
  expect(owedTaskRead(opened)).toBe(at(5));
  expect(noteTaskChange(opened, { position: at(6) })).toBe(opened);
  const read = installTaskPage(opened, { position: at(7), tasks: [task(7)], triggers: [] });
  expect(owedTaskRead(read)).toBeNull();
});

test("a deleted or retired task leaves the active list and keeps its rows", () => {
  const view = installTaskPage(emptyTaskView, {
    position: at(4),
    tasks: [task(3, { lastTrigger: key })],
    triggers: [trigger(4, "failed")],
  });
  expect(activeTasks(view).map((row) => String(row.id))).toEqual(["task"]);
  const removed = installTaskPage(view, {
    position: at(9),
    tasks: [task(9, { state: "deleted", nextDueAt: null, lastTrigger: key })],
    triggers: [],
  });
  expect(activeTasks(removed)).toEqual([]);
  const kept = removed.tasks.get("task");
  expect(kept?.state).toBe("deleted");
  expect(kept && latestTrigger(removed, kept)?.round?.state).toBe("failed");
});

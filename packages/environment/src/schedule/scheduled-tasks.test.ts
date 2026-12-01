import { mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AuthorizationTarget,
  CommandIdSchema,
  HostInstanceIdSchema,
  ObjectVersionSchema,
  type PermissionItem,
  PrincipalIdSchema,
  RoundPhaseSchema,
  SyncPositionSchema,
  ThreadIdSchema,
  type CommandReceipt,
  type RequestResult,
  type RoundPhase,
  type ScheduleRuleInput,
  type ScheduleTarget,
  type ScheduledTask,
  type ThreadId,
} from "@kraka/protocol";
import { expect, test } from "bun:test";
import * as v from "valibot";
import { acceptFirstInput } from "../thread/thread-commands";
import { registerProject } from "../project/project-register-command";
import { readMessage, readRound, readThread } from "../store/store";
import { openStore } from "../store-features/composition";
import { inputHistory, recoverQueues } from "../thread/input-store";
import { dispatchDue, runNow, type ScheduleExecutorDriver } from "./scheduled-tasks";
import { openWriter } from "../store/writer";
import { setRoundPhase } from "../thread/round-phase";

const limit = 30_000;
const start = Date.UTC(2026, 0, 5, 14, 0);
const origin = v.parse(SyncPositionSchema, "0");
const ver = (value: number) => v.parse(ObjectVersionSchema, String(value));
const command = (id: string = crypto.randomUUID()) => v.parse(CommandIdSchema, id);
function accepted<K extends RequestResult["kind"]>(receipt: CommandReceipt, kind: K) {
  if (receipt.kind !== "accepted" || receipt.result.kind !== kind)
    throw Error(`Expected ${kind}, got ${JSON.stringify(receipt)}`);
  return receipt.result as Extract<RequestResult, { kind: K }>;
}
async function scene(run: (s: Awaited<ReturnType<typeof open>>) => Promise<void>) {
  const s = await open();
  try {
    await run(s);
  } finally {
    s.store.db.close(true);
    await s.lock.close();
    await rm(s.dir, { recursive: true, force: true });
  }
}
async function open() {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "kraka-scheduled-")));
  const lock = await openWriter(
    dir,
    v.parse(HostInstanceIdSchema, crypto.randomUUID()),
    performance.now() + 3000,
  );
  if (lock.kind !== "writer") throw Error(lock.kind);
  const store = openStore(lock.lease);
  const environmentId = lock.lease.environmentId;
  const denied = new Set<string>();
  let reach: (target: AuthorizationTarget) => boolean = () => true;
  const actor = {
    id: v.parse(PrincipalIdSchema, "owner"),
    environmentId,
    allows: (_permission: PermissionItem, target: AuthorizationTarget) =>
      !denied.has("owner") && reach(target),
  };
  const root = join(dir, "project");
  mkdirSync(root);
  const projectId = accepted(
    registerProject({
      transaction: store,
      actor,
      environmentId,
      realPath: root,
      commandId: command(),
    }),
    "projectRegistered",
  ).project.id;
  const first = accepted(
    acceptFirstInput({
      transaction: store,
      verifiedActor: actor,
      commandId: command(),
      threadStart: {
        projectId,
        worktreeId: null,
        content: { text: "first", references: [], attachments: [] },
      },
    }),
    "threadStarted",
  );
  const tasks = store.services.scheduledTasks;
  const time = { wall: start, tick: 0, zone: "America/New_York" };
  tasks.clock = {
    wall: () => time.wall,
    monotonic: () => time.tick,
    zone: () => time.zone,
    every: () => () => {},
  };
  let usable = true;
  const prepared: string[] = [];
  let gate: Promise<void> | null = null;
  tasks.driver = {
    async prepare(project) {
      prepared.push(project);
      await gate;
      if (!usable) throw Error("The executor could not be probed");
    },
    choose: (_project, selection) =>
      usable ? { resolved: { ...selection, mode: selection.mode ?? "ask" }, selected() {} } : null,
    forThread: (_thread, selection) => ({ ...selection, mode: selection.mode ?? "ask" }),
  } satisfies ScheduleExecutorDriver;
  tasks.authorize = (principal) => !denied.has(principal);
  const context = (id?: string) => ({ actor, transaction: store, commandId: command(id) });
  const create = (rule: ScheduleRuleInput, target: ScheduleTarget, enabled = true, id?: string) =>
    tasks.create(context(id), {
      projectId,
      title: "Nightly check",
      prompt: "Run the check",
      enabled,
      target,
      rule,
    });
  const read = (task: ScheduledTask) => {
    const stored = tasks.read(task.id);
    if (!stored) throw Error("Missing task");
    return stored.task;
  };
  return {
    dir,
    lock,
    store,
    actor,
    tasks,
    time,
    denied,
    prepared,
    projectId,
    first,
    context,
    create,
    read,
    task: (rule: ScheduleRuleInput, target: ScheduleTarget, enabled = true) =>
      accepted(create(rule, target, enabled), "scheduledTask").task,
    hold() {
      const held = Promise.withResolvers<void>();
      gate = held.promise;
      return () => {
        gate = null;
        held.resolve();
      };
    },
    /** The executor stops answering: its probe throws and no selection can start a thread. */
    unusable() {
      usable = false;
    },
    /** Limits the owner to the targets this accepts, as a narrower grant would. */
    restrict(allowed: (target: AuthorizationTarget) => boolean) {
      reach = allowed;
    },
    /** Moves both clocks by the same delta and runs one scan, as a timer tick does. */
    async at(wall: number) {
      time.tick += wall - time.wall;
      time.wall = wall;
      const report = await tasks.scan();
      if (report.kind !== "finished") throw Error("Scan was skipped");
      return report.results.map((row) => row.outcome);
    },
    settle(roundId: string, phase: RoundPhase) {
      const round = readRound(store.db, roundId);
      if (!round) throw Error("Missing round");
      setRoundPhase(store, round, phase);
    },
    rounds: (threadId: ThreadId) => inputHistory(store, threadId).rounds,
    /** A task's triggers in the order they were recorded. */
    triggers: (task: ScheduledTask) =>
      tasks
        .page({ projectId: null, after: origin }, () => true)
        .triggers.filter((trigger) => trigger.taskId === task.id)
        .sort((a, b) => a.recordedAt - b.recordedAt),
  };
}
const interval = { kind: "interval", everyMs: 60_000 } as const;
const root = { sessionId: "session", id: "root", beganAt: 5 };
const working = v.parse(RoundPhaseSchema, { kind: "working", root, receipt: null });
const finished = v.parse(RoundPhaseSchema, {
  kind: "finished",
  root,
  receipt: null,
  endedAt: 9,
  captureId: "c",
});

test(
  "a new task starts at version 1 with no dispatch and its first interval one period ahead",
  () =>
    scene(async (s) => {
      const receipt = s.create(interval, { kind: "continueThread", threadId: s.first.threadId });
      const task = accepted(receipt, "scheduledTask").task;
      expect(task).toMatchObject({
        title: "Nightly check",
        prompt: "Run the check",
        enabled: true,
        projectId: s.projectId,
        version: "1",
        scheduleRevision: "1",
        nextDueAt: start + 60_000,
        dispatchCount: 0,
        lastTrigger: null,
        lastResult: null,
        state: "active",
        creator: s.actor.id,
        selection: { instanceId: null, model: null, workspace: "projectRoot", mode: null },
        resolved: { mode: "ask" },
      });
      expect(task.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(s.create({ kind: "interval", everyMs: 59_999 }, { kind: "newThread" })).toMatchObject({
        kind: "rejected",
        failure: { kind: "scheduleRefused", reason: "intervalTooShort" },
      });
      expect(
        s.create(interval, {
          kind: "continueThread",
          threadId: v.parse(ThreadIdSchema, "missing"),
        }),
      ).toMatchObject({ failure: { kind: "scheduleRefused", reason: "targetUnavailable" } });
      s.denied.add("owner");
      expect(s.create(interval, { kind: "newThread" })).toMatchObject({
        kind: "rejected",
        failure: { kind: "missingPermission", permission: "thread.send" },
      });
    }),
  limit,
);

test(
  "a second interval merges behind the busy thread",
  () =>
    scene(async (s) => {
      const threadId = s.first.threadId;
      const task = s.task(interval, { kind: "continueThread", threadId });
      expect(await s.at(start + 59_999)).toEqual([]);
      expect(await s.at(start + 60_000)).toEqual(["queued"]);
      const [queued] = s.triggers(task);
      if (queued?.dispatch.kind !== "queued") throw Error("Expected a queued trigger");
      const { dispatch } = queued;
      expect(queued).toMatchObject({
        source: "timer",
        creator: s.actor.id,
        actor: null,
        dueAt: start + 60_000,
        key: { kind: "scheduled", scheduleRevision: "1", dueAt: start + 60_000 },
        round: { state: "queued", place: "2", held: false, startedAt: null, endedAt: null },
      });
      expect(dispatch.createdThread).toBe(false);
      expect(readMessage(s.store.db, dispatch.messageId)).toMatchObject({
        text: "Run the check",
        attachments: [],
        author: { kind: "person", id: s.actor.id },
      });
      expect(s.read(task)).toMatchObject({ nextDueAt: start + 120_000, dispatchCount: 1 });
      // The first input of the thread is still unfinished, so the task's row has not started.
      expect(await s.at(start + 120_000)).toEqual(["coalesced"]);
      const merged = s.triggers(task)[1];
      expect(merged?.dispatch).toEqual({
        kind: "coalesced",
        threadId,
        messageId: dispatch.messageId,
        roundId: dispatch.roundId,
      });
      expect(s.rounds(threadId).map((round) => [String(round.id), String(round.place)])).toEqual([
        [s.first.roundId, "1"],
        [dispatch.roundId, "2"],
      ]);
      expect(s.read(task)).toMatchObject({
        nextDueAt: start + 180_000,
        dispatchCount: 1,
        lastTrigger: queued.key,
      });
      // Once the task's own row is running, the next slot may queue one more behind it.
      s.settle(s.first.roundId, finished);
      s.settle(dispatch.roundId, working);
      expect(await s.at(start + 180_000)).toEqual(["queued"]);
      expect(s.rounds(threadId)).toHaveLength(3);
      expect(s.read(task).dispatchCount).toBe(2);
    }),
  limit,
);

test(
  "an old edit callback cannot dispatch after pause",
  () =>
    scene(async (s) => {
      const task = s.task(interval, { kind: "continueThread", threadId: s.first.threadId });
      const slot = {
        taskId: task.id,
        expectedRevision: task.scheduleRevision,
        dueAt: start + 60_000,
        wallNow: start + 60_000,
        authorization: () => true,
        store: s.store,
      };
      const paused = accepted(
        s.tasks.pause(s.context(), { taskId: task.id, expectedVersion: ver(1) }),
        "scheduledTask",
      ).task;
      expect(paused).toMatchObject({ enabled: false, nextDueAt: null, version: "2" });
      expect(dispatchDue(slot)).toEqual({ kind: "skipped", reason: "paused" });
      s.time.wall = start + 30_000;
      const resumed = accepted(
        s.tasks.resume(s.context(), { taskId: task.id, expectedVersion: ver(2) }),
        "scheduledTask",
      ).task;
      // Resuming recalculates from the current instant. The slot of the first enablement is gone.
      expect(resumed).toMatchObject({ enabled: true, nextDueAt: start + 90_000, version: "3" });
      expect(dispatchDue(slot)).toEqual({ kind: "skipped", reason: "notDue" });
      const moved = accepted(
        s.tasks.edit(s.context(), {
          taskId: task.id,
          expectedVersion: ver(3),
          rule: { kind: "interval", everyMs: 120_000 },
        }),
        "scheduledTask",
      ).task;
      expect(moved).toMatchObject({ scheduleRevision: "2", nextDueAt: start + 150_000 });
      expect(dispatchDue({ ...slot, dueAt: start + 90_000, wallNow: start + 90_000 })).toEqual({
        kind: "skipped",
        reason: "revisionChanged",
      });
      expect(
        accepted(
          s.tasks.remove(s.context(), { taskId: task.id, expectedVersion: ver(4) }),
          "scheduledTask",
        ).task,
      ).toMatchObject({ state: "deleted", nextDueAt: null });
      expect(
        dispatchDue({
          ...slot,
          expectedRevision: ver(2),
          dueAt: start + 150_000,
          wallNow: start + 150_000,
        }),
      ).toEqual({ kind: "skipped", reason: "deleted" });
      expect(await s.at(start + 600_000)).toEqual([]);
      expect(s.triggers(task)).toEqual([]);
      expect(s.rounds(s.first.threadId)).toHaveLength(1);
    }),
  limit,
);

test(
  "run now on a paused one-time task leaves its future slot",
  () =>
    scene(async (s) => {
      const at = start + 3_600_000;
      const task = s.task(
        { kind: "once", at: new Date(at).toISOString() },
        { kind: "continueThread", threadId: null },
      );
      expect(task).toMatchObject({ rule: { kind: "once", at }, nextDueAt: at });
      accepted(
        s.tasks.pause(s.context(), { taskId: task.id, expectedVersion: ver(1) }),
        "scheduledTask",
      );
      const manual = command();
      const run = () =>
        runNow({
          actor: s.actor,
          taskId: task.id,
          commandId: manual,
          now: s.time.wall,
          store: s.store,
        });
      const receipt = run();
      const { trigger, task: after } = accepted(receipt, "scheduledTrigger");
      if (trigger.dispatch.kind !== "queued") throw Error("Expected a queued manual run");
      expect(trigger).toMatchObject({
        source: "manual",
        actor: s.actor.id,
        key: { kind: "manual", commandId: manual },
        dispatch: { createdThread: true },
        round: { state: "queued", place: "1" },
      });
      // The first successful dispatch creates the thread and binds it. The schedule is untouched.
      expect(after).toMatchObject({
        enabled: false,
        nextDueAt: null,
        rule: { kind: "once", at },
        scheduleRevision: "1",
        dispatchCount: 1,
        target: { kind: "continueThread", threadId: trigger.dispatch.threadId },
      });
      expect(readThread(s.store.db, trigger.dispatch.threadId)?.title).toBe("Nightly check");
      expect(run()).toEqual(receipt);
      expect(s.rounds(trigger.dispatch.threadId)).toHaveLength(1);
      // A manual success never retires the task or consumes the booked instant.
      s.settle(trigger.dispatch.roundId, finished);
      expect(s.read(task)).toMatchObject({ lastResult: "succeeded", state: "active" });
      const resumed = accepted(
        s.tasks.resume(s.context(), { taskId: task.id, expectedVersion: s.read(task).version }),
        "scheduledTask",
      ).task;
      expect(resumed).toMatchObject({ enabled: true, nextDueAt: at });
      expect(await s.at(at + 7_200_000)).toEqual(["queued"]);
      const scheduled = s.triggers(task).find((row) => row.source === "timer");
      if (scheduled?.dispatch.kind !== "queued") throw Error("Expected the scheduled dispatch");
      expect(scheduled.dispatch.threadId).toBe(trigger.dispatch.threadId);
      expect(s.read(task)).toMatchObject({ nextDueAt: null, state: "active", dispatchCount: 2 });
      // A persisted one-time slot is not booked again, and only its own success hides the task.
      expect(await s.at(at + 7_260_000)).toEqual([]);
      s.settle(scheduled.dispatch.roundId, finished);
      expect(s.read(task)).toMatchObject({ lastResult: "succeeded", state: "retired" });
      expect(s.tasks.page({ projectId: null }, () => true).tasks).toEqual([]);
      expect(s.tasks.readTrigger(task.id, scheduled.key)?.round?.state).toBe("succeeded");
      expect(
        s.tasks.resume(s.context(), { taskId: task.id, expectedVersion: s.read(task).version }),
      ).toMatchObject({ failure: { kind: "scheduleRefused", reason: "instantNotFuture" } });
      // A new future instant puts the finished task back on the active list under a new revision.
      const again = accepted(
        s.tasks.edit(s.context(), {
          taskId: task.id,
          expectedVersion: s.read(task).version,
          rule: { kind: "once", at: new Date(s.time.wall + 60_000).toISOString() },
        }),
        "scheduledTask",
      ).task;
      expect(again).toMatchObject({
        state: "active",
        scheduleRevision: "2",
        nextDueAt: s.time.wall + 60_000,
      });
      expect(s.tasks.page({ projectId: null }, () => true).tasks.map((row) => row.id)).toEqual([
        task.id,
      ]);
    }),
  limit,
);

test(
  "a local slot dispatches 600,000 ms late and is recorded as missed 1 ms later",
  () =>
    scene(async (s) => {
      // 09:15 in New York is 14:15 UTC on the starting day.
      const rule = { kind: "calendar", hour: 9, minute: 15 } as const;
      const due = start + 900_000;
      const onTime = s.task(rule, { kind: "newThread" });
      expect(onTime).toMatchObject({
        rule: { kind: "calendar", zone: "America/New_York", hour: 9, minute: 15 },
        nextDueAt: due,
      });
      expect(await s.at(due + 600_000)).toEqual(["queued"]);
      expect(s.read(onTime)).toMatchObject({ dispatchCount: 1, nextDueAt: due + 86_400_000 });
      const late = s.task(rule, { kind: "newThread" });
      accepted(
        s.tasks.remove(s.context(), { taskId: onTime.id, expectedVersion: s.read(onTime).version }),
        "scheduledTask",
      );
      const next = due + 86_400_000;
      expect(await s.at(next + 600_001)).toEqual(["missed"]);
      expect(s.triggers(late)).toMatchObject([
        { dueAt: next, dispatch: { kind: "missed", lateByMs: 600_001 }, round: null },
      ]);
      expect(s.read(late)).toMatchObject({
        dispatchCount: 0,
        lastTrigger: null,
        nextDueAt: next + 86_400_000,
      });
    }),
  limit,
);

test(
  "a skipped local hour is not dispatched and a repeated hour dispatches once",
  () =>
    scene(async (s) => {
      s.time.wall = Date.UTC(2026, 2, 7, 12, 0);
      const spring = s.task({ kind: "calendar", hour: 2, minute: 30 }, { kind: "newThread" });
      // 02:30 on 2026-03-08 does not exist in New York. The next slot is the day after.
      expect(spring.nextDueAt).toBe(Date.UTC(2026, 2, 9, 6, 30));
      expect(await s.at(Date.UTC(2026, 2, 8, 12, 0))).toEqual([]);
      accepted(
        s.tasks.remove(s.context(), { taskId: spring.id, expectedVersion: ver(1) }),
        "scheduledTask",
      );
      s.time.wall = Date.UTC(2026, 9, 31, 12, 0);
      const autumn = s.task({ kind: "calendar", hour: 1, minute: 30 }, { kind: "newThread" });
      const first = Date.UTC(2026, 10, 1, 5, 30);
      expect(autumn.nextDueAt).toBe(first);
      expect(await s.at(first)).toEqual(["queued"]);
      expect(s.read(autumn).nextDueAt).toBe(Date.UTC(2026, 10, 2, 6, 30));
      // The second 01:30 an hour later is the same local time and is not another slot.
      expect(await s.at(first + 3_600_000)).toEqual([]);
      expect(s.triggers(autumn)).toHaveLength(1);
    }),
  limit,
);

test(
  "a wall clock that goes back neither dispatches early nor repeats a consumed slot",
  () =>
    scene(async (s) => {
      const rule = { kind: "calendar", hour: 9, minute: 15 } as const;
      const due = start + 900_000;
      const task = s.task(rule, { kind: "newThread" });
      const slot = {
        taskId: task.id,
        expectedRevision: task.scheduleRevision,
        dueAt: due,
        authorization: () => true,
        store: s.store,
      };
      // The scan saw the slot as due, then the clock went back before the transaction.
      expect(dispatchDue({ ...slot, wallNow: due - 1 })).toEqual({
        kind: "skipped",
        reason: "notDue",
      });
      expect(await s.at(due)).toEqual(["queued"]);
      expect(s.read(task).nextDueAt).toBe(due + 86_400_000);
      // The host clock returns to before the slot and the task is rescheduled onto the same instant.
      s.time.wall = due - 3_600_000;
      const again = accepted(
        s.tasks.edit(s.context(), {
          taskId: task.id,
          expectedVersion: s.read(task).version,
          title: "Renamed",
        }),
        "scheduledTask",
      ).task;
      expect(again.nextDueAt).toBe(due + 86_400_000);
      s.store.db.run("UPDATE scheduled_due SET due=? WHERE task=?", [due, task.id]);
      s.store.db.run("UPDATE scheduled_tasks SET data=json_set(data,'$.nextDueAt',?) WHERE id=?", [
        due,
        task.id,
      ]);
      s.tasks.wake();
      expect(await s.at(due)).toEqual(["consumed"]);
      expect(s.triggers(task)).toHaveLength(1);
      expect(s.read(task)).toMatchObject({ dispatchCount: 1, nextDueAt: due + 86_400_000 });
    }),
  limit,
);

test(
  "a lost receipt is answered by the original task, trigger and round",
  () =>
    scene(async (s) => {
      const id = crypto.randomUUID();
      const target = { kind: "continueThread", threadId: s.first.threadId } as const;
      const original = s.create(interval, target, true, id);
      s.time.wall += 5_000;
      expect(s.create(interval, target, true, id)).toEqual(original);
      expect(s.create({ kind: "interval", everyMs: 90_000 }, target, true, id)).toMatchObject({
        kind: "rejected",
        failure: { kind: "idConflict" },
      });
      const task = accepted(original, "scheduledTask").task;
      const slot = {
        taskId: task.id,
        expectedRevision: task.scheduleRevision,
        dueAt: start + 60_000,
        wallNow: start + 60_000,
        authorization: () => true,
        store: s.store,
      };
      const first = dispatchDue(slot);
      if (first.kind !== "recorded" || first.trigger.dispatch.kind !== "queued")
        throw Error("Expected a queued dispatch");
      // The caller never saw the outcome and asks again for the same slot.
      expect(dispatchDue(slot)).toEqual({ kind: "skipped", reason: "notDue" });
      expect(s.tasks.readTrigger(task.id, first.trigger.key)).toEqual(first.trigger);
      expect(s.triggers(task)).toHaveLength(1);
      expect(s.rounds(s.first.threadId)).toHaveLength(2);
      // A dispatch is bookkeeping and leaves the definition version alone.
      expect(s.read(task).version).toBe(ver(1));
      accepted(
        s.tasks.edit(s.context(), { taskId: task.id, expectedVersion: ver(1), title: "Current" }),
        "scheduledTask",
      );
      const stale = s.tasks.edit(s.context(), {
        taskId: task.id,
        expectedVersion: ver(1),
        title: "Stale",
      });
      expect(stale).toMatchObject({
        kind: "rejected",
        failure: { kind: "scheduleConflict", taskId: task.id, current: { title: "Current" } },
      });
    }),
  limit,
);

test(
  "a title or prompt edit keeps the pending slot and a rule or target edit recalculates it",
  () =>
    scene(async (s) => {
      const task = s.task(interval, { kind: "continueThread", threadId: s.first.threadId });
      s.time.wall = start + 20_000;
      const renamed = accepted(
        s.tasks.edit(s.context(), {
          taskId: task.id,
          expectedVersion: ver(1),
          title: "Morning check",
          prompt: "Run it again",
        }),
        "scheduledTask",
      ).task;
      expect(renamed).toMatchObject({
        title: "Morning check",
        prompt: "Run it again",
        version: "2",
        scheduleRevision: "1",
        nextDueAt: start + 60_000,
      });
      // The same rule sent again is not a schedule change.
      const same = accepted(
        s.tasks.edit(s.context(), { taskId: task.id, expectedVersion: ver(2), rule: interval }),
        "scheduledTask",
      ).task;
      expect(same).toMatchObject({ version: "2", scheduleRevision: "1" });
      const retargeted = accepted(
        s.tasks.edit(s.context(), {
          taskId: task.id,
          expectedVersion: ver(2),
          target: { kind: "newThread" },
        }),
        "scheduledTask",
      ).task;
      expect(retargeted).toMatchObject({
        version: "3",
        scheduleRevision: "2",
        nextDueAt: start + 80_000,
        target: { kind: "newThread" },
      });
      expect(await s.at(start + 80_000)).toEqual(["queued"]);
      expect(await s.at(start + 140_000)).toEqual(["queued"]);
      const threads = s
        .triggers(task)
        .map((row) => (row.dispatch.kind === "queued" ? row.dispatch : null));
      // Each dispatch of this mode starts its own thread and never binds one.
      expect(threads.map((row) => row?.createdThread)).toEqual([true, true]);
      expect(threads[0]?.threadId).not.toBe(threads[1]?.threadId);
      expect(s.read(task).target).toEqual({ kind: "newThread" });
      // A result that arrives after a later rule edit reaches its own trigger only.
      const old = threads[0];
      if (!old) throw Error("Missing first dispatch");
      accepted(
        s.tasks.edit(s.context(), {
          taskId: task.id,
          expectedVersion: s.read(task).version,
          rule: { kind: "interval", everyMs: 300_000 },
        }),
        "scheduledTask",
      );
      const before = s.read(task);
      s.settle(old.roundId, finished);
      expect(s.triggers(task)[0]?.round?.state).toBe("succeeded");
      expect(s.read(task)).toEqual(before);
    }),
  limit,
);

test(
  "each settled dispatch attempt counts once and a merged, missed or unauthorized slot counts zero",
  () =>
    scene(async (s) => {
      const task = s.task(interval, { kind: "newThread" });
      s.denied.add("owner");
      expect(await s.at(start + 60_000)).toEqual(["unauthorized"]);
      expect(s.read(task)).toMatchObject({
        dispatchCount: 0,
        lastTrigger: null,
        nextDueAt: start + 120_000,
      });
      s.denied.clear();
      expect(await s.at(start + 120_000)).toEqual(["queued"]);
      expect(s.read(task).dispatchCount).toBe(1);
      // A dispatch that fails for a known reason is an attempt and is not retried on the next tick.
      s.unusable();
      expect(await s.at(start + 180_000)).toEqual(["failed"]);
      expect(s.read(task)).toMatchObject({
        dispatchCount: 2,
        lastResult: "failed",
        nextDueAt: start + 240_000,
      });
      expect(await s.at(start + 185_000)).toEqual([]);
      expect(s.triggers(task).map((row) => row.dispatch.kind)).toEqual([
        "unauthorized",
        "queued",
        "failed",
      ]);
    }),
  limit,
);

test(
  "a task holds one dispatch claim while its executor is probed",
  () =>
    scene(async (s) => {
      const task = s.task(interval, { kind: "newThread" });
      s.time.wall = start + 60_000;
      const release = s.hold();
      const scan = s.tasks.scan();
      // A tick that arrives while the same scan runs is skipped.
      expect(await s.tasks.scan()).toEqual({ kind: "skipped" });
      const manual = command();
      expect(
        runNow({
          actor: s.actor,
          taskId: task.id,
          commandId: manual,
          now: s.time.wall,
          store: s.store,
        }),
      ).toEqual({
        kind: "rejected",
        commandId: manual,
        failure: { kind: "scheduleBusy", taskId: task.id },
      });
      release();
      expect(await scan).toMatchObject({ kind: "finished", results: [{ outcome: "queued" }] });
      // The busy answer left no receipt, so the same command runs once the claim is free.
      expect(
        accepted(
          runNow({
            actor: s.actor,
            taskId: task.id,
            commandId: manual,
            now: s.time.wall,
            store: s.store,
          }),
          "scheduledTrigger",
        ).trigger.source,
      ).toBe("manual");
      expect(s.read(task).dispatchCount).toBe(2);
    }),
  limit,
);

test(
  "the due hint is reused until a write or 600,000 ms, and due slots run by time then task",
  () =>
    scene(async (s) => {
      const reads: string[] = [];
      const query = s.store.db.query.bind(s.store.db);
      s.store.db.query = ((sql: string) => {
        if (sql.includes("FROM scheduled_due WHERE due<=")) reads.push(sql);
        return query(sql);
      }) as typeof s.store.db.query;
      expect(await s.at(start + 5_000)).toEqual([]);
      expect(reads).toHaveLength(1);
      // Nothing is booked, so later ticks trust the hint.
      expect(await s.at(start + 10_000)).toEqual([]);
      expect(await s.at(start + 605_000)).toEqual([]);
      expect(reads).toHaveLength(1);
      expect(await s.at(start + 605_001)).toEqual([]);
      expect(reads).toHaveLength(2);
      const base = start + 605_001;
      const later = s.task({ kind: "interval", everyMs: 120_000 }, { kind: "newThread" });
      const sooner = s.task(interval, { kind: "newThread" });
      const tie = s.task(interval, { kind: "newThread" });
      expect(await s.at(base + 5_000)).toEqual([]);
      expect(reads).toHaveLength(3);
      expect(await s.at(base + 59_999)).toEqual([]);
      expect(reads).toHaveLength(3);
      const report = await s.tasks.scan();
      expect(report).toMatchObject({ kind: "finished", results: [] });
      s.time.tick += 120_000 - 59_999;
      s.time.wall = base + 120_000;
      const order = await s.tasks.scan();
      if (order.kind !== "finished") throw Error("Scan was skipped");
      expect(order.results.map((row) => [row.taskId, row.dueAt])).toEqual([
        ...[sooner.id, tie.id].sort().map((id) => [id, base + 60_000]),
        [later.id, base + 120_000],
      ]);
    }),
  limit,
);

test(
  "a timer input recovers as automation and a manual input recovers as a person's",
  () =>
    scene(async (s) => {
      const timed = s.task(interval, { kind: "newThread" });
      const manual = s.task(interval, { kind: "newThread" }, false);
      expect(await s.at(start + 60_000)).toEqual(["queued"]);
      const run = accepted(
        runNow({
          actor: s.actor,
          taskId: manual.id,
          commandId: command(),
          now: s.time.wall,
          store: s.store,
        }),
        "scheduledTrigger",
      ).trigger;
      const [timer] = s.triggers(timed);
      if (timer?.dispatch.kind !== "queued" || run.dispatch.kind !== "queued")
        throw Error("Expected two queued dispatches");
      const source = (roundId: string) =>
        s.store.db
          .query<{ source: string }, [string]>("SELECT source FROM rounds WHERE id=?")
          .get(roundId)?.source;
      expect(source(timer.dispatch.roundId)).toBe("automation");
      expect(source(run.dispatch.roundId)).toBe("person");
      // A restart with no proof that the executor can deduplicate or be queried.
      recoverQueues(s.store);
      s.tasks.follow();
      expect(readRound(s.store.db, timer.dispatch.roundId)?.attempt.phase).toEqual({
        kind: "uncertain",
        next: "inspectInput",
      });
      expect(readRound(s.store.db, run.dispatch.roundId)?.attempt.phase).toEqual({
        kind: "filed",
        gate: "held",
      });
      // The unknown delivery is kept and shown. The next slot merges behind it and sends nothing.
      expect(s.triggers(timed)[0]?.round).toMatchObject({ state: "unknown", held: false });
      expect(s.triggers(manual)[0]?.round).toMatchObject({ state: "queued", held: true });
      expect(s.read(timed).lastResult).toBe("unknown");
      const bound = s.task(interval, { kind: "continueThread", threadId: timer.dispatch.threadId });
      expect((await s.at(s.time.wall + 60_000)).sort()).toEqual(["queued", "queued"]);
      // A row filed behind an unknown head is held with it and is never released by the timer.
      const held = s.triggers(bound)[0];
      expect(held?.round).toMatchObject({ state: "queued", held: true, place: "2" });
      expect((await s.at(s.time.wall + 60_000)).sort()).toEqual(["coalesced", "queued"]);
      expect(readRound(s.store.db, timer.dispatch.roundId)?.attempt.phase.kind).toBe("uncertain");
    }),
  limit,
);

test(
  "an unrecognized stored rule is shown as unavailable, never dispatched and kept",
  () =>
    scene(async (s) => {
      const task = s.task(interval, { kind: "newThread" });
      const future = JSON.stringify({ kind: "lunar", phase: "full" });
      s.store.db.run("UPDATE scheduled_tasks SET format=2,rule=? WHERE id=?", [future, task.id]);
      s.tasks.wake();
      expect(s.read(task)).toMatchObject({
        rule: { kind: "unavailable", format: 2, reason: "unrecognizedFormat" },
        nextDueAt: null,
      });
      expect(await s.at(start + 60_000)).toEqual(["ruleUnavailable"]);
      expect(s.triggers(task)).toEqual([]);
      // A title edit leaves the stored bytes for a newer reader.
      accepted(
        s.tasks.edit(s.context(), { taskId: task.id, expectedVersion: ver(1), title: "Kept" }),
        "scheduledTask",
      );
      expect(
        s.store.db
          .query<{ format: number; rule: string }, [string]>(
            "SELECT format,rule FROM scheduled_tasks WHERE id=?",
          )
          .get(task.id),
      ).toEqual({ format: 2, rule: future });
      expect(
        s.tasks.resume(s.context(), { taskId: task.id, expectedVersion: ver(2) }),
      ).toMatchObject({ failure: { kind: "scheduleRefused", reason: "ruleUnavailable" } });
    }),
  limit,
);

test(
  "a one-time round still unconfirmed after 86,400,000 ms keeps its history and is not sent again",
  () =>
    scene(async (s) => {
      const at = start + 60_000;
      const task = s.task({ kind: "once", at: new Date(at).toISOString() }, { kind: "newThread" });
      // A persisted overdue one-time slot dispatches once however late it is.
      expect(await s.at(at + 7 * 86_400_000)).toEqual(["queued"]);
      const [trigger] = s.triggers(task);
      if (trigger?.dispatch.kind !== "queued") throw Error("Expected a queued dispatch");
      expect(await s.at(s.time.wall + 86_400_000)).toEqual([]);
      expect(s.triggers(task)[0]?.round?.state).toBe("queued");
      expect(await s.at(s.time.wall + 1)).toEqual([]);
      expect(s.triggers(task)[0]?.round?.state).toBe("unconfirmed");
      expect(s.read(task)).toMatchObject({ lastResult: "unconfirmed", state: "active" });
      expect(s.rounds(trigger.dispatch.threadId)).toHaveLength(1);
      // A late success after observation ended is not followed and does not hide the task.
      s.settle(trigger.dispatch.roundId, finished);
      expect(s.read(task).state).toBe("active");
    }),
  limit,
);

test(
  "a command repeated after the first dispatch bound the thread returns its first receipt",
  () =>
    scene(async (s) => {
      const task = s.task(interval, { kind: "continueThread", threadId: null });
      const id = crypto.randomUUID();
      const pause = (version: number) =>
        s.tasks.pause(s.context(id), { taskId: task.id, expectedVersion: ver(version) });
      const paused = pause(1);
      accepted(paused, "scheduledTask");
      accepted(
        s.tasks.resume(s.context(), { taskId: task.id, expectedVersion: ver(2) }),
        "scheduledTask",
      );
      expect(await s.at(start + 60_000)).toEqual(["queued"]);
      const bound = s.read(task);
      if (bound.target.kind !== "continueThread" || !bound.target.threadId)
        throw Error("Expected the dispatch to bind its thread");
      const { threadId } = bound.target;
      // The right now lives on the bound thread. The receipt is still found for the same command.
      expect(pause(1)).toEqual(paused);
      expect(pause(2)).toMatchObject({ kind: "rejected", failure: { kind: "idConflict" } });
      s.restrict((target) => target.kind === "thread" && target.threadId === threadId);
      expect(pause(1)).toEqual(paused);
      expect(
        accepted(
          s.tasks.pause(s.context(), { taskId: task.id, expectedVersion: bound.version }),
          "scheduledTask",
        ).task.enabled,
      ).toBe(false);
      s.restrict((target) => target.kind === "project");
      expect(
        s.tasks.resume(s.context(), { taskId: task.id, expectedVersion: s.read(task).version }),
      ).toMatchObject({
        kind: "rejected",
        failure: {
          kind: "missingPermission",
          permission: "thread.send",
          target: { kind: "thread", threadId },
        },
      });
    }),
  limit,
);

test(
  "a failed executor probe becomes one failed attempt and a title edit keeps the saved choice",
  () =>
    scene(async (s) => {
      const task = s.task(interval, { kind: "newThread" });
      s.unusable();
      expect(await s.at(start + 60_000)).toEqual(["failed"]);
      expect(s.triggers(task)[0]?.dispatch).toMatchObject({
        kind: "failed",
        reason: "selectionUnavailable",
      });
      expect(s.read(task)).toMatchObject({ dispatchCount: 1, nextDueAt: start + 120_000 });
      const renamed = accepted(
        s.tasks.edit(s.context(), { taskId: task.id, expectedVersion: ver(1), title: "Kept" }),
        "scheduledTask",
      ).task;
      expect(renamed).toMatchObject({ title: "Kept", resolved: task.resolved, version: "2" });
      // Choosing again needs an executor that can answer.
      expect(
        s.tasks.edit(s.context(), {
          taskId: task.id,
          expectedVersion: ver(2),
          selection: { mode: "ask" },
        }),
      ).toMatchObject({ failure: { kind: "scheduleRefused", reason: "selectionUnavailable" } });
    }),
  limit,
);

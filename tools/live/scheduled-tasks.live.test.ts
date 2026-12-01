// Live cases 6; required groups ["1.", "2.", "3.", "4.", "5.", "6."]
import { expect, test } from "bun:test";
import { accepted } from "../fixtures/common/writer-fixture";
import { commandId } from "../fixtures/common/paired-project";
import {
  taskInstance,
  taskModel,
  taskPrompt,
  withScheduledTasks,
} from "../fixtures/executor/scheduled-tasks";

const limit = 180_000;
const U = Date.UTC(2026, 0, 5, 14, 0);

test(
  "1. Configure, edit and run now (J-5.1, J-5.2)",
  () =>
    withScheduledTasks(async (f) => {
      const t = await f.startThread();
      await f.peer.delivered(t.deliveryId);
      // B subscribes before A edits anything.
      const opened = await f.b.subscribe(f.project.id);
      expect(opened.tasks).toEqual([]);
      const created = accepted(
        await f.a.rpc("schedule.create", {
          projectId: f.project.id,
          title: "Build watch",
          prompt: taskPrompt,
          enabled: true,
          target: { kind: "continueThread", threadId: t.threadId },
          rule: { kind: "interval", everyMs: 60_000 },
          selection: f.selection,
        }),
        "scheduledTask",
      );
      const saved = {
        id: created.task.id,
        projectId: f.project.id,
        enabled: true,
        target: { kind: "continueThread", threadId: t.threadId },
        rule: { kind: "interval", everyMs: 60_000 },
        selection: {
          instanceId: taskInstance,
          model: taskModel,
          workspace: "projectRoot",
          mode: "ask",
        },
        nextDueAt: U + 60_000,
        version: "1",
        scheduleRevision: "1",
        dispatchCount: 0,
        lastTrigger: null,
        lastResult: null,
      };
      expect(created.task).toMatchObject(saved);
      await f.b.at(created.position);
      expect(f.b.task(created.task.id)).toEqual(created.task);

      const renamed = accepted(
        await f.a.rpc("schedule.edit", {
          taskId: created.task.id,
          expectedVersion: "1",
          title: "Build watch (main)",
        }),
        "scheduledTask",
      );
      expect(renamed.task).toMatchObject({ ...saved, title: "Build watch (main)", version: "2" });
      const paused = accepted(
        await f.a.rpc("schedule.pause", { taskId: created.task.id, expectedVersion: "2" }),
        "scheduledTask",
      );
      expect(paused.task).toMatchObject({ enabled: false, nextDueAt: null, version: "3" });
      await f.b.at(paused.position);
      expect(f.b.task(created.task.id)).toMatchObject({
        title: "Build watch (main)",
        enabled: false,
        nextDueAt: null,
      });

      // A paused task still runs once when asked, on a trigger of its own.
      const manual = commandId();
      const run = () => f.a.rpc("schedule.runNow", { taskId: created.task.id }, manual);
      const receipt = await run();
      const ran = accepted(receipt, "scheduledTrigger");
      if (ran.trigger.dispatch.kind !== "queued") throw Error("Expected a queued manual run");
      const { dispatch } = ran.trigger;
      expect(ran.trigger).toMatchObject({
        source: "manual",
        key: { kind: "manual", commandId: manual },
        actor: created.task.creator,
        round: { state: "queued", place: "2", startedAt: null },
      });
      expect(ran.task).toMatchObject({ enabled: false, nextDueAt: null, dispatchCount: 1 });
      await f.b.at(ran.position);
      expect(f.b.triggers(created.task.id)).toMatchObject([{ key: ran.trigger.key }]);
      const history = await f.history(t.threadId);
      expect(history.messages.find((message) => message.id === dispatch.messageId)).toMatchObject({
        text: taskPrompt,
        roundId: dispatch.roundId,
        attachments: [],
      });
      expect(history.rounds.map((round) => [round.id, String(round.place)])).toEqual([
        [t.roundId, "1"],
        [dispatch.roundId, "2"],
      ]);

      await f.move(U + 20_000);
      const resumed = accepted(
        await f.a.rpc("schedule.resume", { taskId: created.task.id, expectedVersion: "3" }),
        "scheduledTask",
      );
      expect(resumed.task).toMatchObject({ enabled: true, nextDueAt: U + 80_000, version: "4" });
      await f.b.at(resumed.position);
      expect(f.b.task(created.task.id).nextDueAt).toBe(U + 80_000);
      // The same manual command returns its first receipt and files nothing more.
      expect(await run()).toEqual(receipt);
      expect((await f.history(t.threadId)).rounds).toHaveLength(2);
      expect((await f.snapshot(created.task.id)).triggerKeys).toHaveLength(1);
    }),
  limit,
);

/** A thread whose first round the peer keeps working, with B subscribed and one interval task on it. */
async function busyThread(f: Parameters<Parameters<typeof withScheduledTasks>[0]>[0]) {
  const t = await f.startThread();
  await f.peer.delivered(t.deliveryId);
  await f.peer.start(t.deliveryId, U);
  await f.b.subscribe(f.project.id);
  const created = accepted(
    await f.a.rpc("schedule.create", {
      projectId: f.project.id,
      title: "Build watch",
      prompt: taskPrompt,
      enabled: true,
      target: { kind: "continueThread", threadId: t.threadId },
      rule: { kind: "interval", everyMs: 60_000 },
      selection: f.selection,
    }),
    "scheduledTask",
  );
  await f.b.at(created.position);
  return { t, task: created.task };
}
const phases = (rounds: { place: string; attempt: { phase: { kind: string; gate?: string } } }[]) =>
  rounds.map((round) => [
    String(round.place),
    round.attempt.phase.kind,
    round.attempt.phase.gate ?? null,
  ]);

test(
  "2. Busy target and coalescence (J-5.2, J-5.3, J-5.4, S-AUTO-007, S-AUTO-025)",
  () =>
    withScheduledTasks(async (f) => {
      const { t, task } = await busyThread(f);
      const thread = await f.b.thread(t.threadId);
      await thread.until(
        (rows) => rows[0]?.attempt.phase.kind === "working",
        "the busy first round",
      );
      const first = await f.advanceTo(U + 60_000);
      expect(first.results).toEqual([{ taskId: task.id, dueAt: U + 60_000, outcome: "queued" }]);
      await f.b.until(() => f.b.triggers(task.id).length === 1, "the first trigger");
      const [trigger] = f.b.triggers(task.id);
      if (trigger?.dispatch.kind !== "queued") throw Error("Expected a queued trigger");
      const { dispatch } = trigger;
      // The dispatch succeeded. Its round is only queued: unheld, with no start time.
      expect(trigger).toMatchObject({
        taskId: task.id,
        source: "timer",
        creator: f.owner,
        actor: null,
        dueAt: U + 60_000,
        recordedAt: U + 60_000,
        key: { kind: "scheduled", scheduleRevision: "1", dueAt: U + 60_000 },
        selection: { instanceId: taskInstance, model: taskModel, mode: "ask" },
        round: { state: "queued", place: "2", held: false, startedAt: null, endedAt: null },
      });
      expect(f.b.task(task.id)).toMatchObject({
        nextDueAt: U + 120_000,
        dispatchCount: 1,
        lastTrigger: trigger.key,
        lastResult: "queued",
      });
      const read = accepted(
        await f.b.rpc("schedule.readTrigger", { taskId: task.id, key: trigger.key }),
        "scheduledTrigger",
      );
      expect(read.trigger).toEqual(trigger);
      await thread.until((rows) => rows.length === 2, "the queued round R");
      expect(thread.round(dispatch.roundId)).toMatchObject({
        messageId: dispatch.messageId,
        place: "2",
        attempt: {
          attemptId: dispatch.attemptId,
          deliveryId: dispatch.deliveryId,
          phase: { kind: "filed", gate: "eligible" },
        },
      });
      expect(f.receipt(dispatch.commandId)?.receipt).toMatchObject({
        kind: "accepted",
        result: { kind: "inputScheduled", roundId: dispatch.roundId },
      });
      // The task update and the thread facts share one commit order: the thread head that
      // shows R is at or past the position of the task row that records its dispatch.
      await thread.until(
        () => BigInt(thread.head() ?? "0") >= BigInt(f.b.task(task.id).changed),
        "the thread head past the task update",
      );
      expect(thread.round(dispatch.roundId).id).toBe(dispatch.roundId);

      // R is still pending at the next slot, so that slot merges and sends nothing.
      const second = await f.advanceTo(U + 120_000);
      expect(second.results).toEqual([
        { taskId: task.id, dueAt: U + 120_000, outcome: "coalesced" },
      ]);
      await f.b.until(() => f.b.triggers(task.id).length === 2, "the merged trigger");
      const merged = f.b.triggers(task.id).find((row) => row.dueAt === U + 120_000);
      expect(merged?.dispatch).toEqual({
        kind: "coalesced",
        threadId: t.threadId,
        messageId: dispatch.messageId,
        roundId: dispatch.roundId,
      });
      expect(f.b.task(task.id)).toMatchObject({
        nextDueAt: U + 180_000,
        dispatchCount: 1,
        lastTrigger: trigger.key,
      });
      const history = await f.history(t.threadId);
      expect(phases(history.rounds)).toEqual([
        ["1", "working", null],
        ["2", "filed", "eligible"],
      ]);
      expect(history.rounds[1]).toMatchObject({
        id: dispatch.roundId,
        messageId: dispatch.messageId,
      });
      expect(await f.snapshot(task.id)).toMatchObject({
        queueEntries: 1,
        roundIds: [dispatch.roundId],
        deliveryIds: [dispatch.deliveryId],
      });

      // A device that may only view is refused, and the settled state has no new entry.
      const refused = await f.b.rpc("schedule.runNow", { taskId: task.id });
      expect(refused).toMatchObject({
        kind: "rejected",
        failure: {
          kind: "missingPermission",
          permission: "thread.send",
          target: { kind: "thread", threadId: t.threadId },
        },
      });
      expect((await f.history(t.threadId)).rounds).toHaveLength(2);
      expect((await f.snapshot(task.id)).triggerKeys).toHaveLength(2);
      expect(f.peer.deliveries.items.map((row) => row.deliveryId)).toEqual([t.deliveryId]);
    }),
  limit,
);

test(
  "3. Dispatch, start and outcome (J-5.4, J-5.6)",
  () =>
    withScheduledTasks(async (f) => {
      const { t, task } = await busyThread(f);
      const thread = await f.b.thread(t.threadId);
      expect((await f.advanceTo(U + 60_000)).results).toMatchObject([{ outcome: "queued" }]);
      await f.b.until(() => f.b.triggers(task.id).length === 1, "the queued trigger");
      const [queued] = f.b.triggers(task.id);
      if (queued?.dispatch.kind !== "queued") throw Error("Expected a queued trigger");
      const { dispatch } = queued;
      // An ordinary input filed later waits behind the timer's row.
      const later = await f.send(t.threadId, "And summarize the diff.");
      expect(phases((await f.history(t.threadId)).rounds)).toEqual([
        ["1", "working", null],
        ["2", "filed", "eligible"],
        ["3", "filed", "eligible"],
      ]);

      await f.peer.finish(t.deliveryId, U + 61_000);
      // The lowest eligible place starts first, on the input the trigger recorded.
      const handed = await f.peer.delivered(dispatch.deliveryId);
      expect(handed).toMatchObject({
        attemptId: dispatch.attemptId,
        messageId: dispatch.messageId,
        text: taskPrompt,
      });
      expect(f.peer.deliveries.items.map((row) => row.deliveryId)).toEqual([
        t.deliveryId,
        dispatch.deliveryId,
      ]);
      const startedAt = U + 62_000;
      const started = await f.peer.start(dispatch.deliveryId, startedAt);
      await thread.until(() => thread.phase(dispatch.roundId)?.kind === "working", "R working");
      const working = thread.round(dispatch.roundId).attempt.phase;
      if (working.kind !== "working") throw Error("Expected the working phase");
      // The start time is the peer's own root start, not the dispatch time.
      expect(working.root).toMatchObject({ id: started.root, beganAt: startedAt });
      await f.b.until(
        () => f.b.triggers(task.id)[0]?.round?.state === "working",
        "the trigger following R",
      );
      expect(f.b.triggers(task.id)[0]?.round).toMatchObject({ startedAt, endedAt: null });

      const itemId = await f.peer.background(dispatch.deliveryId);
      const background = () => thread.items().find((item) => JSON.stringify(item).includes(itemId));
      await thread.until(() => !!background(), "the background item");
      const endedAt = U + 63_000;
      await f.peer.fail(dispatch.deliveryId, endedAt);
      await f.b.until(
        () => f.b.triggers(task.id)[0]?.round?.state === "failed",
        "the failed outcome of R",
      );
      // B reads three separate facts: the dispatch was accepted, R failed, the item still runs.
      const failed = f.b.triggers(task.id)[0];
      expect(failed?.dispatch).toEqual(dispatch);
      expect(failed?.round).toMatchObject({ state: "failed", startedAt, endedAt });
      expect(f.b.task(task.id)).toMatchObject({ lastResult: "failed", dispatchCount: 1 });
      await thread.until(
        () => thread.phase(dispatch.roundId)?.kind === "endedEarly",
        "R ended in the thread view",
      );
      expect(thread.round(dispatch.roundId).attempt.phase).toMatchObject({
        kind: "endedEarly",
        reason: "failed",
        endedAt,
      });
      expect(background()).toMatchObject({ phase: "started" });
      await f.peer.delivered(later.deliveryId);

      const removed = accepted(
        await f.a.rpc("schedule.delete", {
          taskId: task.id,
          expectedVersion: f.b.task(task.id).version,
        }),
        "scheduledTask",
      );
      expect(removed.task).toMatchObject({ state: "deleted", nextDueAt: null });
      await f.b.at(removed.position);
      const counts = await f.snapshot(task.id);
      const deliveries = f.peer.deliveries.items.length;
      const rounds = (await f.history(t.threadId)).rounds.length;
      expect((await f.advanceTo(U + 240_000)).results).toEqual([]);
      // The deleted timer is gone from the active list. Its trigger still opens R.
      expect(f.b.active()).toEqual([]);
      const listed = accepted(
        await f.b.rpc("schedule.list", { projectId: f.project.id }),
        "scheduledTaskPage",
      );
      expect(listed.tasks).toEqual([]);
      const kept = accepted(
        await f.b.rpc("schedule.readTrigger", { taskId: task.id, key: queued.key }),
        "scheduledTrigger",
      );
      expect(kept.task.state).toBe("deleted");
      expect(kept.trigger.round).toMatchObject({ state: "failed", endedAt });
      expect((await f.history(t.threadId)).rounds.map((round) => round.id)).toContain(
        dispatch.roundId,
      );
      expect(await f.snapshot(task.id)).toMatchObject({
        triggerKeys: counts.triggerKeys,
        roundIds: counts.roundIds,
        deliveryIds: counts.deliveryIds,
      });
      expect((await f.history(t.threadId)).rounds).toHaveLength(rounds);
      expect(f.peer.deliveries.items).toHaveLength(deliveries);
    }),
  limit,
);

/** Runs one crash point: a busy thread, a held human row and one due slot the writer stops in. */
async function crashAt(
  f: Parameters<Parameters<typeof withScheduledTasks>[0]>[0],
  stop: "beforeCommit" | "afterCommit",
) {
  const { t, task } = await busyThread(f);
  const human = await f.send(t.threadId, "And summarize the diff.");
  const first = f.daemon.instance.instanceId;
  await f.arm(stop, task.id, U + 60_000);
  await f.move(U + 60_000);
  const stopped = await f.stoppedAt(stop);
  expect(stopped).toMatchObject({
    bootId: first,
    boundary: stop,
    slot: { taskId: task.id, scheduleRevision: "1", dueAt: U + 60_000 },
  });
  await f.kill();
  const second = await f.boot();
  await f.kill();
  const third = await f.boot();
  expect(new Set([first, second.bootId, third.bootId]).size).toBe(3);
  console.log(
    "Scheduled task crash boots",
    JSON.stringify({ stop, boots: [first, second.bootId, third.bootId] }),
  );
  // Each device takes a fresh snapshot. Nothing from the stopped boot was ever announced.
  const page = await f.b.subscribe(f.project.id);
  return { t, task, human, stopped, second, third, page };
}

test(
  "4. Crash before commit",
  () =>
    withScheduledTasks(async (f) => {
      const { t, task, human, stopped, second, third, page } = await crashAt(f, "beforeCommit");
      expect(stopped.trigger).toBeUndefined();
      // Nothing was committed, so the saved slot is still due and the first restart sends it once.
      expect(second.first.results).toEqual([
        { taskId: task.id, dueAt: U + 60_000, outcome: "queued" },
      ]);
      expect(third.first.results).toEqual([]);
      expect(page.triggers).toHaveLength(1);
      const [trigger] = page.triggers;
      if (trigger?.dispatch.kind !== "queued") throw Error("Expected one queued dispatch");
      const { dispatch } = trigger;
      expect(trigger.key).toMatchObject({
        kind: "scheduled",
        scheduleRevision: "1",
        dueAt: U + 60_000,
      });
      expect(page.tasks).toMatchObject([
        { id: task.id, nextDueAt: U + 120_000, dispatchCount: 1, lastTrigger: trigger.key },
      ]);
      expect(await f.snapshot(task.id)).toMatchObject({
        triggerKeys: [expect.any(String)],
        queueEntries: 1,
        roundIds: [dispatch.roundId],
        deliveryIds: [dispatch.deliveryId],
      });
      // The peer was handed the first round once and nothing since. Its outcome stays unobserved,
      // the human row behind it stays held, and the timer's own row waits as an unknown delivery.
      const history = await f.history(t.threadId);
      expect(history.rounds.map((round) => round.id)).toEqual([
        t.roundId,
        human.roundId,
        dispatch.roundId,
      ]);
      expect(phases(history.rounds)).toEqual([
        ["1", "unobserved", null],
        ["2", "filed", "held"],
        ["3", "uncertain", null],
      ]);
      expect(trigger.round).toMatchObject({ place: "3", held: false, state: "unknown" });
      expect(f.peer.deliveries.items.map((row) => row.deliveryId)).toEqual([t.deliveryId]);
      expect(f.peer.ledger().map((row) => row.step)).toEqual(["delivered", "start"]);
      // The next slot merges behind the unknown row. The held human head is not released.
      expect((await f.advanceTo(U + 120_000)).results).toEqual([
        { taskId: task.id, dueAt: U + 120_000, outcome: "coalesced" },
      ]);
      expect(phases((await f.history(t.threadId)).rounds)).toEqual(phases(history.rounds));
      expect(f.peer.deliveries.items).toHaveLength(1);
    }),
  limit,
);

test(
  "5. Crash after commit",
  () =>
    withScheduledTasks(async (f) => {
      const { t, task, human, stopped, second, third, page } = await crashAt(f, "afterCommit");
      const committed = stopped.trigger;
      if (committed?.dispatch.kind !== "queued") throw Error("Expected the committed dispatch");
      const { dispatch } = committed;
      // The slot was consumed by the stopped boot. Neither restart sends it again.
      expect(second.first.results).toEqual([]);
      expect(third.first.results).toEqual([]);
      expect(page.triggers).toHaveLength(1);
      expect(page.triggers[0]).toMatchObject({
        key: committed.key,
        dispatch,
        recordedAt: committed.recordedAt,
      });
      expect(page.tasks).toMatchObject([
        { id: task.id, nextDueAt: U + 120_000, dispatchCount: 1, lastTrigger: committed.key },
      ]);
      expect(await f.snapshot(task.id)).toMatchObject({
        triggerKeys: [expect.any(String)],
        queueEntries: 1,
        roundIds: [dispatch.roundId],
        deliveryIds: [dispatch.deliveryId],
      });
      expect(f.receipt(dispatch.commandId)?.receipt).toEqual({
        kind: "accepted",
        commandId: dispatch.commandId,
        result: {
          kind: "inputScheduled",
          messageId: dispatch.messageId,
          roundId: dispatch.roundId,
          attemptId: dispatch.attemptId,
          deliveryId: dispatch.deliveryId,
        },
      });
      const history = await f.history(t.threadId);
      expect(history.rounds.map((round) => round.id)).toEqual([
        t.roundId,
        human.roundId,
        dispatch.roundId,
      ]);
      expect(history.messages.filter((message) => message.id === dispatch.messageId)).toHaveLength(
        1,
      );
      expect(phases(history.rounds)).toEqual([
        ["1", "unobserved", null],
        ["2", "filed", "held"],
        ["3", "uncertain", null],
      ]);
      const read = accepted(
        await f.b.rpc("schedule.readTrigger", { taskId: task.id, key: committed.key }),
        "scheduledTrigger",
      );
      expect(read.trigger.dispatch).toEqual(dispatch);
      expect(f.peer.deliveries.items.map((row) => row.deliveryId)).toEqual([t.deliveryId]);
    }),
  limit,
);

test(
  "6. Overdue one-time task (J-5.3)",
  () =>
    withScheduledTasks(async (f) => {
      await f.b.subscribe(f.project.id);
      const at = U + 60_000;
      const created = accepted(
        await f.a.rpc("schedule.create", {
          projectId: f.project.id,
          title: "Release notes",
          prompt: taskPrompt,
          enabled: true,
          target: { kind: "newThread" },
          rule: { kind: "once", at: new Date(at).toISOString() },
          selection: f.selection,
        }),
        "scheduledTask",
      );
      const { task } = created;
      expect(task).toMatchObject({ rule: { kind: "once", at }, nextDueAt: at });
      await f.b.at(created.position);
      // The daemon is down across the slot and comes back an hour late.
      await f.stop();
      f.setClock(U + 3_600_000);
      const second = await f.boot({ holdDispatch: true });
      expect(second.first.results).toEqual([{ taskId: task.id, dueAt: at, outcome: "queued" }]);
      const early = await f.b.subscribe(f.project.id);
      const [queued] = early.triggers;
      if (queued?.dispatch.kind !== "queued") throw Error("Expected the overdue dispatch");
      const { dispatch } = queued;
      // The actual round is first read as queued, in a new thread of the selected project.
      expect(queued).toMatchObject({
        taskId: task.id,
        source: "timer",
        creator: f.owner,
        dueAt: at,
        recordedAt: U + 3_600_000,
        dispatch: { createdThread: true },
        selection: { instanceId: taskInstance, model: taskModel },
        round: { state: "queued", place: "1", held: false, startedAt: null },
      });
      expect(early.tasks).toMatchObject([
        { id: task.id, state: "active", nextDueAt: null, dispatchCount: 1 },
      ]);
      await f.kill();
      const third = await f.boot();
      expect(third.first.results).toEqual([]);
      const page = await f.b.subscribe(f.project.id);
      expect(page.triggers.map((row) => row.dispatch)).toEqual([dispatch]);
      expect(await f.snapshot(task.id)).toMatchObject({
        queueEntries: 1,
        roundIds: [dispatch.roundId],
      });
      const thread = await f.b.thread(dispatch.threadId);
      expect(thread.rounds().map((round) => round.id)).toEqual([dispatch.roundId]);
      const row = Object.values(
        (await f.history(dispatch.threadId)).messages.filter(
          (message) => message.id === dispatch.messageId,
        ),
      );
      expect(row).toMatchObject([{ text: taskPrompt, author: { kind: "person", id: f.owner } }]);
      // The restart had no proof that the row never left, so the owner sends it again.
      expect(thread.round(dispatch.roundId).attempt.phase).toEqual({
        kind: "uncertain",
        next: "inspectInput",
      });
      expect(f.peer.deliveries.items).toEqual([]);
      const resent = accepted(
        await f.a.rpc("input.resendUnknown", {
          threadId: dispatch.threadId,
          attemptId: dispatch.attemptId,
        }),
        "inputScheduled",
      );
      expect(resent.roundId).toBe(dispatch.roundId);
      const handed = await f.peer.delivered(resent.deliveryId);
      expect(handed).toMatchObject({ messageId: dispatch.messageId, text: taskPrompt });
      await f.peer.start(resent.deliveryId, U + 3_601_000);
      await f.peer.finish(resent.deliveryId, U + 3_602_000);
      await f.b.until(() => f.b.task(task.id).state === "retired", "the retired one-time task");
      // Only the scheduled round's own success hides the task. Its trigger still reads the outcome.
      expect(f.b.active()).toEqual([]);
      expect(f.b.task(task.id)).toMatchObject({ lastResult: "succeeded", nextDueAt: null });
      const kept = accepted(
        await f.b.rpc("schedule.readTrigger", { taskId: task.id, key: queued.key }),
        "scheduledTrigger",
      );
      expect(kept.trigger.round).toMatchObject({
        state: "succeeded",
        startedAt: U + 3_601_000,
        endedAt: U + 3_602_000,
      });
      await thread.until(
        () => thread.phase(dispatch.roundId)?.kind === "finished",
        "the finished round in the thread view",
      );
      expect(f.peer.deliveries.items).toHaveLength(1);
      expect((await f.advanceTo(U + 3_700_000)).results).toEqual([]);
      expect((await f.snapshot(task.id)).triggerKeys).toHaveLength(1);
    }),
  limit,
);

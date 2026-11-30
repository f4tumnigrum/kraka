// Live cases 6; required groups ["1.", "2.", "3.", "4.", "5.", "6."]
import { expect, test } from "bun:test";
import { accepted } from "../fixtures/first-send";
import { commandId } from "../fixtures/paired-project";
import { taskInstance, taskModel, taskPrompt, withScheduledTasks } from "../fixtures/scheduled-tasks";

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

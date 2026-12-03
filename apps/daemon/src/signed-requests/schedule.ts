import { scheduleTarget, selectionOf } from "@kraka/environment";
import {
  sendLogicalRequest,
  type CommandReceipt,
  type FlowPeer,
  type ScheduledTask,
  type SubscriptionId,
} from "@kraka/protocol";
import type { FeatureOffer, Handler } from "./context";

export const scheduleOffer = {
  feature: "scheduledTasks",
  minor: 0,
} as const satisfies FeatureOffer;

const watchers = new WeakMap<FlowPeer, Map<SubscriptionId, () => void>>();
export const schedule: Handler<
  | "schedule.create"
  | "schedule.delete"
  | "schedule.edit"
  | "schedule.list"
  | "schedule.pause"
  | "schedule.readTrigger"
  | "schedule.resume"
  | "schedule.runNow"
  | "schedule.subscribe"
> = (m, c) => {
  if (!c.session.features.includes("scheduledTasks")) return null;
  const tasks = c.store.services.scheduledTasks;
  const { commandId } = m;
  const actor = c.principal;
  const context = { actor, commandId, transaction: c.store };
  const visible = (task: ScheduledTask) => actor.allows("thread.view", scheduleTarget(task));
  const reject = (kind: "notFound" | "invalidState"): CommandReceipt => ({
    kind: "rejected",
    commandId,
    failure: { kind },
  });
  const scope = c.visibility();
  const disclose = (receipt: CommandReceipt) => {
    c.disclose(receipt, () => scope === c.visibility());
    c.wake();
  };
  const settle = (work: Promise<CommandReceipt>) =>
    void work
      .then((receipt) => {
        if (!c.active()) return;
        sendLogicalRequest(c.peer, receipt);
        c.wake();
      })
      .catch(() => c.failed(commandId));
  const after = (probe: Promise<void> | undefined, run: () => CommandReceipt) =>
    settle((probe ?? Promise.resolve()).catch(() => {}).then(run));
  switch (m.method) {
    case "schedule.list":
      disclose({
        kind: "accepted",
        commandId,
        result: {
          kind: "scheduledTaskPage",
          subscriptionId: null,
          ...tasks.page(m.payload, visible),
        },
      });
      return;
    case "schedule.subscribe": {
      const { subscriptionId, projectId } = m.payload;
      let open = watchers.get(c.peer);
      if (!open) {
        open = new Map();
        watchers.set(c.peer, open);
      }
      if (open.has(subscriptionId) || c.subs.has(subscriptionId) || c.gitStatus.has(subscriptionId))
        return reject("invalidState");
      const first = tasks.page({ projectId }, visible);
      let told = first.position;
      const entries = open;
      const unsubscribe = tasks.subscribe(
        c.peer.contained(() => {
          if (!c.active() || c.peer.isClosed) return stop();
          const next = tasks.page({ projectId, after: told }, visible);
          if (!next.tasks.length && !next.triggers.length) return;
          told = next.position;
          c.peer.notify(
            { kind: "schedule.changed", subscriptionId, position: next.position },
            `schedule.changed:${subscriptionId}`,
          );
          c.wake();
        }),
      );
      const stop = () => {
        unsubscribe();
        entries.delete(subscriptionId);
      };
      c.loginSession.signal.addEventListener("abort", stop, { once: true });
      entries.set(subscriptionId, stop);
      disclose({
        kind: "accepted",
        commandId,
        result: { kind: "scheduledTaskPage", subscriptionId, ...first },
      });
      return;
    }
    case "schedule.readTrigger": {
      const stored = tasks.read(m.payload.taskId);
      const trigger = stored && tasks.readTrigger(m.payload.taskId, m.payload.key);
      if (!stored || !trigger || !visible(stored.task)) return reject("notFound");
      disclose({
        kind: "accepted",
        commandId,
        result: {
          kind: "scheduledTrigger",
          trigger,
          task: stored.task,
          position: tasks.position(),
        },
      });
      return;
    }
    case "schedule.create": {
      const { projectId, selection } = m.payload;
      after(tasks.driver?.prepare(projectId, selectionOf(selection), actor.id), () =>
        tasks.create(context, m.payload),
      );
      return;
    }
    case "schedule.edit": {
      const task = tasks.read(m.payload.taskId)?.task;
      after(
        task &&
          tasks.driver?.prepare(
            task.projectId,
            selectionOf(m.payload.selection, task.selection),
            task.creator,
          ),
        () => tasks.edit(context, m.payload),
      );
      return;
    }
    case "schedule.pause":
      after(undefined, () => tasks.pause(context, m.payload));
      return;
    case "schedule.resume":
      after(undefined, () => tasks.resume(context, m.payload));
      return;
    case "schedule.delete":
      after(undefined, () => tasks.remove(context, m.payload));
      return;
    case "schedule.runNow":
      settle(tasks.run({ actor, taskId: m.payload.taskId, commandId }));
      return;
  }
};

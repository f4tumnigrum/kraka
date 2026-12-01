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
/**
 * Reads need thread.view and management needs thread.send, both on the task's real target:
 * its bound thread, or the project that a dispatch starts a thread in.
 */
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
  // A page is shown only while the reader's visible scope is the one it was read under.
  const scope = c.visibility();
  const disclose = (receipt: CommandReceipt) => {
    c.disclose(receipt, () => scope === c.visibility());
    c.wake();
  };
  // A receipt that carries a task is larger than one control frame.
  const settle = (work: Promise<CommandReceipt>) =>
    void work
      .then((receipt) => {
        if (!c.active()) return;
        sendLogicalRequest(c.peer, receipt);
        c.wake();
      })
      .catch(() => c.failed(commandId));
  /** Probes the executor outside the write transaction, then answers on this connection. */
  const after = (probe: Promise<void> | undefined, run: () => CommandReceipt) =>
    // A failed probe is answered by the command itself, which refuses the unusable selection.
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
      const unsubscribe = tasks.subscribe(() => {
        if (!c.active()) return stop();
        const next = tasks.page({ projectId, after: told }, visible);
        if (!next.tasks.length && !next.triggers.length) return;
        told = next.position;
        c.peer.control({ kind: "schedule.changed", subscriptionId, position: next.position });
        c.wake();
      });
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

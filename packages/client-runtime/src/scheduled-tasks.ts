import type {
  ScheduledTask,
  ScheduledTasksChanged,
  ScheduledTrigger,
  ScheduleTriggerKey,
  SyncPosition,
} from "@kraka/protocol";

type Page = {
  position: SyncPosition;
  tasks: readonly ScheduledTask[];
  triggers: readonly ScheduledTrigger[];
};
export type ScheduledTaskView = {
  position: SyncPosition | null;
  tasks: ReadonlyMap<string, ScheduledTask>;
  triggers: ReadonlyMap<string, ScheduledTrigger>;
  announced: SyncPosition | null;
};
export const emptyTaskView: ScheduledTaskView = {
  position: null,
  tasks: new Map(),
  triggers: new Map(),
  announced: null,
};
const later = (a: SyncPosition, b: SyncPosition | null) => b === null || BigInt(a) > BigInt(b);
export function triggerKey(taskId: string, key: ScheduleTriggerKey) {
  return key.kind === "scheduled"
    ? `${taskId}:scheduled:${key.scheduleRevision}:${key.dueAt}`
    : `${taskId}:manual:${key.commandId}`;
}

export function installTaskPage(view: ScheduledTaskView, page: Page): ScheduledTaskView {
  const tasks = new Map(view.tasks),
    triggers = new Map(view.triggers);
  for (const task of page.tasks) {
    const old = tasks.get(task.id);
    if (!old || later(task.changed, old.changed)) tasks.set(task.id, task);
  }
  for (const trigger of page.triggers) {
    const key = triggerKey(trigger.taskId, trigger.key);
    const old = triggers.get(key);
    if (!old || later(trigger.changed, old.changed)) triggers.set(key, trigger);
  }
  return {
    tasks,
    triggers,
    position: later(page.position, view.position) ? page.position : view.position,
    announced: view.announced,
  };
}
export function noteTaskChange(
  view: ScheduledTaskView,
  notice: Pick<ScheduledTasksChanged, "position">,
): ScheduledTaskView {
  return later(notice.position, view.announced) ? { ...view, announced: notice.position } : view;
}
export function owedTaskRead(view: ScheduledTaskView) {
  return view.position !== null && view.announced !== null && later(view.announced, view.position)
    ? view.position
    : null;
}
export const activeTasks = (view: ScheduledTaskView) =>
  [...view.tasks.values()].filter((task) => task.state === "active");
export function latestTrigger(view: ScheduledTaskView, task: ScheduledTask) {
  return task.lastTrigger
    ? (view.triggers.get(triggerKey(task.id, task.lastTrigger)) ?? null)
    : null;
}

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
/** The installed rows of one task subscription. A device keeps deleted tasks so their history still opens. */
export type ScheduledTaskView = {
  position: SyncPosition | null;
  tasks: ReadonlyMap<string, ScheduledTask>;
  triggers: ReadonlyMap<string, ScheduledTrigger>;
  /** The newest change the environment announced. A read is owed while it is ahead of `position`. */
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

/** Installs rows by their own change position. An older or repeated page changes nothing. */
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
/** Records a change notice. One that arrives before the opening page is kept until that page installs. */
export function noteTaskChange(
  view: ScheduledTaskView,
  notice: Pick<ScheduledTasksChanged, "position">,
): ScheduledTaskView {
  return later(notice.position, view.announced) ? { ...view, announced: notice.position } : view;
}
/** The position to read after, or null when the view is current or not yet opened. */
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

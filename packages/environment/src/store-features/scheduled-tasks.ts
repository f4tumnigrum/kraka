import { ScheduledTasks, scheduledTaskTables } from "../schedule/scheduled-tasks";
import type { WithServices } from "../store/store";

declare module "../store/store" {
  interface StoreServices {
    scheduledTasks: ScheduledTasks;
  }
}
// The task, trigger and due-index tables are created by one hook of the store transaction.
export const scheduledTasks = {
  schema: {
    order: 37,
    afterJournal: true,
    run(db) {
      db.exec(scheduledTaskTables);
    },
  },
  services: { order: 46, create: (store) => ({ scheduledTasks: new ScheduledTasks(store) }) },
} satisfies WithServices<"scheduledTasks">;

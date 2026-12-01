import { WorkflowActivities } from "../thread/workflow-activity";
import type { WithServices } from "../store/store";

declare module "../store/store" {
  interface StoreServices {
    workflows: WorkflowActivities;
  }
}

export const workflows: WithServices<"workflows"> = {
  schema: {
    order: 37,
    run(db) {
      db.exec(`
    CREATE TABLE IF NOT EXISTS workflow_activities(thread TEXT NOT NULL,attempt TEXT NOT NULL,node TEXT NOT NULL,run TEXT NOT NULL,kind TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(thread,attempt,node,run));
    CREATE TABLE IF NOT EXISTS workflow_revisions(thread TEXT NOT NULL,attempt TEXT NOT NULL,revision INTEGER NOT NULL,PRIMARY KEY(thread,attempt));
  `);
    },
  },
  services: {
    order: 37,
    create(store) {
      return { workflows: new WorkflowActivities(store) };
    },
  },
  initialize: {
    order: 80,
    run(store) {
      store.services.workflows.recover();
    },
  },
};

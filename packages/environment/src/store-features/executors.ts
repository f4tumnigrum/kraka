import { markStartupDetail } from "../store/writer-startup-timing";
import { executorTables } from "../executor/executor-registry";
import type { StoreFeature } from "../store/store";
export const executors = {
  initialize: {
    order: 30,
    run(store) {
      store.db.exec(executorTables);
      markStartupDetail("db.executors");
    },
  },
} satisfies StoreFeature;

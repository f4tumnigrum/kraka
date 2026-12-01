import { markStartupDetail } from "../store/writer-startup-timing";
import { recoverQueues } from "../thread/input-store";
import type { StoreFeature } from "../store/store";
export const queues = {
  initialize: {
    order: 40,
    run(store, recovery) {
      recoverQueues(store, recovery);
      markStartupDetail("db.queueRecovery");
    },
  },
} satisfies StoreFeature;

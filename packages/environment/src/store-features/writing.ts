import { recoverWritingOperations, writingTables } from "../executor/writing";
import type { StoreFeature } from "../store/store";
export const writing = {
  schema: {
    order: 36,
    run(db) {
      db.exec(writingTables);
    },
  },
  initialize: {
    order: 80,
    run(store) {
      recoverWritingOperations(store);
    },
  },
} satisfies StoreFeature;

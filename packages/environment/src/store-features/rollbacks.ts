import { RollbackOperationStore, rollbackTables } from "../checkpoint/rollback-store";
import { publicationTables } from "../forge/forge-publication-store";
import type { WithServices } from "../store/store";

declare module "../store/store" {
  interface StoreServices {
    rollbacks: RollbackOperationStore;
  }
}
export const rollbacks: WithServices<"rollbacks"> = {
  schema: {
    order: 50,
    run(db) {
      db.exec(rollbackTables + publicationTables);
    },
  },
  services: {
    order: 50,
    create(store) {
      return { rollbacks: new RollbackOperationStore(store) };
    },
  },
};

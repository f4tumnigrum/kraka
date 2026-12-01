import { delegationTables, LocalDelegation } from "../thread/local-delegation";
import type { WithServices } from "../store/store";

declare module "../store/store" {
  interface StoreServices {
    delegation: LocalDelegation;
  }
}

export const delegation: WithServices<"delegation"> = {
  schema: {
    order: 36,
    run(db) {
      db.exec(delegationTables);
    },
  },
  services: {
    order: 36,
    create(store) {
      return { delegation: new LocalDelegation(store) };
    },
  },
};

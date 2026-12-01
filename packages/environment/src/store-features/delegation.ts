import { delegationTables, LocalDelegation } from "../thread/local-delegation";
import type { WithServices } from "./types";

export const delegation: WithServices<{ delegation: LocalDelegation }> = {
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

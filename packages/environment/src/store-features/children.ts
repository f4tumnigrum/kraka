import { childTables, ChildTransfers } from "../thread/child-transfer-store";
import type { WithServices } from "../store/store";

declare module "../store/store" {
  interface StoreServices {
    childTransfers: ChildTransfers;
  }
}

export const children: WithServices<"childTransfers"> = {
  schema: {
    order: 35,
    run(db) {
      db.exec(childTables);
    },
  },
  services: {
    order: 35,
    create(store) {
      return { childTransfers: new ChildTransfers(store) };
    },
  },
};

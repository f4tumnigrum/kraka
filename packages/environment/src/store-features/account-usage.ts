import { AccountUsageStore, accountUsageTables } from "../executor/account-usage";
import type { WithServices } from "../store/store";

declare module "../store/store" {
  interface StoreServices {
    accountUsage: AccountUsageStore;
    quotaReads: Set<Promise<unknown>>;
  }
}
export const accountUsage: WithServices<"accountUsage" | "quotaReads"> = {
  schema: {
    order: 25,
    run(db) {
      db.exec(accountUsageTables);
    },
  },
  services: {
    order: 25,
    create(store) {
      return { accountUsage: new AccountUsageStore(store.db), quotaReads: new Set() };
    },
  },
};

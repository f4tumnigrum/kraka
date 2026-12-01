import { forgeMarkTables, PullReads, readForgeMarkRows } from "../forge/forge-pull-reads";
import type { WithServices } from "../store/store";

declare module "../store/store" {
  interface StoreServices {
    pulls: PullReads;
  }
}

export const forgePulls: WithServices<"pulls"> = {
  schema: {
    order: 36,
    run(db) {
      db.exec(forgeMarkTables);
    },
  },
  services: {
    order: 45,
    create(store) {
      return {
        pulls: new PullReads({
          accounts: {
            withGitHubAccount: (scope, read) => store.services.forge.withGitHubAccount(scope, read),
          },
          marks: (owner, file) => readForgeMarkRows(store.db, owner, file),
        }),
      };
    },
  },
};

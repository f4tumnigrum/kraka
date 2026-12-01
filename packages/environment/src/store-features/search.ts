import { ThreadSearch, threadSearchTables } from "../thread/thread-search-store";
import type { WithServices } from "../store/store";

declare module "../store/store" {
  interface StoreServices {
    search: ThreadSearch;
  }
}

export const search: WithServices<"search"> = {
  // After the journal and the worktree and publication tables its reads join.
  schema: {
    order: 60,
    afterJournal: true,
    run(db) {
      db.exec(threadSearchTables);
    },
  },
  services: {
    order: 60,
    create(store) {
      return { search: new ThreadSearch(store) };
    },
  },
};

import type { WriterFeature } from "./types";

export const threadSearch = {
  register({ store }) {
    return () => store.services.search.follow();
  },
  draining(store) {
    store.services.search.stop();
    return [];
  },
} satisfies WriterFeature;

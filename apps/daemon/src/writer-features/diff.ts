import type { WriterFeature } from "./types";
export const diff = {
  register({ store }) {
    store.services.diffCleanup.registerRecovery(store.recovery);
  },
  draining(store) {
    return store.services.diffReads;
  },
} satisfies WriterFeature;

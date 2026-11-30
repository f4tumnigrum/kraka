import type { WriterFeature } from "./types";

export const forgeWatch = {
  register({ store, schedule }) {
    store.services.forgeWatch.schedule = schedule;
    return () => void store.services.forgeWatch.recover();
  },
  draining: (store) => store.services.forgeWatch.stopReading(),
} satisfies WriterFeature;

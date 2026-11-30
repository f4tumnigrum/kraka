import type { WriterFeature } from "./types";

export const forgeWatch = {
  register({ store, schedule }) {
    store.services.forgeWatch.schedule = schedule;
    return () =>
      void store.services.forgeWatch
        .recover()
        .catch((error) => console.error("Pull request watch recovery failed", error));
  },
  draining: (store) => store.services.forgeWatch.stopReading(),
} satisfies WriterFeature;

import type { WriterFeature } from "./types";

export const forgePublications = {
  register({ store }) {
    return () => void store.services.publications.recover();
  },
  draining(store) {
    return [...store.services.publications.stop(), ...store.services.pullEdits.draining];
  },
} satisfies WriterFeature;

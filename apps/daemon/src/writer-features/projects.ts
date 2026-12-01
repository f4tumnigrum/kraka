import type { WriterFeature } from "./types";

export const projects = {
  register({ store }) {
    return () => store.services.projects.recover();
  },
  draining(store) {
    return [store.services.projects.close()];
  },
} satisfies WriterFeature;

import type { WriterFeature } from "./types";
export const workflows = {
  draining: (store) => store.services.workflows.active,
} satisfies WriterFeature;

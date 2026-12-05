import type { WriterFeature } from "./types";
export const forceStops = {
  draining: (store) => store.services.forceStops.draining(),
} satisfies WriterFeature;

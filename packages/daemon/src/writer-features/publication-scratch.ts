import { abandonedPreflightScratch, releasePreflightScratch } from "@kraka/environment";
import type { WriterFeature } from "./types";
export const publicationScratch = {
  register({ store }) {
    for (const path of abandonedPreflightScratch(store.writer.stateDirectory))
      store.recovery.register("publication-scratch", () => releasePreflightScratch(path));
  },
} satisfies WriterFeature;

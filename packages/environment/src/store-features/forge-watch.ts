import { forgeWatchTables } from "../forge/forge-watch-store";
import { ForgeWatches } from "../forge/forge-watches";
import type { WithServices } from "./types";

export const forgeWatch: WithServices<{ forgeWatch: ForgeWatches }> = {
  // After the publication feature, which creates the link and rate-limit tables.
  schema: {
    order: 56,
    run(db) {
      db.exec(forgeWatchTables);
    },
  },
  services: {
    order: 56,
    create(store) {
      return { forgeWatch: new ForgeWatches(store) };
    },
  },
};

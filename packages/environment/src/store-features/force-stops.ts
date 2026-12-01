import { ForceStops, forceStopTables } from "../thread/force-stop";
import type { StoreFeature } from "./types";
export const forceStops = {
  schema: {
    order: 31,
    run(db) {
      db.exec(forceStopTables);
    },
  },
  services: { order: 31, create: (store) => ({ forceStops: new ForceStops(store) }) },
} satisfies StoreFeature;

import { ForceStops, forceStopTables } from "../thread/force-stop";
import type { WithServices } from "../store/store";

declare module "../store/store" {
  interface StoreServices {
    forceStops: ForceStops;
  }
}
export const forceStops = {
  schema: {
    order: 31,
    run(db) {
      db.exec(forceStopTables);
    },
  },
  services: { order: 31, create: (store) => ({ forceStops: new ForceStops(store) }) },
} satisfies WithServices<"forceStops">;

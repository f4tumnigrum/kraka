import type { WriterFeature } from "./types";
import { OrdinaryStops } from "@kraka/environment";
import { markStartupDetail, type FirstSendStore } from "@kraka/environment";
export const stops = {
  open(
    store: FirstSendStore,
    _login?: unknown,
    _families?: unknown,
    clock?: import("@kraka/environment").StopClock,
  ) {
    const stops = new OrdinaryStops(store, clock);
    markStartupDetail("owner.stops");
    return { services: { stops } };
  },
} satisfies WriterFeature;

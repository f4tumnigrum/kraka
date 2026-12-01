import type { WriterFeature } from "./types";
import type { WriterSetup } from "../work/writer-setup";
import { OrdinaryStops } from "@kraka/environment";
import { markStartupDetail, type EnvironmentStore } from "@kraka/environment";
export const stops = {
  open(store: EnvironmentStore, setup?: WriterSetup) {
    const stops = new OrdinaryStops(store, setup?.clocks?.stop);
    markStartupDetail("owner.stops");
    return { services: { stops } };
  },
} satisfies WriterFeature;

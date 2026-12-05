import type { WriterFeature } from "./types";
import { DevelopmentPortDiscovery } from "../preview/port-discovery";

export const portDiscovery = {
  open(store) {
    return { services: { portDiscovery: new DevelopmentPortDiscovery(store) } };
  },
} satisfies WriterFeature;

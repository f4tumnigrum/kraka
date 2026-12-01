import type { WriterFeature } from "./types";
import { ExecutorInstances } from "../executor/executor-instances";
import { markStartupDetail, type EnvironmentStore } from "@kraka/environment";
export const executors = {
  open(
    store: EnvironmentStore,
    clock?: import("../executor/instance-login").LoginClock,
    families?: readonly import("@kraka/environment").ExecutorFamily[],
  ) {
    const executors = new ExecutorInstances(store, families, clock);
    markStartupDetail("owner.executors");
    return { services: { executors }, close: () => executors.close() };
  },
} satisfies WriterFeature;

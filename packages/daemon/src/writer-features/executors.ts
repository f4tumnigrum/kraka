import type { WriterFeature } from "./types";
import type { WriterSetup } from "../work/writer-setup";
import { ExecutorInstances } from "../executor/executor-instances";
import { markStartupDetail, type EnvironmentStore } from "@kraka/environment";
export const executors = {
  open(store: EnvironmentStore, setup?: WriterSetup) {
    const executors = new ExecutorInstances(store, setup?.options?.families, setup?.clocks?.login);
    markStartupDetail("owner.executors");
    return { services: { executors }, close: () => executors.close() };
  },
} satisfies WriterFeature;

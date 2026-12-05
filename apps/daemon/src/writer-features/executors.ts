import type { WriterFeature } from "./types";
import type { WriterSetup } from "../work/writer-setup";
import { ExecutorInstances } from "../executor/executor-instances";
import { markStartupDetail, type EnvironmentStore } from "@kraka/environment";
export const executors = {
  open(store: EnvironmentStore, setup?: WriterSetup) {
    const executors = new ExecutorInstances(store, setup?.options?.families, setup?.clocks?.login);
    if (!setup?.options?.families && process.env.KRAKA_EXECUTOR_DISCOVERY !== "off")
      executors.discovery = true;
    if (setup?.options?.recentFoldersTemporary)
      executors.temporaryFolders = setup.options.recentFoldersTemporary;
    markStartupDetail("owner.executors");
    return { services: { executors }, close: () => executors.close() };
  },
  register(context) {
    return () => context.executors.startUpkeep();
  },
} satisfies WriterFeature;

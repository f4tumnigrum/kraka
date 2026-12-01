import * as registry from "./registry";
import type { EnvironmentStore } from "@kraka/environment";
import type { RecoveryContext } from "./types";

const features = Object.values(registry);
type Feature = (typeof features)[number];
type Opened = ReturnType<Extract<Feature, { open: unknown }>["open"]>;
type Parts = Opened["services"];
type Keys<T> = T extends object ? keyof T : never;
type Services = { readonly [K in Keys<Parts>]: Extract<Parts, Record<K, unknown>>[K] };

export function openWriterServices(
  store: EnvironmentStore,
  clock?: import("../executor/instance-login").LoginClock,
  families?: readonly import("@kraka/environment").ExecutorFamily[],
  stopClock?: import("@kraka/environment").StopClock,
) {
  const opened: Opened[] = [];
  for (const feature of features)
    if ("open" in feature) {
      // Each feature takes the leading arguments it needs.
      const open: (
        ...args: [EnvironmentStore, typeof clock, typeof families, typeof stopClock]
      ) => Opened = feature.open;
      opened.push(open(store, clock, families, stopClock));
    }
  const services: Services = Object.assign({}, ...opened.map((part) => part.services));
  return {
    ...services,
    async close() {
      for (const part of opened) if ("close" in part) await part.close();
    },
  };
}
export function registerRecovery(context: RecoveryContext) {
  const afterReady: (() => void)[] = [];
  for (const feature of features) {
    if ("register" in feature) {
      const run = feature.register(context);
      if (run) afterReady.push(run);
    }
  }
  return () => {
    for (const run of afterReady) run();
  };
}
export function draining(store: EnvironmentStore) {
  return features.flatMap<Promise<unknown>>((f) => ("draining" in f ? [...f.draining(store)] : []));
}

import { WritingOperations, type EnvironmentStore, type WritingHost } from "@kraka/environment";
import type { ExecutorInstances } from "./executor-instances";

/** Reads every fact from one lookup of the instance, so a permit and its checks describe the same snapshot. */
export function writingHost(instances: ExecutorInstances): WritingHost {
  return {
    async instance(actor, projectId, instanceId) {
      const entry = await instances.lookup(instanceId, actor.id, projectId);
      if (!entry) return null;
      const { reg, probe, snapshot, cwd } = entry;
      return {
        family: reg.family,
        instanceId,
        enabled: reg.enabled,
        configurationVersion: reg.version,
        capabilityVersion: snapshot.version,
        readiness: { ...probe.declaration.readiness },
        textGeneration: probe.declaration.textGeneration,
        models: probe.models,
        current: () => instances.current(instanceId, actor.id, cwd) === entry,
        // An instance service: no coding session is opened and no thread binding is read or replaced.
        generate: ({ capabilityVersion, support, stillAllowed }, command) =>
          probe
            .driver(0)
            .invokeInstance(
              { capabilityVersion, support, ...(stillAllowed && { stillAllowed }) },
              command,
            ),
      };
    },
  };
}
const services = new WeakMap<EnvironmentStore, WritingOperations>();
export function writingOperations(store: EnvironmentStore, instances: ExecutorInstances) {
  let service = services.get(store);
  if (!service) {
    service = new WritingOperations(store, writingHost(instances));
    services.set(store, service);
  }
  return service;
}

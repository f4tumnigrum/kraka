import * as v from "valibot";
import {
  NativeSessionImports,
  type EnvironmentStore,
  type NativeHistoryHost,
} from "@kraka/environment";
import { DeliveryIdSchema } from "@kraka/protocol";
import type { ExecutorInstances } from "./executor-instances";

/** Reads each fact from the instance's current registration, probe and published snapshot. */
export function nativeHistoryHost(instances: ExecutorInstances): NativeHistoryHost {
  return {
    async instance(actor, projectId, instanceId) {
      const entry = await instances.lookup(instanceId, actor.id, projectId);
      if (!entry) return null;
      const { reg, probe, snapshot, cwd } = entry;
      const history = snapshot.matrix.readHistory;
      const transition = probe.sessionTransition;
      return {
        family: reg.family,
        instanceId,
        displayName: reg.displayName,
        enabled: reg.enabled,
        directory: cwd,
        history,
        resume: snapshot.matrix.resumeSessionAfterProcessExit,
        readiness: { ...probe.declaration.readiness },
        permission: snapshot.permission,
        model: probe.selectModel(reg.model),
        identity: transition
          ? { account: transition.account, continuationKey: transition.continuationKey }
          : null,
        startable(mode) {
          if (!instances.select(entry, undefined)) return "notReady";
          return mode && !instances.select(entry, undefined, mode) ? "modeOverCeiling" : "yes";
        },
        current: () => instances.current(instanceId, actor.id, cwd) === entry,
        async discover({ cursor, session }) {
          if (history.kind === "unsupported")
            return { kind: "rejected", reason: "unsupported", message: history.reason };
          const page = await probe.driver(0).invokeInstance(
            { capabilityVersion: probe.declaration.version, support: history },
            {
              kind: "service",
              capability: "readHistory",
              deliveryId: v.parse(DeliveryIdSchema, crypto.randomUUID()),
              request: {
                kind: "discover",
                instance: { family: reg.family, instanceId },
                credentialVersion: reg.credential?.version ?? null,
                projectId,
                canonicalDirectory: cwd,
                cursor,
                session,
              },
            },
          );
          return page.kind === "ok" ? { kind: "ok", value: page.value.result } : page;
        },
      };
    },
  };
}
const imports = new WeakMap<EnvironmentStore, NativeSessionImports>();
export function nativeSessionImports(store: EnvironmentStore, instances: ExecutorInstances) {
  let service = imports.get(store);
  if (!service) {
    service = new NativeSessionImports(store, nativeHistoryHost(instances));
    imports.set(store, service);
  }
  return service;
}

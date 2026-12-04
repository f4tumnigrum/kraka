import type { EnvironmentId, Route } from "@kraka/protocol";
import { DeviceKeyMissing, type DeviceKey } from "../device-key";
import type { DaemonReport } from "./local-daemon";
import { localRoute, savedEnvironments, savedLocalRoutes, saveLocalRoute } from "./local-site";
import type { ReachStep, WorkReach, WorkStorage } from "./work-reach";

export type BootstrapAnswer = "registered" | "unavailable" | "refused";

export interface WorkSite extends WorkStorage {
  readonly environments: () => EnvironmentId[];
  readonly key: (environmentId: EnvironmentId) => Promise<DeviceKey>;
  readonly instance: (starting: () => void) => Promise<DaemonReport>;
  readonly bootstrap?: (environmentId: EnvironmentId) => Promise<BootstrapAnswer>;
  readonly unregistrable?: string;
  readonly foreign?: (environmentId: EnvironmentId) => boolean;
}

export function localReach(site: WorkSite): WorkReach {
  const refusedBy = new Set<EnvironmentId>();
  let unavailableTries = 0;

  async function open(step: ReachStep) {
    const { publish, synthetic } = step;
    const unpaired = (running: boolean) => {
      publish({
        session: synthetic({
          phase: "unpaired",
          reason: site.bootstrap ? "notRegistered" : "pairingRequired",
        }),
        environment: null,
        permissions: [],
        project: null,
        reconnecting: false,
        start:
          site.unregistrable === undefined ? null : { phase: "failed", detail: site.unregistrable },
      });
      step.later(running ? step.unpairedMs : step.unpairedMs * 2 ** Math.min(4, unavailableTries));
      return null;
    };
    const corrupt = () => {
      publish({
        session: synthetic({
          phase: "failed",
          failure: { stage: "credentials", reason: "corruptRecord" },
        }),
        reconnecting: false,
      });
      return null;
    };
    const absent = () => {
      publish({
        session: synthetic({
          phase: "failed",
          failure: { stage: "route", reason: "connectionRefused" },
        }),
        environment: null,
        permissions: [],
        project: null,
      });
      step.reconnect();
      return null;
    };
    const registeredNow = (): EnvironmentId[] | null => {
      try {
        return site.environments();
      } catch (error) {
        return error instanceof DeviceKeyMissing ? [] : null;
      }
    };
    const notRunning = () =>
      synthetic({ phase: "failed", failure: { stage: "route", reason: "connectionRefused" } });
    const local = await site
      .instance(() => {
        if (step.current())
          publish({ session: notRunning(), reconnecting: true, start: { phase: "starting" } });
      })
      .catch((): DaemonReport => ({ kind: "absent" }));
    if (!step.current()) return null;
    if (local.kind === "failed") {
      publish({
        session: notRunning(),
        reconnecting: false,
        start: { phase: "failed", detail: local.detail },
      });
      return null;
    }
    const instance = local.kind === "running" ? local.instance : null;
    if (instance && site.foreign?.(instance.environmentId)) return unpaired(true);
    let registered = registeredNow();
    if (registered === null) return corrupt();
    if (instance && !registered.includes(instance.environmentId)) {
      const bootstrap = site.bootstrap;
      if (!bootstrap || refusedBy.has(instance.environmentId)) return unpaired(true);
      const answer = await bootstrap(instance.environmentId).catch(
        (): BootstrapAnswer => "unavailable",
      );
      if (!step.current()) return null;
      if (answer === "refused") refusedBy.add(instance.environmentId);
      unavailableTries = answer === "unavailable" ? unavailableTries + 1 : 0;
      registered = registeredNow();
      if (registered === null) return corrupt();
      if (answer !== "registered" || !registered.includes(instance.environmentId))
        return unpaired(true);
    }
    unavailableTries = 0;
    if (step.link().start !== null) publish({ start: null });
    const saved = instance
      ? []
      : await savedEnvironments(site.state).catch((): EnvironmentId[] => []);
    if (!step.current()) return null;
    const environmentId = instance
      ? instance.environmentId
      : (registered.find((id) => saved.includes(id)) ??
        (registered.length === 1 ? registered[0] : undefined));
    if (environmentId === undefined) return absent();
    let key: DeviceKey;
    try {
      key = await site.key(environmentId);
    } catch (error) {
      if (!step.current()) return null;
      if (error instanceof DeviceKeyMissing) return unpaired(instance !== null);
      return corrupt();
    }
    if (!step.current()) return null;
    const route = instance ? localRoute(instance) : null;
    if (route) await saveLocalRoute(site.state, key.registration.identity, route).catch(() => {});
    const routes = await savedLocalRoutes(site.state, key.registration.identity).catch(
      (): Route[] => [],
    );
    return { key, routes };
  }

  return {
    local: true,
    open,
    retry() {
      unavailableTries = 0;
      refusedBy.clear();
    },
  };
}

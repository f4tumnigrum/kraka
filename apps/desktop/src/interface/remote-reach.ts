import type { EnvironmentId, EnvironmentIdentity, Route } from "@kraka/protocol";
import { DeviceKeyMissing, type DeviceKey } from "../device-key";
import type { ReachStep, WorkReach } from "./work-reach";

export function remoteReach(input: {
  readonly environmentId: EnvironmentId;
  readonly key: (environmentId: EnvironmentId) => Promise<DeviceKey>;
  readonly routes: (identity: EnvironmentIdentity, step: ReachStep) => Promise<Route[]>;
}): WorkReach {
  async function open(step: ReachStep) {
    let key: DeviceKey;
    try {
      key = await input.key(input.environmentId);
    } catch (error) {
      if (!step.current()) return null;
      if (error instanceof DeviceKeyMissing) {
        step.publish({
          session: step.synthetic({ phase: "unpaired", reason: "pairingRequired" }),
          environment: { id: input.environmentId },
          permissions: [],
          project: null,
          reconnecting: false,
        });
        step.later(step.unpairedMs);
      } else
        step.publish({
          session: step.synthetic({
            phase: "failed",
            failure: { stage: "credentials", reason: "corruptRecord" },
          }),
          reconnecting: false,
        });
      return null;
    }
    if (!step.current()) return null;
    if (key.registration.identity.id !== input.environmentId) return null;
    const routes = await input.routes(key.registration.identity, step).catch((): Route[] => []);
    if (!step.current()) return null;
    return { key, routes };
  }
  return { local: false, open };
}

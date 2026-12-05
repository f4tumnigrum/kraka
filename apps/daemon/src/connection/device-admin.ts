import type { AccessStore } from "@kraka/environment";
import {
  LINKED_ORIGINS_MINOR,
  type CommandReceipt,
  type LifecycleSettings,
  type ReachOrigin,
  type ReachState,
  type SignedRequest,
} from "@kraka/protocol";

export const administrationMethods = [
  "access.grant",
  "access.listChanges",
  "access.listGrants",
  "access.listSessions",
  "access.revoke",
  "device.forget",
  "device.invite",
  "device.list",
  "device.pairing.approve",
  "device.pairing.cancel",
  "device.pairing.invite",
  "device.pairing.listApplications",
  "device.pairing.listInvites",
  "device.pairing.listPending",
  "device.pairing.reject",
  "device.rename",
  "device.renewKey",
  "device.revoke",
  "host.readLifecycle",
  "host.setLifecycle",
  "reach.read",
  "reach.setTailscale",
] as const satisfies readonly SignedRequest["method"][];
export type AdministrationMethod = (typeof administrationMethods)[number];
type Administration = Extract<SignedRequest, { method: AdministrationMethod }>;
type Actor = NonNullable<ReturnType<AccessStore["device"]>>;

export interface HostControls {
  runsAs: LifecycleSettings["runsAs"];
  reach(): ReachState;
  setTailscale(enabled: boolean): Promise<ReachState> | null;
  revision(): number;
}

export function loopbackControls(origins: () => readonly ReachOrigin[]): HostControls {
  return {
    runsAs: "foreground",
    reach: () => ({
      origins: [...origins()],
      tailscale: {
        enabled: false,
        phase: "off",
        version: null,
        dnsName: null,
        origin: null,
        missing: [],
        checkedAt: null,
      },
    }),
    setTailscale: () => null,
    revision: () => 0,
  };
}

const withoutPageOrigin = <T extends { pageOrigin?: string | undefined }>({
  pageOrigin: _pageOrigin,
  ...rest
}: T) => rest;

export function forProtocolMinor(receipt: CommandReceipt, minor: number): CommandReceipt {
  if (minor >= LINKED_ORIGINS_MINOR || receipt.kind !== "accepted") return receipt;
  const result = receipt.result;
  switch (result.kind) {
    case "devicesListed":
      return { ...receipt, result: { ...result, devices: result.devices.map(withoutPageOrigin) } };
    case "deviceRenamed":
      return { ...receipt, result: { ...result, device: withoutPageOrigin(result.device) } };
    case "pendingListed":
      return {
        ...receipt,
        result: { ...result, applications: result.applications.map(withoutPageOrigin) },
      };
    default:
      return receipt;
  }
}

const methodSet: ReadonlySet<string> = new Set(administrationMethods);
export function isAdministration(request: SignedRequest): request is Administration {
  return methodSet.has(request.method);
}

export const notOwner = (
  store: AccessStore,
  commandId: Administration["commandId"],
): CommandReceipt => ({
  kind: "rejected",
  commandId,
  failure: { kind: "missingPermission", permission: "access.give", target: store.target },
});

function ownerAllowed(store: AccessStore, actor: Actor) {
  return (
    store.isOwner(actor.principal.deviceId) &&
    !!store.ceiling(actor.principal.id, store.target, "access.give")
  );
}

export function administer(
  host: { store: AccessStore; controls: HostControls },
  actor: Actor,
  request: Administration,
): CommandReceipt | Promise<CommandReceipt> {
  const { store, controls } = host;
  const accepted = (result: Extract<CommandReceipt, { kind: "accepted" }>["result"]) =>
    ({ kind: "accepted", commandId: request.commandId, result }) satisfies CommandReceipt;
  switch (request.method) {
    case "device.renewKey":
      return store.renewKey(actor, request.commandId, request.payload);
    case "device.revoke":
      return store.revokeDevice({ actor, commandId: request.commandId, ...request.payload });
    case "device.forget":
      return store.forgetSelf(actor, request.commandId, request.payload);
    case "reach.read":
      return ownerAllowed(store, actor)
        ? accepted({ kind: "reachRead", reach: controls.reach() })
        : notOwner(store, request.commandId);
    case "reach.setTailscale": {
      if (!ownerAllowed(store, actor)) return notOwner(store, request.commandId);
      const changing = controls.setTailscale(request.payload.enabled);
      if (!changing)
        return {
          kind: "rejected",
          commandId: request.commandId,
          failure: { kind: "unsupported" },
        };
      return changing.then((reach) =>
        ownerAllowed(store, actor)
          ? accepted({ kind: "reachRead", reach })
          : notOwner(store, request.commandId),
      );
    }
    case "host.readLifecycle":
    case "host.setLifecycle": {
      if (!ownerAllowed(store, actor)) return notOwner(store, request.commandId);
      const settings =
        request.method === "host.setLifecycle"
          ? store.saveHostSettings({ idleExitMinutes: request.payload.idleExitMinutes })
          : store.hostSettings();
      return accepted({
        kind: "lifecycleRead",
        lifecycle: { runsAs: controls.runsAs, idleExitMinutes: settings.idleExitMinutes },
      });
    }
    default:
      return store.command(actor, request);
  }
}

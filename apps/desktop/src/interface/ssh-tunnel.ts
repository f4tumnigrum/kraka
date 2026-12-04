import * as v from "valibot";
import {
  RouteIdSchema,
  type DesktopAddProblem,
  type EnvironmentId,
  type SshProfile,
} from "@kraka/protocol";
import {
  SshForwardManager,
  type SshChild,
  type SshForward,
  type SshForwardOpen,
} from "../ssh-forward";
import { freeLoopbackPort, spawnSystemSsh } from "../ssh-process";

export type TunnelOpen =
  | { readonly kind: "ready"; readonly forward: SshForward }
  | {
      readonly kind: "failed";
      readonly problem: DesktopAddProblem;
      readonly detail: string | null;
    };

export interface SshTunnel {
  readonly open: (profile: SshProfile) => Promise<TunnelOpen>;
  readonly close: () => Promise<void>;
}

export interface TunnelHost {
  readonly configFile: string | null;
  readonly launch?: (args: readonly string[]) => SshChild;
  readonly freePort?: () => Promise<number>;
}

export function sshRouteId(environmentId: EnvironmentId) {
  return v.parse(RouteIdSchema, `${environmentId}-ssh`);
}

export function tunnelProblem(
  opened: Extract<SshForwardOpen, { kind: "unavailable" }>,
): DesktopAddProblem {
  if (opened.reason === "hostKey")
    return opened.detail?.reason === "keyChanged" ? "hostKeyChanged" : "hostKey";
  if (opened.reason === "login") return "login";
  return "ssh";
}

function sameProfile(a: SshProfile, b: SshProfile): boolean {
  return (
    a.environmentId === b.environmentId &&
    a.hostAlias === b.hostAlias &&
    a.remotePort === b.remotePort &&
    a.user === b.user &&
    a.port === b.port
  );
}

export function sshTunnel(host: TunnelHost): SshTunnel {
  let wanted: SshProfile | null = null;
  let live: { readonly profile: SshProfile; readonly forward: SshForward } | null = null;
  let epochs = 0;
  let closed = false;
  const manager = new SshForwardManager({
    profile: async (key) =>
      wanted !== null &&
      wanted.environmentId === key.environmentId &&
      sshRouteId(wanted.environmentId) === key.routeId
        ? wanted
        : null,
    freePort: host.freePort ?? freeLoopbackPort,
    launch: host.launch ?? spawnSystemSsh,
    after(ms, callback) {
      const timer = setTimeout(callback, ms);
      return () => clearTimeout(timer);
    },
    epoch: () => ++epochs,
    ...(host.configFile === null ? {} : { configFile: host.configFile }),
  });
  return {
    async open(profile) {
      if (closed) return { kind: "failed", problem: "ssh", detail: null };
      if (live !== null && sameProfile(live.profile, profile))
        return { kind: "ready", forward: live.forward };
      wanted = profile;
      const opened = await manager.open({
        environmentId: profile.environmentId,
        routeId: sshRouteId(profile.environmentId),
      });
      if (opened.kind !== "ready")
        return { kind: "failed", problem: tunnelProblem(opened), detail: null };
      if (closed) {
        await manager.release(opened.forward);
        return { kind: "failed", problem: "ssh", detail: null };
      }
      const forward = opened.forward;
      live = { profile, forward };
      void forward.exited.then(() => {
        if (live?.forward === forward) live = null;
      });
      await manager.accept(forward);
      return { kind: "ready", forward };
    },
    async close() {
      closed = true;
      live = null;
      await manager.closeAll();
    },
  };
}

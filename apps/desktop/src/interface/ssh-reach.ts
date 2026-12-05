import type { EnvironmentId, Route, SshProfile } from "@kraka/protocol";
import type { TransactionalState } from "@kraka/client-runtime";
import type { SshCommand } from "../ssh-command";
import { log } from "./log";
import { moveSshPort, readSshProfile } from "./machine-store";
import { sshRemote } from "./ssh-remote";
import { sshRouteId, type SshTunnel } from "./ssh-tunnel";
import type { ReachStep } from "./work-reach";

export interface SshLink {
  readonly route: (step: ReachStep) => Promise<Route | null>;
  readonly close: () => Promise<void>;
}

export function sshLink(input: {
  readonly environmentId: EnvironmentId;
  readonly catalog: TransactionalState;
  readonly command: (profile: SshProfile) => SshCommand;
  readonly tunnel: SshTunnel;
}): SshLink {
  let closed = false;
  return {
    async route(step) {
      const saved = await readSshProfile(input.catalog, input.environmentId).catch(() => null);
      if (saved === null || closed || !step.current()) return null;
      const host = await sshRemote(input.command(saved)).ensure();
      if (closed || !step.current()) return null;
      if (!host.ok) {
        log("info", `could not reach an SSH machine (${host.problem})`);
        return null;
      }
      if (host.value.environmentId !== input.environmentId) {
        log("error", "an SSH machine now answers as another machine");
        return null;
      }
      const profile =
        host.value.port === saved.remotePort
          ? saved
          : await moveSshPort(input.catalog, input.environmentId, host.value.port).catch(
              () => null,
            );
      if (profile === null || closed || !step.current()) return null;
      const opened = await input.tunnel.open(profile);
      if (opened.kind !== "ready" || closed || !step.current()) return null;
      void opened.forward.exited.then(() => {
        if (!closed && step.current()) step.reconnect();
      });
      return {
        id: sshRouteId(input.environmentId),
        environmentId: input.environmentId,
        kind: "ssh",
        endpoint: opened.forward.origin,
        status: { kind: "untested" },
      };
    },
    async close() {
      closed = true;
      await input.tunnel.close();
    },
  };
}

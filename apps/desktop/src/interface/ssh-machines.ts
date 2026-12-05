import type { EnvironmentId } from "@kraka/protocol";
import type { TransactionalState } from "@kraka/client-runtime";
import { systemSshCommand } from "../ssh-command";
import { readSshHosts, type SshPlaces } from "../ssh-hosts";
import type { Pairing } from "./machine-pairing";
import type { SshAdding } from "./machines-service";
import { installedRelease, localSystem, startSshAddition } from "./ssh-addition";
import { sshLink, type SshLink } from "./ssh-reach";
import { sshRemote } from "./ssh-remote";
import { sshTunnel } from "./ssh-tunnel";

export function systemSshAdding(input: {
  readonly places: SshPlaces;
  readonly home: string;
  readonly prefix: string;
  readonly pair: Pairing;
}): SshAdding {
  const { places } = input;
  return {
    hosts: () => readSshHosts(places, input.home),
    start(start) {
      const { destination } = start;
      const tunnel = sshTunnel({ configFile: places.configFlag });
      return startSshAddition({
        ...start,
        remote: sshRemote(
          systemSshCommand(
            {
              hostAlias: destination.host,
              ...(destination.user === null ? {} : { user: destination.user }),
              ...(destination.port === null ? {} : { port: destination.port }),
            },
            places.configFlag,
          ),
        ),
        local: localSystem(),
        release: () => installedRelease(input.prefix),
        tunnel: (profile) => tunnel.open(profile),
        closeTunnel: () => tunnel.close(),
        pair: input.pair,
      });
    },
  };
}

export function systemSshLink(input: {
  readonly places: SshPlaces;
  readonly environmentId: EnvironmentId;
  readonly catalog: TransactionalState;
}): SshLink {
  return sshLink({
    environmentId: input.environmentId,
    catalog: input.catalog,
    command: (profile) => systemSshCommand(profile, input.places.configFlag),
    tunnel: sshTunnel({ configFile: input.places.configFlag }),
  });
}

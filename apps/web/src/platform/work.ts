import type { AddSource, Language } from "@kraka/interface-core";
import type { MachineReach, Machines } from "./contract";
import type { EnvironmentLink } from "./live/link";
import { liveWork } from "./live/live-platform";
import { offlineLink } from "./live/offline-link";
import { machineNames } from "./machines/machine-names";
import { singleMachine } from "./machines/single-machine";

export async function machinesFor(
  language: Language,
  link: EnvironmentLink | null,
  reach: MachineReach,
  source: AddSource,
): Promise<Machines> {
  if (process.env.NODE_ENV !== "production" && process.env.KRAKA_WEB_WORK !== "live") {
    const [{ sampleMachines }, { sampleFlags }] = await Promise.all([
      import("../dev/sample-machines"),
      import("../dev/sample-flags"),
    ]);
    const access = globalThis.localStorage?.getItem("kraka.sample.access");
    const flags = sampleFlags(globalThis.location?.search ?? "", access === "limited");
    return sampleMachines({
      language,
      access: flags.owner ? "full" : "limited",
      flags,
      names: machineNames(),
    });
  }
  return singleMachine(liveWork(link ?? offlineLink()), reach, source);
}

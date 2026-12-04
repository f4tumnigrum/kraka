import type { ThreadLinkTarget } from "@kraka/client-runtime";
import { isMachineId, localMachine } from "@kraka/interface-core";

export function threadRoute(threadId: string, machine: string = localMachine): string {
  return machine === localMachine
    ? `/c/${encodeURIComponent(threadId)}`
    : `/c/${encodeURIComponent(machine)}/${encodeURIComponent(threadId)}`;
}

export function linkRoute(
  target: ThreadLinkTarget,
  machineOf: (environmentId: string) => string | null,
): string | null {
  const machine = machineOf(target.environmentId);
  if (machine !== null) return threadRoute(target.threadId, machine);
  return isMachineId(target.environmentId)
    ? threadRoute(target.threadId, target.environmentId)
    : null;
}

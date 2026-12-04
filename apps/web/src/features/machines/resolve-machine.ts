import { type MachineStatus, localMachine, machineOfEnvironment } from "@kraka/interface-core";
import type { Machine } from "../../platform/contract";

export type Resolved =
  | { readonly kind: "machine"; readonly machine: Machine }
  | { readonly kind: "pending" }
  | { readonly kind: "missing"; readonly id: string };

export function resolveMachine(
  machines: readonly Machine[],
  id: string | undefined,
  localStatus: MachineStatus | null,
): Resolved {
  const wanted = id ?? localMachine;
  const found = machineOfEnvironment(machines, wanted);
  if (found !== undefined) return { kind: "machine", machine: found };
  const local = machines.find((machine) => machine.local);
  if (
    wanted === localMachine ||
    (local !== undefined && local.environmentId === null && localStatus === "connecting")
  )
    return { kind: "pending" };
  return { kind: "missing", id: wanted };
}

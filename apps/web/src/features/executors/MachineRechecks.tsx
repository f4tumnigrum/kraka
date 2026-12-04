import type { Machine } from "../../platform/contract";
import { useRecheck } from "./use-recheck";

function MachineRecheck({ machine }: { readonly machine: Machine }) {
  useRecheck(machine.work);
  return null;
}

export function MachineRechecks({ machines }: { readonly machines: readonly Machine[] }) {
  return machines.map((machine) => <MachineRecheck key={machine.id} machine={machine} />);
}

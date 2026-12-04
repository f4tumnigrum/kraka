import { shortIdentity, type Text } from "@kraka/interface-core";
import type { Machine } from "../../platform/contract";

export function machineName(text: Text, machine: Pick<Machine, "label" | "local" | "id">): string {
  if (machine.label !== null) return machine.label;
  return machine.local ? text.machines.thisComputer : shortIdentity(machine.id, 4);
}

export function reachText(text: Text, machine: Pick<Machine, "reach">): string {
  const { reach } = machine;
  switch (reach.kind) {
    case "this":
      return text.machines.reach.this;
    case "page":
      return text.machines.reach.page;
    case "address":
      return text.machines.reach.address(hostOf(reach.origin));
    case "ssh":
      return text.machines.reach.ssh(reach.host);
  }
}

function hostOf(origin: string): string {
  try {
    return new URL(origin).host;
  } catch {
    return origin;
  }
}

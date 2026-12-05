import { type Text, splitMachineKey } from "@kraka/interface-core";
import type { MachineState } from "./machine-world";
import { machineName } from "./machine-name";

export interface RowMachine {
  readonly name: string;
  readonly offline: boolean;
}

export function rowMachineOf(
  text: Text,
  states: readonly MachineState[],
  key: string,
): RowMachine | null {
  if (states.length < 2) return null;
  const machine = splitMachineKey(key)?.machine;
  const owner = states.find((state) => state.machine.id === machine);
  if (owner === undefined || owner.machine.local) return null;
  return { name: machineName(text, owner.machine), offline: owner.status !== "online" };
}

export function placeWithMachine(
  text: Text,
  place: string | null,
  machine: RowMachine | null,
): string | null {
  if (machine === null) return place;
  return [
    place ?? text.list.noProject,
    machine.name,
    ...(machine.offline ? [text.machines.offline] : []),
  ].join(" · ");
}

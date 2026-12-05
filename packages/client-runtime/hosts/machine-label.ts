import { findMachineLabel } from "./machine-name";

let found: { label: string | null } | undefined;
export function machineLabel(): string | null {
  found ??= { label: findMachineLabel() };
  return found.label;
}

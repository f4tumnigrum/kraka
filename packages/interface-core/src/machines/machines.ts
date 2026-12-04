export const localMachine = "local";

const machineShape = /^[A-Za-z0-9_-]{1,128}$/;

export const settingsPages = [
  "general",
  "appearance",
  "keys",
  "usage",
  "executors",
  "devices",
  "machines",
  "about",
] as const;

export type SettingsPage = (typeof settingsPages)[number];

export const machinePages = [
  "usage",
  "executors",
  "devices",
] as const satisfies readonly SettingsPage[];

export type MachinePage = (typeof machinePages)[number];

const reserved: ReadonlySet<string> = new Set<string>([
  localMachine,
  "settings",
  "c",
  "new",
  ...settingsPages,
]);

export function isMachineId(value: unknown): value is string {
  return typeof value === "string" && machineShape.test(value) && !reserved.has(value);
}

export function machinePageOf(page: SettingsPage): MachinePage | null {
  return machinePages.find((known) => known === page) ?? null;
}

export function machineKey(machine: string, id: string): string {
  return `${machine}/${id}`;
}

export interface MachineKeyParts {
  readonly machine: string;
  readonly id: string;
}

export function splitMachineKey(key: string): MachineKeyParts | null {
  const at = key.indexOf("/");
  if (at <= 0 || at === key.length - 1) return null;
  const machine = key.slice(0, at);
  return machine === localMachine || isMachineId(machine)
    ? { machine, id: key.slice(at + 1) }
    : null;
}

export function keyedBy(key: string, machine: string): string | null {
  const parts = splitMachineKey(key);
  return parts !== null && parts.machine === machine ? parts.id : null;
}

export const machineStatuses = [
  "online",
  "connecting",
  "reconnecting",
  "offline",
  "outdated",
  "unpaired",
] as const;

export type MachineStatus = (typeof machineStatuses)[number];

const outdatedProblems: ReadonlySet<string> = new Set([
  "local.client.daemon_too_old",
  "local.client.client_too_old",
]);

export interface MachineLink {
  readonly link: "connected" | "connecting" | "reconnecting" | "offline";
  readonly problem: string | null;
  readonly pairing: object | null;
}

export function machineStatus(connection: MachineLink): MachineStatus {
  if (connection.link === "connected") return "online";
  if (connection.problem !== null && outdatedProblems.has(connection.problem)) return "outdated";
  if (connection.pairing !== null) return "unpaired";
  return connection.link;
}

export interface MachineEntry {
  readonly id: string;
  readonly local: boolean;
}

export function admitMachines<M extends MachineEntry>(machines: readonly M[]): readonly M[] {
  const local = machines.find((machine) => machine.local && machine.id === localMachine);
  const seen = new Set<string>([localMachine]);
  const admitted: M[] = local === undefined ? [] : [local];
  for (const machine of machines) {
    if (machine.local || !isMachineId(machine.id) || seen.has(machine.id)) continue;
    seen.add(machine.id);
    admitted.push(machine);
  }
  return admitted;
}

export function machineOfEnvironment<
  M extends MachineEntry & { readonly environmentId: string | null },
>(machines: readonly M[], id: string): M | undefined {
  return (
    machines.find((machine) => machine.id === id) ??
    machines.find((machine) => machine.local && machine.environmentId === id)
  );
}

export const maxMachineName = 60;

export function cleanMachineName(name: string): string | null {
  const clean = name.replace(/\s+/g, " ").trim();
  return clean === "" ? null : clean.slice(0, maxMachineName);
}

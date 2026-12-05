import {
  type Catalog,
  type Connection,
  type Creation,
  type ProjectAccess,
  type MachineStatus,
  localMachine,
  machineStatus,
} from "@kraka/interface-core";
import { joined } from "../../lib/joined";
import type { Machine, Machines, Readable } from "../../platform/contract";
import { type MergedThreads, mergedThreads } from "./merged-threads";

export interface MachineState {
  readonly machine: Machine;
  readonly connection: Connection;
  readonly status: MachineStatus;
}

export interface MachineCatalog {
  readonly machine: Machine;
  readonly catalog: Catalog;
}

export interface MachineProjects {
  readonly machine: Machine;
  readonly creations: readonly Creation[];
}

export interface MachineAccess {
  readonly machine: Machine;
  readonly access: ProjectAccess;
}

export interface MachineWorld {
  readonly list: Readable<readonly Machine[]>;
  readonly threads: MergedThreads;
  readonly states: Readable<readonly MachineState[]>;
  readonly catalogs: Readable<readonly MachineCatalog[]>;
  readonly creations: Readable<readonly MachineProjects[]>;
  readonly access: Readable<readonly MachineAccess[]>;
}

const worlds = new WeakMap<Machines, MachineWorld>();

export function worldOf(machines: Machines): MachineWorld {
  const found = worlds.get(machines);
  if (found !== undefined) return found;
  const world: MachineWorld = {
    list: machines.list,
    threads: mergedThreads(machines.list),
    states: joined(
      machines.list,
      (machine) => machine.work.connection,
      (entries) =>
        entries.map(([machine, connection]) => ({
          machine,
          connection,
          status: machineStatus(connection),
        })),
    ),
    catalogs: joined(
      machines.list,
      (machine) => machine.work.catalog,
      (entries) => entries.map(([machine, catalog]) => ({ machine, catalog })),
    ),
    creations: joined(
      machines.list,
      (machine) => machine.work.projects.creations,
      (entries) => entries.map(([machine, creations]) => ({ machine, creations })),
    ),
    access: joined(
      machines.list,
      (machine) => machine.work.projects.access,
      (entries) => entries.map(([machine, access]) => ({ machine, access })),
    ),
  };
  worlds.set(machines, world);
  return world;
}

export function localOf(list: readonly Machine[]): Machine | undefined {
  return list.find((machine) => machine.id === localMachine) ?? list[0];
}

export function knownMachineIds(list: readonly Machine[]): readonly string[] {
  return list.flatMap((machine) =>
    machine.environmentId === null ? [machine.id] : [machine.id, machine.environmentId],
  );
}

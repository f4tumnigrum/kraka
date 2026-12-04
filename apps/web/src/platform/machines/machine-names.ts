import { cleanMachineName, localMachine } from "@kraka/interface-core";
import { Store } from "../../lib/store";
import type { Readable } from "../contract";

export interface MachineNames {
  readonly names: Readable<Readonly<Record<string, string>>>;
  readonly set: (id: string, name: string | null) => void;
}

const storageKey = "kraka.machines.names";

interface NameStorage {
  readonly getItem: (key: string) => string | null;
  readonly setItem: (key: string, value: string) => void;
}

interface CarriedStorage extends NameStorage {
  readonly removeItem: (key: string) => void;
}

export interface NameBook {
  readonly state: {
    readonly get: () => { readonly book: { readonly names: Readonly<Record<string, string>> } };
  };
  readonly rename: (id: string, name: string | null) => Promise<void>;
}

function readNames(storage: NameStorage | null): Readonly<Record<string, string>> {
  try {
    const raw: unknown = JSON.parse(storage?.getItem(storageKey) ?? "{}");
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
    return Object.fromEntries(
      Object.entries(raw).flatMap(([id, name]) => {
        const clean = typeof name === "string" ? cleanMachineName(name) : null;
        return clean === null ? [] : [[id, clean]];
      }),
    );
  } catch {
    return {};
  }
}

export function machineNames(
  storage: NameStorage | null = globalThis.localStorage ?? null,
): MachineNames {
  const names = new Store(readNames(storage));
  return {
    names,
    set: (id, name) => {
      const clean = name === null ? null : cleanMachineName(name);
      const next: Record<string, string> = { ...names.get() };
      if (clean === null) delete next[id];
      else next[id] = clean;
      names.set(next);
      try {
        storage?.setItem(storageKey, JSON.stringify(next));
      } catch {
        return;
      }
    },
  };
}

export async function carryLocalName(
  book: NameBook,
  storage: CarriedStorage | null = globalThis.localStorage ?? null,
): Promise<void> {
  if (storage === null) return;
  const { [localMachine]: name, ...rest } = readNames(storage);
  if (name === undefined) return;
  try {
    if (book.state.get().book.names[localMachine] === undefined)
      await book.rename(localMachine, name);
    if (Object.keys(rest).length === 0) storage.removeItem(storageKey);
    else storage.setItem(storageKey, JSON.stringify(rest));
  } catch {
    return;
  }
}

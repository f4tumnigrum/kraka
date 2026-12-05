import { expect, test } from "bun:test";
import { carryLocalName, type NameBook } from "../src/platform/machines/machine-names";

function memory(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial));
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => {
      items.set(key, value);
    },
    removeItem: (key: string) => {
      items.delete(key);
    },
  };
}

function book(names: Record<string, string> = {}) {
  let held: Readonly<Record<string, string>> = names;
  const renamed: [string, string | null][] = [];
  const made: NameBook & {
    renamed: typeof renamed;
    names: () => Readonly<Record<string, string>>;
  } = {
    renamed,
    names: () => held,
    state: { get: () => ({ book: { names: held } }) },
    rename: async (id, name) => {
      renamed.push([id, name]);
      const next = { ...held };
      if (name === null) delete next[id];
      else next[id] = name;
      held = next;
    },
  };
  return made;
}

test("the name this computer had in local storage moves into the machine book once", async () => {
  const storage = memory({ "kraka.machines.names": JSON.stringify({ local: "  Studio   desk " }) });
  const names = book();
  await carryLocalName(names, storage);
  expect(names.names()).toEqual({ local: "Studio desk" });
  expect(storage.items.has("kraka.machines.names")).toBe(false);
  await carryLocalName(names, storage);
  expect(names.renamed).toEqual([["local", "Studio desk"]]);
});

test("a name already in the machine book wins, and other entries stay in local storage", async () => {
  const storage = memory({
    "kraka.machines.names": JSON.stringify({ local: "Old", other: "Kept" }),
  });
  const names = book({ local: "Newer" });
  await carryLocalName(names, storage);
  expect(names.renamed).toEqual([]);
  expect(names.names()).toEqual({ local: "Newer" });
  expect(JSON.parse(storage.items.get("kraka.machines.names") ?? "{}")).toEqual({ other: "Kept" });
});

test("a failed save keeps the old name for the next load, and nothing to carry changes nothing", async () => {
  const storage = memory({ "kraka.machines.names": JSON.stringify({ local: "Desk" }) });
  await carryLocalName(
    {
      state: { get: () => ({ book: { names: {} } }) },
      rename: async () => {
        throw Error("IndexedDB is unavailable");
      },
    },
    storage,
  );
  expect(storage.items.get("kraka.machines.names")).toBe(JSON.stringify({ local: "Desk" }));
  const empty = memory();
  const names = book();
  await carryLocalName(names, empty);
  await carryLocalName(names, null);
  expect(names.renamed).toEqual([]);
  expect(empty.items.size).toBe(0);
});

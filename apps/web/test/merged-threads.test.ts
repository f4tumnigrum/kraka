import { expect, test } from "bun:test";
import { type ListThread, localMachine, machineKey } from "@kraka/interface-core";
import { defaultFlags } from "../src/dev/sample-flags";
import { sampleMachines, sampleRemote } from "../src/dev/sample-machines";
import { mergedThreads, unkeyThread } from "../src/features/machines/merged-threads";
import { worldOf } from "../src/features/machines/machine-world";
import { machineNames } from "../src/platform/machines/machine-names";
import { machineClock } from "./machine-clock";

const now = Date.UTC(2026, 10, 20, 12);

function machines() {
  const clock = machineClock();
  return sampleMachines({ language: "en", now, timers: clock.timers, names: machineNames(null) });
}

function onlyOn(machine: string, list: readonly ListThread[]) {
  return list.filter((thread) => thread.threadId.startsWith(`${machine}/`));
}

test("threads with the same id on two machines stay apart", () => {
  const list = machines().list;
  const [local, remote] = list.get();
  if (local === undefined || remote === undefined) throw new Error("two machines expected");
  const localIds = new Set(local.threads.state.get().rows.map((row) => row.summary.threadId));
  const shared = remote.threads.state
    .get()
    .rows.map((row) => row.summary.threadId)
    .filter((id) => localIds.has(id));
  expect(shared.length).toBeGreaterThan(0);
  const merged = mergedThreads(list).state.get();
  const keys = merged.rows.map((row) => row.summary.threadId);
  expect(new Set(keys).size).toBe(keys.length);
  for (const id of shared) {
    expect(keys).toContain(machineKey(localMachine, id));
    expect(keys).toContain(machineKey(sampleRemote, id));
  }
  const rows = merged.rows.map((row) => row.summary);
  expect(onlyOn(localMachine, rows).every((thread) => thread.projectId.startsWith("local/"))).toBe(
    true,
  );
  expect(
    onlyOn(sampleRemote, rows).every((thread) => thread.projectId.startsWith(`${sampleRemote}/`)),
  ).toBe(true);
});

test("a change reaches only the machine that owns the thread", async () => {
  const list = machines().list;
  const [local, remote] = list.get();
  if (local === undefined || remote === undefined) throw new Error("two machines expected");
  const merged = mergedThreads(list);
  const target = merged.state
    .get()
    .rows.find((row) => row.summary.threadId.startsWith(`${sampleRemote}/`))?.summary;
  if (target === undefined) throw new Error("remote thread expected");
  const unkeyed = unkeyThread(target);
  expect(unkeyed?.machine).toBe(sampleRemote);
  const before = local.threads.state
    .get()
    .rows.map((row) => [row.summary.threadId, row.summary.title]);
  await merged.rename(target, "Renamed on studio");
  expect(
    local.threads.state.get().rows.map((row) => [row.summary.threadId, row.summary.title]),
  ).toEqual(before);
  expect(
    remote.threads.state.get().rows.find((row) => row.summary.threadId === unkeyed?.thread.threadId)
      ?.summary.title,
  ).toBe("Renamed on studio");
});

test("a thread whose keys disagree about the machine is refused", async () => {
  const list = machines().list;
  const merged = mergedThreads(list);
  const target = merged.state.get().rows[0]?.summary;
  if (target === undefined) throw new Error("thread expected");
  const forged: ListThread = { ...target, projectId: machineKey(sampleRemote, "prj_x") };
  if (target.threadId.startsWith(`${sampleRemote}/`))
    Object.assign(forged, { projectId: machineKey(localMachine, "prj_x") });
  expect(unkeyThread(forged)).toBeNull();
  await expect(merged.rename(forged, "x")).rejects.toThrow();
  const stranger: ListThread = { ...target, threadId: machineKey("nobody", "cnv_x") };
  await expect(merged.remove(stranger)).rejects.toThrow();
});

test("one machine keeps its own order and its own counts", () => {
  const clock = machineClock();
  const machines = sampleMachines({
    language: "en",
    now,
    timers: clock.timers,
    names: machineNames(null),
    flags: { ...defaultFlags, machines: "one" },
  });
  const { list } = machines;
  const [local] = list.get();
  if (local === undefined) throw new Error("local machine expected");
  const merged = worldOf(machines).threads.state.get();
  const own = local.threads.state.get();
  expect(merged.rows.map((row) => unkeyThread(row.summary)?.thread.threadId)).toEqual(
    own.rows.map((row) => row.summary.threadId),
  );
  expect(merged.counts).toEqual(own.counts);
});

import { expect, test } from "bun:test";
import { localMachine, machineStatus } from "@kraka/interface-core";
import { defaultFlags } from "../src/dev/sample-flags";
import { sampleMachines, samplePage, sampleRemote } from "../src/dev/sample-machines";
import { sampleWork } from "../src/dev/sample-world";
import { machineNames } from "../src/platform/machines/machine-names";
import { singleMachine } from "../src/platform/machines/single-machine";
import { machineClock } from "./machine-clock";

const now = Date.UTC(2026, 10, 20, 12);
const invite = (environmentId: string, inviteId = "inv1") =>
  `https://garden.example-tail.ts.net/pair#environmentId=${environmentId}&inviteId=${inviteId}&publicKey=k&keyVersion=1`;

function memoryStorage() {
  const held = new Map<string, string>();
  return {
    getItem: (key: string) => held.get(key) ?? null,
    setItem: (key: string, value: string) => {
      held.set(key, value);
    },
  };
}

function single() {
  const clock = machineClock();
  const scope = sampleWork({ language: "en", now, timers: clock.timers });
  const names = machineNames(memoryStorage());
  return singleMachine(scope, { kind: "page" }, { kind: "desktop" }, names);
}

test("a live connection is one local machine", () => {
  const machines = single();
  const list = machines.list.get();
  expect(list).toHaveLength(1);
  expect(list[0]?.id).toBe(localMachine);
  expect(list[0]?.local).toBe(true);
  expect(list[0]?.reach).toEqual({ kind: "page" });
  expect(list[0]?.environmentId).toBe(list[0]?.work.connection.get().environmentId ?? null);
});

test("a live connection cannot add or remove machines yet", async () => {
  const machines = single();
  const flow = machines.add();
  flow.submit(invite("env_garden"));
  expect(flow.step.get()).toEqual({ kind: "failed", problem: "unavailable", detail: null });
  await expect(machines.remove(localMachine)).rejects.toThrow();
});

test("the local machine's name is kept on this side only", async () => {
  const storage = memoryStorage();
  const clock = machineClock();
  const scope = sampleWork({ language: "en", now, timers: clock.timers });
  const machines = singleMachine(
    scope,
    { kind: "this" },
    { kind: "desktop" },
    machineNames(storage),
  );
  await machines.rename(localMachine, "  Desk  ");
  expect(machines.list.get()[0]?.label).toBe("Desk");
  const again = singleMachine(scope, { kind: "this" }, { kind: "desktop" }, machineNames(storage));
  expect(again.list.get()[0]?.localName).toBe("Desk");
  await machines.rename(localMachine, null);
  expect(machines.list.get()[0]?.label).toBeNull();
  await expect(machines.rename("someone", "x")).rejects.toThrow();
});

test("the sample has a second machine that can go offline or need an update", () => {
  const clock = machineClock();
  const base = { language: "en", now, timers: clock.timers, names: machineNames(null) } as const;
  const two = sampleMachines(base).list.get();
  expect(two.map((machine) => machine.id)).toEqual([localMachine, sampleRemote]);
  expect(two[0]?.local).toBe(true);
  expect(two[1]?.local).toBe(false);
  const one = sampleMachines({ ...base, flags: { ...defaultFlags, machines: "one" } }).list.get();
  expect(one.map((machine) => machine.id)).toEqual([localMachine]);
  const offline = sampleMachines({ ...base, flags: { ...defaultFlags, remote: "offline" } });
  const remote = offline.list.get()[1];
  expect(remote === undefined ? null : machineStatus(remote.work.connection.get())).toBe("offline");
  expect(remote?.update).toBeNull();
  const outdated = sampleMachines({ ...base, flags: { ...defaultFlags, remote: "outdated" } });
  const old = outdated.list.get()[1];
  expect(old === undefined ? null : machineStatus(old.work.connection.get())).toBe("outdated");
  expect(old?.update).not.toBeNull();
});

test("updating an outdated machine brings it back online", async () => {
  const clock = machineClock();
  const machines = sampleMachines({
    language: "en",
    now,
    timers: clock.timers,
    names: machineNames(null),
    flags: { ...defaultFlags, remote: "outdated" },
  });
  const done = machines.list.get()[1]?.update?.();
  clock.advance(1000);
  await done;
  const remote = machines.list.get()[1];
  expect(remote === undefined ? null : machineStatus(remote.work.connection.get())).toBe("online");
});

test("adding, renaming and removing a sample machine", async () => {
  const clock = machineClock();
  const machines = sampleMachines({
    language: "en",
    now,
    timers: clock.timers,
    names: machineNames(null),
  });
  expect(machines.source).toEqual({ kind: "browser", page: samplePage });
  const flow = machines.add();
  const garden = "a3c9e2d1-55b4-4f0e-8d7a-1b2c3d4e5f60";
  flow.submit(invite(garden));
  expect(flow.step.get()).toEqual({ kind: "connecting" });
  clock.advance(800);
  expect(flow.step.get()).toEqual({ kind: "confirming", code: "482913", label: "garden" });
  clock.advance(3300);
  expect(flow.step.get()).toEqual({ kind: "added", machine: garden, label: "garden" });
  expect(machines.list.get().map((machine) => machine.id)).toEqual([
    localMachine,
    sampleRemote,
    garden,
  ]);
  await machines.rename(garden, "Garden shed");
  expect(machines.list.get()[2]?.label).toBe("Garden shed");
  expect(machines.list.get()[2]?.hostLabel).toBe("garden");
  await machines.remove(garden);
  expect(machines.list.get().map((machine) => machine.id)).toEqual([localMachine, sampleRemote]);
  await expect(machines.remove(localMachine)).rejects.toThrow();
});

test("a cancelled or expired addition adds nothing", () => {
  const clock = machineClock();
  const machines = sampleMachines({
    language: "en",
    now,
    timers: clock.timers,
    names: machineNames(null),
  });
  const flow = machines.add();
  flow.submit(invite("env_late"));
  clock.advance(800);
  flow.cancel();
  clock.advance(5000);
  expect(flow.step.get()).toEqual({ kind: "idle" });
  const expired = machines.add();
  expired.submit(invite("env_old", "expired"));
  clock.advance(800);
  expect(expired.step.get()).toEqual({ kind: "failed", problem: "expired", detail: null });
  expect(machines.list.get()).toHaveLength(2);
});

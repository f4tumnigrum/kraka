import { expect, test } from "bun:test";
import { disconnected } from "../work/work";
import {
  admitMachines,
  cleanMachineName,
  isMachineId,
  keyedBy,
  machineKey,
  machineOfEnvironment,
  machineStatus,
  splitMachineKey,
} from "./machines";

const remote = "6f1d2a40-0b7e-4c3a-9c55-0d5c2b7e9a11";

test("machine ids are route-safe and never a reserved word", () => {
  expect(isMachineId(remote)).toBe(true);
  expect(isMachineId("env_sample")).toBe(true);
  for (const id of ["", "local", "settings", "executors", "a/b", "a b", "../x", "x".repeat(129), 7])
    expect([id, isMachineId(id)]).toEqual([id, false]);
});

test("keys keep a host's ids apart from another machine's", () => {
  const here = machineKey("local", "cnv_1");
  const there = machineKey(remote, "cnv_1");
  expect(here).not.toBe(there);
  expect(splitMachineKey(there)).toEqual({ machine: remote, id: "cnv_1" });
  expect(splitMachineKey(machineKey(remote, "a/b"))).toEqual({ machine: remote, id: "a/b" });
  expect(keyedBy(there, "local")).toBeNull();
  expect(keyedBy(there, remote)).toBe("cnv_1");
  for (const key of ["", "local", "/x", "local/", "bad id/x", "settings/x"])
    expect([key, splitMachineKey(key)]).toEqual([key, null]);
});

test("a host claiming the local id or a taken id is not admitted", () => {
  const local = { id: "local", local: true, environmentId: "env_a" };
  const other = { id: remote, local: false, environmentId: remote };
  const admitted = admitMachines([
    other,
    local,
    { id: "local", local: false, environmentId: "local" },
    { id: remote, local: false, environmentId: remote },
    { id: "bad/id", local: false, environmentId: "bad/id" },
  ]);
  expect(admitted).toEqual([local, other]);
  expect(machineOfEnvironment(admitted, "env_a")).toBe(local);
  expect(machineOfEnvironment(admitted, remote)).toBe(other);
  expect(machineOfEnvironment(admitted, "env_b")).toBeUndefined();
});

test("a machine's state follows its connection", () => {
  expect(machineStatus({ ...disconnected, link: "connected" })).toBe("online");
  expect(machineStatus({ ...disconnected, link: "connecting" })).toBe("connecting");
  expect(machineStatus({ ...disconnected, link: "reconnecting" })).toBe("reconnecting");
  expect(machineStatus(disconnected)).toBe("offline");
  expect(machineStatus({ ...disconnected, problem: "local.client.daemon_too_old" })).toBe(
    "outdated",
  );
  expect(
    machineStatus({ ...disconnected, pairing: { stage: "identify", code: null, permissions: [] } }),
  ).toBe("unpaired");
});

test("a local name is trimmed and an empty one clears it", () => {
  expect(cleanMachineName("  studio   mac ")).toBe("studio mac");
  expect(cleanMachineName("   ")).toBeNull();
  expect(cleanMachineName("x".repeat(80))).toHaveLength(60);
});

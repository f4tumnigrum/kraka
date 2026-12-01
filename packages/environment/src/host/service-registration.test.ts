import { beforeEach, afterEach, test, expect } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Database } from "bun:sqlite";
import * as v from "valibot";
import { EnvironmentIdSchema, HostInstanceIdSchema } from "@kraka/protocol";
import { serviceManager, type ManagerRecord } from "./service-registration";
import { observeWriter } from "../store/migrations";
import { inspectInstancePublication } from "../store/writer";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "kraka-service-"));
});
afterEach(async () => {
  await rm(dir, { force: true, recursive: true });
});
function fixture(initial: ManagerRecord) {
  let record = initial;
  const writes: string[] = [];
  const saved = { kind: "owned", valid: true, process: "installed" } as const;
  const port = serviceManager({
    stateDirectory: dir,
    selected: async () => ({ executable: join(dir, "kraka"), version: "1" }),
    configuration: async () => null,
    manager: {
      inspect: async () => record,
      install: async () => {
        writes.push("install");
        record = saved;
      },
      repair: async () => {
        writes.push("repair");
        record = saved;
      },
      start: async (restart) => {
        writes.push(restart ? "restart" : "start");
      },
    },
  });
  return { port, writes, read: () => record };
}
test("install is idempotent", async () => {
  const f = fixture({ kind: "absent" });
  expect((await f.port.install()).result).toBe("installed");
  expect((await f.port.install()).result).toBe("unchanged");
  expect((await f.port.repair()).result).toBe("unchanged");
  expect(f.read()).toEqual({ kind: "owned", valid: true, process: "installed" });
  expect(f.writes).toEqual(["install"]);
});
test("repair preserves a foreign service", async () => {
  const f = fixture({ kind: "foreign" });
  expect((await f.port.repair()).result).toBe("serviceConflict");
  expect((await f.port.install()).status.state).toBe("broken");
  expect(f.read()).toEqual({ kind: "foreign" });
  expect(f.writes).toEqual([]);
});
test("a stale publication cannot grant the writer lock", async () => {
  const owner = {
    environmentId: v.parse(EnvironmentIdSchema, "local"),
    stateDirectory: dir,
    instanceId: v.parse(HostInstanceIdSchema, "current"),
    version: "1",
  };
  const stale = {
    ...owner,
    instanceId: v.parse(HostInstanceIdSchema, "previous"),
    pid: process.pid,
    endpoint: "ws://127.0.0.1:1/ws",
  };
  await writeFile(
    join(dir, "instance.json"),
    JSON.stringify({ instance: stale, proofKey: "a".repeat(64) }),
  );
  const lock = new Database(join(dir, "writer.lock.sqlite"), { create: true });
  try {
    lock.exec("BEGIN EXCLUSIVE");
    expect(observeWriter(owner, { kind: "held", owner, publication: stale })).toEqual({
      kind: "wait",
    });
    expect(await inspectInstancePublication(dir)).toBe("unconfirmed");
  } finally {
    lock.close(true);
  }
  expect(await inspectInstancePublication(dir)).toBe("stopped");
});
test("a service status reports unknown without process evidence", async () => {
  const f = fixture({ kind: "owned", valid: true, process: process.pid });
  expect(await f.port.inspect()).toMatchObject({
    state: "unknown",
    owner: null,
    routes: [],
    pid: null,
  });
  expect(
    (await f.port.requestStart({ stateDirectory: dir, expectedVersion: "1", restart: true }))
      .result,
  ).toBe("startRequested");
  expect(f.writes).toEqual(["restart"]);
});

import assert from "node:assert/strict";
import { watch } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { dlopen, ptr } from "bun:ffi";
import * as v from "valibot";
import { readInstancePublication } from "@kraka/environment";
import { nativeService } from "@kraka/daemon/testing";
import { manifest, specFor, windowsFixture } from "../../live/dedicated/service-fixture";
import { seed } from "./service-client";
import { within } from "../shared/replay-process";

if (process.platform !== "win32") throw Error("Windows SCM required");
const fixture = await manifest(process.env.CASE_DIR ?? "");
const spec = specFor(fixture.root, 1);
const manager = nativeService(spec, join(fixture.root, "credential.xml"));
const log = join(spec.stateDirectory, "scm-events.jsonl");
const event = v.variant("kind", [
  v.object({ kind: v.literal("control"), code: v.number() }),
  v.object({ kind: v.literal("status"), state: v.number(), error: v.number() }),
  v.object({ kind: v.literal("writerExited"), pid: v.number(), exitCode: v.number() }),
  v.object({ kind: v.literal("dispatcherReturned"), error: v.number() }),
  v.object({ kind: v.picklist(["serviceMain", "dispatchRequested", "failed"]) }),
]);
async function trace() {
  return (await readFile(log, "utf8"))
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => v.parse(event, JSON.parse(line)));
}
const { symbols: scm } = dlopen("advapi32.dll", {
  OpenSCManagerW: { args: ["ptr", "ptr", "u32"], returns: "u64" },
  OpenServiceW: { args: ["u64", "ptr", "u32"], returns: "u64" },
  QueryServiceStatus: { args: ["u64", "ptr"], returns: "i32" },
  ControlService: { args: ["u64", "u32", "ptr"], returns: "i32" },
  CloseServiceHandle: { args: ["u64"], returns: "i32" },
});
const { symbols: kernel } = dlopen("kernel32.dll", {
  GetLastError: { args: [], returns: "u32" },
  OpenProcess: { args: ["u32", "i32", "u32"], returns: "u64" },
  WaitForSingleObject: { args: ["u64", "u32"], returns: "u32" },
  CloseHandle: { args: ["u64"], returns: "i32" },
});
const serviceName = Buffer.from("Kraka\0", "utf16le");
const serviceStatus = new Uint32Array(7);
function state(handle: bigint) {
  assert.ok(scm.QueryServiceStatus(handle, ptr(serviceStatus)));
  return { state: serviceStatus[1], accepted: serviceStatus[2] };
}
function send(handle: bigint, code: number) {
  return scm.ControlService(handle, code, ptr(serviceStatus)) ? 0 : kernel.GetLastError();
}
async function runControls(handle: bigint, control: 1 | 5) {
  await manager.start(false);
  const registered = await manager.inspect();
  const writer = await readInstancePublication(spec.stateDirectory);
  assert.ok(
    writer &&
      registered.kind === "owned" &&
      registered.valid &&
      registered.process === writer.pid &&
      registered.managerPid,
  );
  const processHandle = kernel.OpenProcess(0x100000, 0, registered.managerPid); // SYNCHRONIZE
  assert.ok(processHandle);
  try {
    const running = { state: 4, accepted: 0x01 | 0x04 };
    assert.deepEqual(state(handle), running);
    if (control === 1) {
      const pause = send(handle, 2);
      assert.equal(pause, 1052); // ERROR_INVALID_SERVICE_CONTROL
      assert.deepEqual(state(handle), running);
      const delivered = Promise.withResolvers<void>();
      const watcher = watch(log, () => {
        trace().then((events) => {
          if (events.some((e) => e.kind === "control" && e.code === 128)) delivered.resolve();
        }, delivered.reject);
      });
      try {
        assert.equal(send(handle, 128), 0);
        await within(delivered.promise, 15000, "User control delivery");
      } finally {
        watcher.close();
      }
      assert.deepEqual(state(handle), running);
      assert.deepEqual(await readInstancePublication(spec.stateDirectory), writer);
      const events = await trace();
      assert.ok(!events.some((e) => e.kind === "control" && e.code === 2));
      assert.ok(
        !events.some(
          (e) =>
            e.kind === "writerExited" || (e.kind === "status" && (e.state === 1 || e.state === 3)),
        ),
      );
      console.info(
        JSON.stringify({
          pauseError: pause,
          customControl: 128,
          accepted: running.accepted,
          unchangedWriter: writer.pid,
        }),
      );
      assert.equal(send(handle, 1), 0);
    } else {
      await writeFile(join(spec.stateDirectory, "fixture-deliver-shutdown"), "5", { flag: "wx" });
    }
    assert.equal(kernel.WaitForSingleObject(processHandle, 30000), 0, "SCM process exit");
    const events = await trace();
    const stopped = events.findIndex((e) => e.kind === "control" && e.code === control);
    assert.ok(stopped >= 0);
    const lifecycle = events.slice(stopped + 1).filter((e) => e.kind !== "control");
    assert.deepEqual(lifecycle, [
      { kind: "status", state: 3, error: 0 },
      { kind: "writerExited", pid: writer.pid, exitCode: 0 },
      { kind: "status", state: 1, error: 0 },
      { kind: "dispatcherReturned", error: 0 },
    ]);
    assert.equal(await readInstancePublication(spec.stateDirectory), null);
    assert.deepEqual(state(handle), { state: 1, accepted: 0 });
    console.info(
      JSON.stringify({ control, source: control === 1 ? "SCM" : "fixture shutdown", lifecycle }),
    );
  } finally {
    kernel.CloseHandle(processHandle);
  }
}
assert.equal((await manager.inspect()).kind, "absent");
await writeFile(join(fixture.root, "case"), "1");
await seed(dirname(spec.stateDirectory), fixture.executable);
await writeFile(join(spec.stateDirectory, "fixture-shutdown-enabled"), "1");
windowsFixture("claim", fixture.root, fixture.id);
try {
  await manager.install();
  const registry = scm.OpenSCManagerW(null, null, 1);
  assert.ok(registry);
  try {
    // SERVICE_QUERY_STATUS | SERVICE_STOP | SERVICE_PAUSE_CONTINUE | SERVICE_USER_DEFINED_CONTROL
    const service = scm.OpenServiceW(registry, ptr(serviceName), 0x04 | 0x20 | 0x40 | 0x100);
    assert.ok(service);
    try {
      await runControls(service, 1);
      await writeFile(log, "");
      await runControls(service, 5);
    } finally {
      scm.CloseServiceHandle(service);
    }
  } finally {
    scm.CloseServiceHandle(registry);
  }
} finally {
  await manager.remove();
  await rm(dirname(spec.stateDirectory), { recursive: true, force: true });
}

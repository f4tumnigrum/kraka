import { afterEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_DEVICE_PERMISSIONS, type EnvironmentId } from "@kraka/protocol";
import { verifyP256 } from "@kraka/protocol/web-crypto";
import {
  adoptRenewedKey,
  adoptSharedDevice,
  ensureDeviceKey,
  readDeviceKey,
  saveRegistration,
  successorKey,
  type LocalDeviceKey,
} from "./device-key";

const made: string[] = [];
afterEach(async () => {
  for (const dir of made.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function devices() {
  const dir = await mkdtemp(join(tmpdir(), "kraka-device-key-"));
  await chmod(dir, 0o700);
  made.push(dir);
  return join(dir, "device");
}

function registration(device: LocalDeviceKey, environmentId: string) {
  return {
    kind: "registered",
    identity: { id: environmentId, keyVersion: 1, publicKey: `B${"A".repeat(86)}` },
    deviceId: device.deviceId,
    keyId: device.keyId,
    publicKey: device.publicKey,
    target: { kind: "project", projectId: "project-1" },
    principal: {
      id: `principal-${environmentId}`,
      kind: "device",
      deviceId: device.deviceId,
      ownerId: `principal-${environmentId}`,
    },
    deviceKey: {
      id: device.keyId,
      deviceId: device.deviceId,
      publicKey: device.publicKey,
      state: { kind: "usable", expiresAt: Date.now() + 86_400_000 },
    },
    permissions: [...DEFAULT_DEVICE_PERMISSIONS],
  };
}

test("a renewed key replaces the old one for its environment only, and signs from then on", async () => {
  const dir = await devices();
  const device = await ensureDeviceKey(dir);
  const renewing = "env-renewing" as EnvironmentId;
  const other = "env-other" as EnvironmentId;
  saveRegistration(dir, device, registration(device, renewing));
  saveRegistration(dir, device, registration(device, other));
  const successor = await successorKey(dir, renewing);
  expect((await successorKey(dir, renewing)).keyId).toBe(successor.keyId);
  expect(successor.keyId).not.toBe(device.keyId);
  expect((await readDeviceKey(dir, renewing)).registration.keyId).toBe(device.keyId);
  const renewed = {
    id: successor.keyId,
    deviceId: device.deviceId,
    publicKey: successor.publicKey,
    state: { kind: "usable" as const, expiresAt: Date.now() + 30 * 86_400_000 },
  };
  expect(() =>
    adoptRenewedKey(dir, renewing, { ...renewed, publicKey: device.publicKey as never }),
  ).toThrow();
  adoptRenewedKey(dir, renewing, renewed);
  const now = await readDeviceKey(dir, renewing);
  expect(now.registration.keyId).toBe(successor.keyId);
  expect(now.registration.deviceKey).toEqual(renewed);
  expect(await verifyP256(successor.publicKey, "hello", await now.sign("hello"))).toBe(true);
  expect((await readDeviceKey(dir, other)).registration.keyId).toBe(device.keyId);
  expect(() => adoptRenewedKey(dir, renewing, renewed)).toThrow();
  expect((await successorKey(dir, renewing)).keyId).not.toBe(successor.keyId);
});

test("a desktop-only shared registration is carried into the desktop's own folder and the shared file is left as it was", async () => {
  const shared = await devices();
  const own = await devices();
  const environmentId = "env-shared" as EnvironmentId;
  const device = await ensureDeviceKey(shared);
  saveRegistration(shared, device, registration(device, environmentId));
  const before = await readFile(join(shared, "device.sqlite"));
  expect(await adoptSharedDevice(shared, own, "env-elsewhere" as EnvironmentId)).toBe("absent");
  expect(existsSync(join(own, "device.sqlite"))).toBe(false);
  expect(await adoptSharedDevice(shared, own, environmentId)).toBe("adopted");
  const adopted = await readDeviceKey(own, environmentId);
  expect(adopted.registration.deviceId).toBe(device.deviceId);
  expect(await verifyP256(device.publicKey, "hello", await adopted.sign("hello"))).toBe(true);
  expect(await readFile(join(shared, "device.sqlite"))).toEqual(before);
  expect((await readDeviceKey(shared, environmentId)).registration.deviceId).toBe(device.deviceId);
  expect(await adoptSharedDevice(shared, own, environmentId)).toBe("own");
});

test("a shared registration the command line has used stays the command line's and is not copied", async () => {
  const environmentId = "env-shared" as EnvironmentId;
  for (const evidence of ["routes", "commands"] as const) {
    const shared = await devices();
    const own = await devices();
    const device = await ensureDeviceKey(shared);
    saveRegistration(shared, device, registration(device, environmentId));
    if (evidence === "routes") await writeFile(join(shared, "routes.sqlite"), "");
    else {
      const db = new DatabaseSync(join(shared, "device.sqlite"));
      db.prepare("INSERT INTO commands VALUES(?,?)").run("command-1", "{}");
      db.close();
    }
    expect(await adoptSharedDevice(shared, own, environmentId)).toBe("commandLine");
    expect(existsSync(join(own, "device.sqlite"))).toBe(false);
    expect((await readDeviceKey(shared, environmentId)).registration.deviceId).toBe(
      device.deviceId,
    );
  }
  const missing = await devices();
  expect(await adoptSharedDevice(missing, await devices(), environmentId)).toBe("absent");
  const same = await devices();
  expect(await adoptSharedDevice(same, same, environmentId)).toBe("own");
});

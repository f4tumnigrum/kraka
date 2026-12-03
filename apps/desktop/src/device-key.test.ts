import { afterEach, expect, test } from "bun:test";
import { chmod, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_DEVICE_PERMISSIONS, type EnvironmentId } from "@kraka/protocol";
import { verifyP256 } from "@kraka/protocol/web-crypto";
import {
  adoptRenewedKey,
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

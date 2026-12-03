import { afterEach, expect, test } from "bun:test";
import { chmod, mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonicalJson, DEFAULT_DEVICE_PERMISSIONS } from "@kraka/protocol";
import { verifyP256 } from "@kraka/protocol/web-crypto";
import {
  ensureDeviceKey,
  readDeviceKey,
  registeredEnvironments,
  saveRegistration,
} from "../device-key";
import { bootstrapOwner, ownerSocketPath } from "./owner-bootstrap";

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const run of cleanup.splice(0).reverse()) await run();
});

const identity = {
  id: "env-owner",
  keyVersion: 1,
  publicKey: `B${"A".repeat(86)}`,
};
const challenge = "c".repeat(43);

async function scratch() {
  const dir = await mkdtemp(join(tmpdir(), "kraka-owner-"));
  await chmod(dir, 0o700);
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function fakeOwnerSocket(
  stateDir: string,
  answer: (request: Record<string, unknown>) => Promise<unknown>,
) {
  const path = await ownerSocketPath(stateDir);
  const seen: Record<string, unknown>[] = [];
  const server: Server = createServer((socket: Socket) => {
    socket.write(`${JSON.stringify({ kind: "owner.challenge", identity, challenge })}\n`);
    let text = "";
    socket.setEncoding("utf8");
    socket.on("data", async (chunk: string) => {
      text += chunk;
      if (!text.includes("\n")) return;
      const request = JSON.parse(text.slice(0, text.indexOf("\n"))) as Record<string, unknown>;
      seen.push(request);
      socket.end(`${JSON.stringify(await answer(request))}\n`);
    });
  });
  await new Promise<void>((resolve) => server.listen(path, resolve));
  await chmod(path, 0o600);
  cleanup.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return { path, seen };
}

function registrationFor(request: Record<string, unknown>) {
  return {
    kind: "registered",
    identity,
    deviceId: request["deviceId"],
    keyId: request["keyId"],
    publicKey: request["publicKey"],
    target: { kind: "project", projectId: "project-1" },
    principal: {
      id: "principal-1",
      kind: "device",
      deviceId: request["deviceId"],
      ownerId: "principal-1",
    },
    deviceKey: {
      id: request["keyId"],
      deviceId: request["deviceId"],
      publicKey: request["publicKey"],
      state: { kind: "usable", expiresAt: Date.now() + 86_400_000 },
    },
    permissions: [...DEFAULT_DEVICE_PERMISSIONS],
  };
}

test("a confirmed bootstrap signs the challenge with the local key and stores the registration", async () => {
  const stateDir = await scratch();
  const devices = join(await scratch(), "client");
  const owner = await fakeOwnerSocket(stateDir, async (request) => {
    const { signature, ...fields } = request;
    const valid = await verifyP256(
      String(request["publicKey"]),
      canonicalJson(fields),
      String(signature),
    );
    return valid
      ? { kind: "owner.registered", registration: registrationFor(request) }
      : { kind: "owner.refused", reason: "invalidProof" };
  });
  const asked: string[] = [];
  const outcome = await bootstrapOwner({
    socketPath: owner.path,
    environmentId: identity.id as never,
    device: () => ensureDeviceKey(devices),
    save: (device, registration) => saveRegistration(devices, device, registration),
    confirm: async (shown) => {
      asked.push(shown.id);
      return true;
    },
  });
  expect(outcome).toBe("registered");
  expect(asked).toEqual([identity.id]);
  expect(owner.seen[0]).toMatchObject({
    kind: "owner.bootstrap",
    environmentId: identity.id,
    challenge,
  });
  expect(registeredEnvironments(devices)).toEqual([identity.id as never]);
  const key = await readDeviceKey(devices, identity.id as never);
  expect(key.registration.principal.id).toBe("principal-1" as never);
  expect((await ensureDeviceKey(devices)).deviceId).toBe(key.registration.deviceId);
});

test("a declined confirmation sends nothing and a refusal stores nothing", async () => {
  const stateDir = await scratch();
  const devices = join(await scratch(), "client");
  const owner = await fakeOwnerSocket(stateDir, async () => ({
    kind: "owner.refused",
    reason: "ownerExists",
  }));
  const base = {
    socketPath: owner.path,
    environmentId: identity.id as never,
    device: () => ensureDeviceKey(devices),
    save: (device: Parameters<typeof saveRegistration>[1], registration: unknown) =>
      saveRegistration(devices, device, registration),
  };
  expect(await bootstrapOwner({ ...base, confirm: async () => false })).toBe("declined");
  expect(owner.seen).toEqual([]);
  expect(await bootstrapOwner({ ...base, confirm: async () => true })).toBe("refused");
  expect(registeredEnvironments(devices)).toEqual([]);
});

test("a missing socket, another environment or a mismatched registration is not accepted", async () => {
  const stateDir = await scratch();
  const devices = join(await scratch(), "client");
  const confirm = async () => true;
  expect(
    await bootstrapOwner({
      socketPath: await ownerSocketPath(stateDir),
      environmentId: identity.id as never,
      device: () => ensureDeviceKey(devices),
      save: (device, registration) => saveRegistration(devices, device, registration),
      confirm,
    }),
  ).toBe("unavailable");
  const owner = await fakeOwnerSocket(stateDir, async (request) => ({
    kind: "owner.registered",
    registration: { ...registrationFor(request), keyId: "other-key" },
  }));
  expect(
    await bootstrapOwner({
      socketPath: owner.path,
      environmentId: "env-other" as never,
      device: () => ensureDeviceKey(devices),
      save: (device, registration) => saveRegistration(devices, device, registration),
      confirm,
    }),
  ).toBe("unavailable");
  await expect(
    bootstrapOwner({
      socketPath: owner.path,
      environmentId: identity.id as never,
      device: () => ensureDeviceKey(devices),
      save: (device, registration) => saveRegistration(devices, device, registration),
      confirm,
    }),
  ).rejects.toThrow();
  expect(registeredEnvironments(devices)).toEqual([]);
});

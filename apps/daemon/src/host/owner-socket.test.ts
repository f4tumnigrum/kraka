import { afterAll, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import { bootstrapLocalOwner, openDeviceCredentials } from "@kraka/cli-client";
import { canonicalJson, DeviceIdSchema, ProjectIdSchema } from "@kraka/protocol";
import { openAccessHost } from "../connection/access";
import { listenOwnerSocket, localOwnerRegistrar, OWNER_SOCKET_LIMITS } from "./owner-socket";

const root = realpathSync(mkdtempSync(join(tmpdir(), "kraka-owner-socket-")));
afterAll(() => rmSync(root, { recursive: true, force: true }), 10_000);
const target = { kind: "project", projectId: v.parse(ProjectIdSchema, "project") } as const;

async function fixture(name: string) {
  const directory = join(root, name);
  mkdirSync(directory, { mode: 0o700 });
  const host = await openAccessHost(directory);
  let clock = 0;
  const listening = await listenOwnerSocket({
    directory,
    identity: host.identity,
    register: localOwnerRegistrar(host, () => target),
    now: () => (clock += OWNER_SOCKET_LIMITS.windowMs),
  });
  if ("refused" in listening) throw Error(listening.refused);
  const device = (label: string) => openDeviceCredentials(join(directory, `${label}.sqlite`));
  return {
    directory,
    host,
    device,
    close: async () => {
      await listening.close();
      host.close();
    },
  };
}

function exchange(path: string, answer: (challenge: { challenge: string }) => Promise<unknown>) {
  return new Promise<{ first: unknown; reply: unknown }>((resolve, reject) => {
    const socket = connect(path);
    let buffered = "";
    let first: unknown;
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      buffered += chunk;
      for (let at = buffered.indexOf("\n"); at !== -1; at = buffered.indexOf("\n")) {
        const line = JSON.parse(buffered.slice(0, at));
        buffered = buffered.slice(at + 1);
        if (first === undefined) {
          first = line;
          if (line.kind !== "owner.challenge") {
            resolve({ first, reply: null });
            return;
          }
          void answer(line).then((message) => socket.write(`${JSON.stringify(message)}\n`), reject);
        } else resolve({ first, reply: line });
      }
    });
    socket.on("error", reject);
  });
}

test("a same-user device becomes the owner, and a second one joins the existing owner", async () => {
  const f = await fixture("bootstrap");
  try {
    const first = await f.device("first");
    const registered = await bootstrapLocalOwner({
      stateDirectory: f.directory,
      expected: f.host.identity,
      device: first,
    });
    if (registered.kind !== "registered") throw Error(JSON.stringify(registered));
    expect(registered.registration.target).toEqual(target);
    const owner = f.host.store.registeredOwner(first.deviceId, first.keyId, first.publicKey);
    expect(owner?.principal.id).toBe(registered.registration.principal.id);
    const second = await f.device("second");
    const joined = await bootstrapLocalOwner({ stateDirectory: f.directory, device: second });
    if (joined.kind !== "registered") throw Error(JSON.stringify(joined));
    expect(joined.registration.principal.ownerId).toBe(registered.registration.principal.ownerId);
    expect(
      f.host.store.registeredOwner(second.deviceId, second.keyId, second.publicKey),
    ).not.toBeNull();
    const again = await bootstrapLocalOwner({ stateDirectory: f.directory, device: first });
    expect(again.kind).toBe("registered");
    first.close();
    second.close();
  } finally {
    await f.close();
  }
}, 20_000);

test("a bad signature, a replayed challenge and a wrong environment are refused", async () => {
  const f = await fixture("refusals");
  try {
    const device = await f.device("device");
    const path = join(f.directory, "owner.sock");
    const message = async (
      challenge: string,
      environmentId: string = f.host.identity.id,
      tamper = false,
    ) => {
      const fields = {
        kind: "owner.bootstrap",
        environmentId,
        deviceId: device.deviceId,
        keyId: device.keyId,
        publicKey: device.publicKey,
        challenge,
      };
      const signature = await device.sign(canonicalJson(fields));
      return {
        ...fields,
        ...(tamper ? { deviceId: `${device.deviceId}x` } : {}),
        signature,
      };
    };
    const bad = await exchange(path, ({ challenge }) => message(challenge, undefined, true));
    expect(bad.reply).toEqual({ kind: "owner.refused", reason: "badSignature" });
    let seen = "";
    const wrong = await exchange(path, ({ challenge }) => {
      seen = challenge;
      return message(challenge, "another-environment");
    });
    expect(wrong.reply).toEqual({ kind: "owner.refused", reason: "wrongEnvironment" });
    const replayed = await exchange(path, () => message(seen));
    expect(replayed.reply).toEqual({ kind: "owner.refused", reason: "staleChallenge" });
    let used = "";
    const accepted = await exchange(path, ({ challenge }) => {
      used = challenge;
      return message(challenge);
    });
    expect(accepted.reply).toMatchObject({ kind: "owner.registered" });
    const reused = await exchange(path, () => message(used));
    expect(reused.reply).toEqual({ kind: "owner.refused", reason: "staleChallenge" });
    expect(f.host.store.device(v.parse(DeviceIdSchema, `${device.deviceId}x`))).toBeNull();
    device.close();
  } finally {
    await f.close();
  }
}, 20_000);

test("a state directory or socket readable by others is refused", async () => {
  const wide = join(root, "wide");
  mkdirSync(wide, { mode: 0o700 });
  const host = await openAccessHost(wide);
  chmodSync(wide, 0o755);
  try {
    expect(
      await listenOwnerSocket({
        directory: wide,
        identity: host.identity,
        register: localOwnerRegistrar(host, () => target),
      }),
    ).toEqual({ refused: "stateDirectoryNotPrivate" });
  } finally {
    host.close();
  }
  const f = await fixture("widened");
  try {
    const device = await f.device("device");
    const path = join(f.directory, "owner.sock");
    chmodSync(path, 0o666);
    expect(await bootstrapLocalOwner({ stateDirectory: f.directory, device })).toEqual({
      kind: "unavailable",
    });
    const raw = await exchange(path, async () => ({}));
    expect(raw.first).toEqual({ kind: "owner.refused", reason: "notPrivate" });
    chmodSync(path, 0o600);
    chmodSync(f.directory, 0o750);
    const widenedDirectory = await exchange(path, async () => ({}));
    expect(widenedDirectory.first).toEqual({ kind: "owner.refused", reason: "notPrivate" });
    chmodSync(f.directory, 0o700);
    expect(
      f.host.store.registeredOwner(device.deviceId, device.keyId, device.publicKey),
    ).toBeNull();
    device.close();
  } finally {
    await f.close();
  }
}, 20_000);

test("exchanges are bounded in rate and line size", async () => {
  const directory = join(root, "busy");
  mkdirSync(directory, { mode: 0o700 });
  const host = await openAccessHost(directory);
  const listening = await listenOwnerSocket({
    directory,
    identity: host.identity,
    register: localOwnerRegistrar(host, () => target),
    now: () => 1,
  });
  if ("refused" in listening) throw Error(listening.refused);
  try {
    const path = join(directory, "owner.sock");
    const answers = [];
    for (let n = 0; n < OWNER_SOCKET_LIMITS.burst + 1; n++)
      answers.push(await exchange(path, async () => ({ kind: "owner.bootstrap" })));
    expect(answers.at(-1)?.first).toEqual({ kind: "owner.refused", reason: "busy" });
    expect(answers[0]?.reply).toEqual({ kind: "owner.refused", reason: "malformed" });
  } finally {
    await listening.close();
    host.close();
  }
  const f = await fixture("oversized");
  try {
    const closed = await new Promise<string>((resolve) => {
      const socket = connect(join(f.directory, "owner.sock"));
      socket.on("data", () => socket.write("x".repeat(OWNER_SOCKET_LIMITS.lineBytes + 10)));
      socket.on("close", () => resolve("closed"));
    });
    expect(closed).toBe("closed");
  } finally {
    await f.close();
  }
}, 20_000);

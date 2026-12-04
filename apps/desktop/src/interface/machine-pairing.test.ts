import { expect, test } from "bun:test";
import * as v from "valibot";
import {
  base64url,
  canonicalJson,
  DeviceIdSchema,
  DeviceKeyIdSchema,
  EnvironmentIdSchema,
  PairingInviteIdSchema,
  type EnvironmentIdentity,
  type RegisteredDevice,
} from "@kraka/protocol";
import { signP256 } from "@kraka/protocol/web-crypto";
import type { InviteLink, RouteDial } from "@kraka/client-runtime";
import { desktopDeviceLabel, pairMachine, type PairingEvent } from "./machine-pairing";

type Frame = Record<string, unknown> & { readonly kind: string };

const origin = "http://127.0.0.1:47001";
const code = "482913";

async function keyPair() {
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ]);
  const publicKey = base64url(new Uint8Array(await crypto.subtle.exportKey("raw", keys.publicKey)));
  return { keys, publicKey };
}

async function fakeHost(
  options: {
    readonly identity?: (real: EnvironmentIdentity) => EnvironmentIdentity;
    readonly major?: number;
    readonly onRequest?: "pending" | "expired" | "silent";
  } = {},
) {
  const { keys, publicKey } = await keyPair();
  const identity: EnvironmentIdentity = {
    id: v.parse(EnvironmentIdSchema, "env-b"),
    publicKey,
    keyVersion: 1,
  };
  const shown = options.identity?.(identity) ?? identity;
  const frames: Frame[] = [];
  const closes: (number | undefined)[] = [];
  let reply: ((value: unknown) => void) | null = null;
  let closeSocket: ((code?: number) => void) | null = null;
  let request: Frame | null = null;
  const dial: RouteDial = (url, receive) => {
    const nonce = new URL(url.replace(/^ws/, "http")).searchParams.get("nonce") ?? "";
    reply = (value) => receive({ kind: "frame", value });
    closeSocket = (closing) =>
      receive(closing === undefined ? { kind: "closed" } : { kind: "closed", code: closing });
    void (async () => {
      const fields = {
        kind: "server.hello",
        connectionId: "connection-1",
        challengeId: "challenge-1",
        challenge: "c".repeat(43),
        clientNonce: nonce,
        protocolVersion: { major: options.major ?? 1, minor: 23 },
        features: [],
        identity: shown,
      };
      receive({
        kind: "frame",
        value: { ...fields, identityProof: await signP256(keys.privateKey, canonicalJson(fields)) },
      });
    })();
    return {
      send(frame) {
        const sent = frame as Frame;
        frames.push(sent);
        if (sent.kind === "pairing.request") {
          request = sent;
          if (options.onRequest === "expired")
            reply?.({ kind: "pairing.rejected", requestId: sent["requestId"], reason: "expired" });
          else if (options.onRequest !== "silent")
            reply?.({
              kind: "pairing.pending",
              inviteId: sent["inviteId"],
              environmentId: sent["environmentId"],
              deviceId: sent["deviceId"],
              publicKey: sent["publicKey"],
              target: sent["target"],
              permissions: sent["requestedPermissions"],
              requestId: sent["requestId"],
              confirmationCode: code,
            });
        }
        if (sent.kind === "pairing.exchange")
          reply?.({
            kind: "pairing.completed",
            requestId: sent["requestId"],
            principal: {
              kind: "device",
              id: "principal-1",
              deviceId: sent["deviceId"],
              ownerId: "owner-1",
            },
            deviceKey: {
              id: sent["deviceKeyId"],
              deviceId: sent["deviceId"],
              publicKey: sent["publicKey"],
              state: { kind: "usable", expiresAt: Date.now() + 86_400_000 },
            },
            permissions: request?.["requestedPermissions"],
          });
      },
      close(closing) {
        closes.push(closing);
      },
    };
  };
  return {
    identity,
    dial,
    frames,
    closes,
    approve: () =>
      reply?.({
        kind: "pairing.challenge",
        requestId: request?.["requestId"],
        claimId: "claim-1",
        challengeId: "challenge-2",
        challenge: "d".repeat(43),
      }),
    decline: () => {
      reply?.({ kind: "pairing.rejected", requestId: request?.["requestId"], reason: "cancelled" });
      closeSocket?.(4001);
    },
    drop: () => closeSocket?.(1006),
  };
}

async function device() {
  const { publicKey } = await keyPair();
  return {
    deviceId: v.parse(DeviceIdSchema, "desktop-device"),
    keyId: v.parse(DeviceKeyIdSchema, "desktop-key"),
    publicKey,
    sign: async () => "s".repeat(86),
  };
}

function inviteOf(identity: EnvironmentIdentity, at = origin): InviteLink {
  return {
    origin: at,
    identity,
    projectId: null,
    inviteId: v.parse(PairingInviteIdSchema, "4c1f0a7e-9d3b-4f6a-8e2d-5b7c9a1d3e4f"),
  };
}

function run(
  host: Awaited<ReturnType<typeof fakeHost>>,
  invite: InviteLink,
  waitMs?: number,
  label?: string,
) {
  const events: PairingEvent[] = [];
  const saved: RegisteredDevice[] = [];
  const cancel = pairMachine({
    invite,
    dial: host.dial,
    device: {
      device,
      save: (_device, registration) => {
        saved.push(registration);
        return registration;
      },
    },
    report: (event) => {
      events.push(event);
    },
    ...(waitMs === undefined ? {} : { waitMs }),
    ...(label === undefined ? {} : { label }),
  });
  return { events, saved, cancel };
}

async function until(done: () => boolean, ms = 2_000) {
  const end = Date.now() + ms;
  while (!done()) {
    if (Date.now() > end) throw Error("Timed out");
    await Bun.sleep(5);
  }
}

test("an invite link pairs through a verified hello, shows the code, and stores the registration once approved", async () => {
  const host = await fakeHost();
  const flow = run(host, inviteOf(host.identity), undefined, "Kraka desktop on Studio");
  await until(() => flow.events.length > 0);
  const request = host.frames.find((frame) => frame.kind === "pairing.request");
  expect(flow.events).toEqual([
    { kind: "confirming", code, requestId: String(request?.["requestId"]) },
  ]);
  expect(request).toMatchObject({
    environmentId: "env-b",
    target: { kind: "environment", environmentId: "env-b" },
    label: "Kraka desktop on Studio",
  });
  host.approve();
  await until(() => flow.events.length > 1);
  expect(flow.events[1]).toEqual({ kind: "added", identity: host.identity, origin });
  expect(flow.saved).toHaveLength(1);
  expect(flow.saved[0]).toMatchObject({
    kind: "registered",
    identity: host.identity,
    principal: { id: "principal-1" },
  });
  expect(host.frames.map((frame) => frame.kind)).toEqual(["pairing.request", "pairing.exchange"]);
}, 10_000);

test("a host whose key or environment differs from the invite is refused before anything is sent", async () => {
  for (const identity of [
    (real: EnvironmentIdentity) => ({ ...real, keyVersion: 2 }),
    (real: EnvironmentIdentity) => ({ ...real, id: v.parse(EnvironmentIdSchema, "env-other") }),
  ]) {
    const host = await fakeHost({ identity });
    const flow = run(host, inviteOf(host.identity));
    await until(() => flow.events.length > 0);
    expect(flow.events).toEqual([{ kind: "failed", problem: "mismatch", detail: null }]);
    expect(host.frames).toHaveLength(0);
  }
  const host = await fakeHost();
  const { publicKey } = await keyPair();
  const forged = run(host, inviteOf({ ...host.identity, publicKey }));
  await until(() => forged.events.length > 0);
  expect(forged.events).toEqual([{ kind: "failed", problem: "mismatch", detail: null }]);
}, 10_000);

test("an unreachable host, an old protocol, an expired invite and a decline each say what happened", async () => {
  const silent: RouteDial = (_url, receive) => {
    queueMicrotask(() => receive({ kind: "closed", evidence: "connectionRefused" }));
    return { send: () => undefined, close: () => undefined };
  };
  const unreachable: PairingEvent[] = [];
  pairMachine({
    invite: inviteOf((await fakeHost()).identity),
    dial: silent,
    device: { device, save: (_device, registration) => registration },
    report: (event) => {
      unreachable.push(event);
    },
  });
  await until(() => unreachable.length > 0);
  expect(unreachable).toEqual([{ kind: "failed", problem: "unreachable", detail: null }]);

  const old = await fakeHost({ major: 2 });
  const outdated = run(old, inviteOf(old.identity));
  await until(() => outdated.events.length > 0);
  expect(outdated.events).toEqual([{ kind: "failed", problem: "outdated", detail: null }]);

  const spent = await fakeHost({ onRequest: "expired" });
  const expired = run(spent, inviteOf(spent.identity));
  await until(() => expired.events.length > 0);
  expect(expired.events).toEqual([{ kind: "failed", problem: "expired", detail: null }]);

  const refusing = await fakeHost();
  const declined = run(refusing, inviteOf(refusing.identity));
  await until(() => declined.events.length > 0);
  refusing.decline();
  await until(() => declined.events.length > 1);
  expect(declined.events[1]).toEqual({ kind: "failed", problem: "declined", detail: null });
  expect(declined.saved).toHaveLength(0);

  const dropping = await fakeHost();
  const dropped = run(dropping, inviteOf(dropping.identity));
  await until(() => dropped.events.length > 0);
  dropping.drop();
  await until(() => dropped.events.length > 1);
  expect(dropped.events[1]).toEqual({ kind: "failed", problem: "unreachable", detail: null });
}, 10_000);

test("an approval that never comes ends as expired, and a cancel closes the attempt quietly", async () => {
  const slow = await fakeHost();
  const waiting = run(slow, inviteOf(slow.identity), 30);
  await until(() => waiting.events.length > 1);
  expect(waiting.events).toEqual([
    { kind: "confirming", code, requestId: expect.any(String) },
    { kind: "failed", problem: "expired", detail: null },
  ]);

  const host = await fakeHost();
  const flow = run(host, inviteOf(host.identity));
  await until(() => flow.events.length > 0);
  flow.cancel();
  expect(host.closes.length).toBeGreaterThan(0);
  host.approve();
  await Bun.sleep(30);
  expect(flow.events).toEqual([{ kind: "confirming", code, requestId: expect.any(String) }]);
  expect(flow.saved).toHaveLength(0);
  expect(host.frames.map((frame) => frame.kind)).toEqual(["pairing.request"]);
}, 10_000);

test("the desktop names itself after this computer without paths or control characters", () => {
  expect(desktopDeviceLabel("Studio")).toBe("Kraka desktop on Studio");
  expect(desktopDeviceLabel(null)).toBe("Kraka desktop");
  expect(desktopDeviceLabel("Ro\u0000nin's Mac")).toBe("Kraka desktop on Ro nin's Mac");
  expect(Array.from(desktopDeviceLabel("x".repeat(200))).length).toBeLessThanOrEqual(64);
});

test("without a label the request carries none", async () => {
  const host = await fakeHost();
  const flow = run(host, inviteOf(host.identity));
  await until(() => flow.events.length > 0);
  const request = host.frames.find((frame) => frame.kind === "pairing.request");
  expect(request && "label" in request).toBe(false);
  flow.cancel();
});

import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import {
  CommandIdSchema,
  DeviceIdSchema,
  DeviceKeyIdSchema,
  LINKED_ORIGINS_MINOR,
  MACHINE_LABEL_MINOR,
  P256PublicKeySchema,
  PairingInviteIdSchema,
  type CommandReceipt,
  type SignedRequest,
} from "@kraka/protocol";
import {
  openPageSocket,
  pageDevice,
  UpgradeRefused,
  type PageDevice,
  type PageSocket,
} from "../../testing/linked-page";
import { advertisedMinor } from "../signed-requests/registry";
import { machineLabel } from "@kraka/client-runtime/machine-label";
import { openAccessHost } from "./access";
import { forProtocolMinor } from "./device-admin";
import { listenIdentity } from "./identity";

const pageA = "https://a.example-tailnet.ts.net";
const pageB = "https://b.example-tailnet.ts.net";
const website = "https://news.example";
const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const step of cleanup.splice(0).reverse()) await step();
});

async function linkedHost() {
  const directory = realpathSync.native(mkdtempSync(join(tmpdir(), "kraka-linked-")));
  let instant = Date.now();
  const host = await openAccessHost(
    directory,
    { present: async () => true, approve: async () => true },
    () => instant,
  );
  host.port.protocolMinor = advertisedMinor;
  const owner = pageDevice();
  await host.trusted.confirm({
    kind: "bootstrap",
    environment: host.identity,
    deviceId: v.parse(DeviceIdSchema, owner.deviceId),
    keyId: v.parse(DeviceKeyIdSchema, owner.keyId),
    publicKey: v.parse(P256PublicKeySchema, owner.publicKey),
  });
  const actor = host.store.device(v.parse(DeviceIdSchema, owner.deviceId));
  if (!actor) throw Error("Expected the owner device");
  const listener = listenIdentity(host.port, 0);
  cleanup.push(
    () => rmSync(directory, { recursive: true, force: true }),
    () => host.close(),
    () => listener.close(),
  );
  const command = (request: Pick<SignedRequest, "method" | "payload">): CommandReceipt =>
    host.store.command(actor, {
      ...request,
      commandId: v.parse(CommandIdSchema, crypto.randomUUID()),
    } as Parameters<typeof host.store.command>[1]);
  function invite() {
    const receipt = command({ method: "device.invite", payload: {} });
    if (receipt.kind !== "accepted" || receipt.result.kind !== "deviceInvited")
      throw Error("Expected an invite");
    return receipt.result.invitation.inviteId;
  }
  function pending() {
    const receipt = command({ method: "device.pairing.listPending", payload: {} });
    if (receipt.kind !== "accepted" || receipt.result.kind !== "pendingListed")
      throw Error("Expected the pending list");
    return receipt.result.applications;
  }
  function devices() {
    const receipt = command({ method: "device.list", payload: {} });
    if (receipt.kind !== "accepted" || receipt.result.kind !== "devicesListed")
      throw Error("Expected the device list");
    return receipt;
  }
  function approve(requestId: string) {
    const application = pending().find((a) => a.requestId === requestId);
    if (!application) throw Error("Expected the application");
    const receipt = command({
      method: "device.pairing.approve",
      payload: {
        requestId: application.requestId,
        confirmationCode: application.confirmationCode,
        permissions: application.permissions,
      },
    });
    expect(receipt.kind).toBe("accepted");
  }
  async function pair(origin: string, inviteId = invite()) {
    const device = pageDevice();
    const socket = await openPageSocket(listener.origin, { origin, invite: inviteId });
    const requestId = socket.applyForPairing(device, inviteId);
    expect(await socket.next()).toMatchObject({ kind: "pairing.pending", requestId });
    approve(requestId);
    const challenge = await socket.next();
    if (challenge?.kind !== "pairing.challenge") throw Error("Expected a challenge");
    socket.sendExchange(device, challenge, inviteId);
    expect(await socket.next()).toMatchObject({ kind: "pairing.completed", requestId });
    socket.close();
    return device;
  }
  return {
    host,
    owner,
    listener,
    invite,
    pending,
    devices,
    approve,
    pair,
    command,
    advance(ms: number) {
      instant += ms;
    },
  };
}

async function refusal(promise: Promise<unknown>) {
  return promise.then(
    () => null,
    (error: unknown) => (error instanceof UpgradeRefused ? error.status : error),
  );
}

async function session(
  socket: PageSocket,
  device: Pick<PageDevice, "deviceId" | "keyId" | "privateKey">,
  minor = advertisedMinor,
) {
  socket.authenticate(device, minor);
  const first = await socket.next();
  return first?.kind === "session.authorized" ? [first, await socket.next()] : [first];
}

test("a foreign page reaches the host only with a live invite of the host, and only to pair", async () => {
  const h = await linkedHost();
  const origin = h.listener.origin;
  expect(await refusal(openPageSocket(origin, { origin: website }))).toBe(403);
  const unknown = v.parse(PairingInviteIdSchema, crypto.randomUUID());
  expect(await refusal(openPageSocket(origin, { origin: website, invite: unknown }))).toBe(403);
  const live = h.invite();
  expect(await refusal(openPageSocket(origin, { origin: "http://a.example", invite: live }))).toBe(
    403,
  );
  for (const loopback of ["https://localhost:8443", "https://127.0.0.1:8443"])
    expect(await refusal(openPageSocket(origin, { origin: loopback, invite: live }))).toBe(403);
  for (const crooked of [`${pageA}/`, "https://A.example-tailnet.ts.net", `${pageA}:443`])
    expect(await refusal(openPageSocket(origin, { origin: crooked, invite: live }))).toBe(403);
  expect(await refusal(openPageSocket(origin, { invite: live }))).toBe(400);
  expect(await refusal(openPageSocket(origin, { origin, invite: live }))).toBe(400);

  const owner = h.owner;
  const attempts: ((socket: PageSocket) => void)[] = [
    (socket) => socket.authenticate(owner, advertisedMinor),
    (socket) => socket.request(owner, advertisedMinor, "device.list", {}),
    (socket) => socket.send({ kind: "transport.probe", serial: 1 }),
    (socket) => socket.applyForPairing(pageDevice(), h.invite()),
  ];
  for (const attempt of attempts) {
    const socket = await openPageSocket(origin, { origin: pageA, invite: live });
    attempt(socket);
    expect(await socket.closed).toBe(1008);
  }

  const cancelled = h.invite();
  const waiting = await openPageSocket(origin, { origin: pageA, invite: cancelled });
  h.command({ method: "device.pairing.cancel", payload: { inviteId: cancelled } });
  expect(await waiting.closed).toBe(4001);
  expect(await refusal(openPageSocket(origin, { origin: pageA, invite: cancelled }))).toBe(403);

  const consumed = h.invite();
  await h.pair(pageA, consumed);
  expect(await refusal(openPageSocket(origin, { origin: pageB, invite: consumed }))).toBe(403);

  const expiring = h.invite();
  h.advance(10 * 60_000);
  expect(await refusal(openPageSocket(origin, { origin: pageA, invite: expiring }))).toBe(403);
}, 30_000);

test("an approved foreign page is bound to its origin, shown to the owner, and only that page's devices may use it", async () => {
  const h = await linkedHost();
  const origin = h.listener.origin;
  const inviteId = h.invite();
  const device = pageDevice();
  const socket = await openPageSocket(origin, { origin: pageA, invite: inviteId });
  const requestId = socket.applyForPairing(device, inviteId);
  await socket.next();
  expect(h.pending()).toEqual([
    expect.objectContaining({ requestId, pageOrigin: pageA, state: "waiting" }),
  ]);
  h.approve(requestId);
  const challenge = await socket.next();
  if (challenge?.kind !== "pairing.challenge") throw Error("Expected a challenge");
  socket.sendExchange(device, challenge, inviteId);
  expect(await socket.next()).toMatchObject({ kind: "pairing.completed" });
  socket.close();
  const d1 = device;
  const listed = h.devices();
  if (listed.kind !== "accepted" || listed.result.kind !== "devicesListed") throw Error();
  expect(listed.result.devices.find((d) => d.deviceId === d1.deviceId)).toMatchObject({
    pageOrigin: pageA,
    pairedThrough: null,
  });
  expect(listed.result.devices.find((d) => d.deviceId === h.owner.deviceId)).not.toHaveProperty(
    "pageOrigin",
  );
  const older = forProtocolMinor(listed, LINKED_ORIGINS_MINOR - 1);
  if (older.kind !== "accepted" || older.result.kind !== "devicesListed") throw Error();
  expect(older.result.devices.some((d) => "pageOrigin" in d)).toBe(false);

  const [authorized, configuration] = await session(
    await openPageSocket(origin, { origin: pageA }),
    d1,
  );
  expect(authorized).toMatchObject({ kind: "session.authorized" });
  expect(configuration).toMatchObject({ kind: "session.configuration" });
  const label = machineLabel();
  if (label) expect(configuration).toMatchObject({ machineLabel: label });
  const [, older21] = await session(
    await openPageSocket(origin, { origin: pageA }),
    d1,
    MACHINE_LABEL_MINOR - 1,
  );
  expect(older21).not.toHaveProperty("machineLabel");

  const asOwner = await openPageSocket(origin, { origin: pageA });
  expect(await session(asOwner, h.owner)).toEqual([
    { kind: "session.rejected", reason: "unknownKey" },
  ]);
  expect(await asOwner.closed).toBe(4001);

  const pairingFrame = await openPageSocket(origin, { origin: pageA });
  pairingFrame.applyForPairing(pageDevice(), h.invite());
  expect(await pairingFrame.closed).toBe(1008);

  expect(await refusal(openPageSocket(origin, { origin: pageB }))).toBe(403);
  const d2 = await h.pair(pageB);
  expect(h.host.store.pageOrigin(v.parse(DeviceIdSchema, d2.deviceId))).toBe(pageB);
  for (const [from, as] of [
    [pageA, d2],
    [pageB, d1],
  ] as const) {
    const crossing = await openPageSocket(origin, { origin: from });
    expect(await session(crossing, as)).toEqual([
      { kind: "session.rejected", reason: "unknownKey" },
    ]);
    expect(await crossing.closed).toBe(4001);
  }

  const [plain] = await session(await openPageSocket(origin), d1);
  expect(plain).toMatchObject({ kind: "session.authorized" });
  const [own] = await session(await openPageSocket(origin, { origin }), h.owner);
  expect(own).toMatchObject({ kind: "session.authorized" });

  const held = await openPageSocket(origin, { origin: pageA });
  await session(held, d1);
  const revoked = h.command({ method: "device.revoke", payload: { deviceId: d1.deviceId } });
  expect(revoked.kind).toBe("accepted");
  expect(await held.closed).toBe(4001);
  expect(h.host.store.pageOrigin(v.parse(DeviceIdSchema, d1.deviceId))).toBeNull();
  expect(await refusal(openPageSocket(origin, { origin: pageA }))).toBe(403);
  const stillB = await openPageSocket(origin, { origin: pageB });
  const [again] = await session(stillB, d2);
  expect(again).toMatchObject({ kind: "session.authorized" });
}, 30_000);

test("an application keeps the page origin it was made from", async () => {
  const h = await linkedHost();
  const inviteId = h.invite();
  const device = pageDevice();
  const request = {
    kind: "pairing.request" as const,
    environmentId: h.host.identity.id,
    inviteId: v.parse(PairingInviteIdSchema, inviteId),
    requestId: crypto.randomUUID() as never,
    deviceId: v.parse(DeviceIdSchema, device.deviceId),
    publicKey: v.parse(P256PublicKeySchema, device.publicKey),
    target: { kind: "environment" as const, environmentId: h.host.identity.id },
    requestedPermissions: ["thread.view" as const],
  };
  expect(h.host.store.application(request, { origin: null, pageOrigin: pageA })).toMatchObject({
    kind: "pairing.pending",
  });
  expect(h.host.store.application(request, { origin: null, pageOrigin: pageA })).toMatchObject({
    kind: "pairing.pending",
  });
  expect(h.host.store.application(request, { origin: null, pageOrigin: pageB })).toBe(
    "invalidProof",
  );
  expect(h.host.store.application(request, { origin: h.listener.origin })).toBe("invalidProof");
}, 30_000);

test("an invite probe answers a linked page whether its invite is live, and nobody else", async () => {
  const h = await linkedHost();
  const origin = h.listener.origin;
  const nonce = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  const probe = async (
    target: string,
    headers: readonly (readonly [string, string])[],
    method = "GET",
  ) => {
    const reply = await fetch(`${origin}${target}`, {
      method,
      headers: headers.map(([name, value]) => [name, value]),
    });
    const body = await reply.text();
    return {
      status: reply.status,
      allow: reply.headers.get("access-control-allow-origin"),
      credentials: reply.headers.get("access-control-allow-credentials"),
      methods: reply.headers.get("access-control-allow-methods"),
      vary: reply.headers.get("vary"),
      store: reply.headers.get("cache-control"),
      body,
    };
  };
  const live = h.invite();
  const target = (invite: string, at = nonce()) => `/ws?nonce=${at}&invite=${invite}`;

  expect(await probe(target(live), [["Origin", pageA]])).toEqual({
    status: 204,
    allow: pageA,
    credentials: null,
    methods: null,
    vary: "Origin",
    store: "no-store",
    body: "",
  });
  const unknown = crypto.randomUUID();
  expect(await probe(target(unknown), [["Origin", pageA]])).toMatchObject({
    status: 410,
    allow: pageA,
    credentials: null,
  });

  const refused = [
    [target(live), []],
    [target(live), [["Origin", origin]]],
    [target(live), [["Origin", "null"]]],
    [target(live), [["Origin", "http://a.example-tailnet.ts.net"]]],
    [target(live), [["Origin", "https://localhost:8443"]]],
    [target(live), [["Origin", "https://127.0.0.1:8443"]]],
    [target(live), [["Origin", `${pageA}/`]]],
    [target(live), [["Origin", "https://A.example-tailnet.ts.net"]]],
    [target(live), [["Origin", `${pageA}:443`]]],
    [target(live), [["Origin", "*"]]],
    [
      target(live),
      [
        ["Origin", pageA],
        ["Origin", pageB],
      ],
    ],
    [target(live, "short"), [["Origin", pageA]]],
    [target(live.toUpperCase()), [["Origin", pageA]]],
    [`${target(live)}&x=1`, [["Origin", pageA]]],
    [`/ws?invite=${live}&nonce=${nonce()}`, [["Origin", pageA]]],
    [`/ws?nonce=${nonce()}`, [["Origin", pageA]]],
    [`/ws/?nonce=${nonce()}&invite=${live}`, [["Origin", pageA]]],
  ] as const;
  for (const [path, headers] of refused) {
    const answer = await probe(path, headers);
    expect([path, headers, answer.allow, answer.credentials]).toEqual([path, headers, null, null]);
    expect([path, headers, answer.status]).not.toEqual([path, headers, 204]);
  }
  for (const method of ["POST", "PUT", "DELETE", "OPTIONS"]) {
    const answer = await probe(
      target(live),
      [
        ["Origin", pageA],
        ["Access-Control-Request-Method", "GET"],
      ],
      method,
    );
    expect([method, answer.allow, answer.methods]).toEqual([method, null, null]);
  }

  await h.pair(pageA, live);
  expect(await probe(target(live), [["Origin", pageA]])).toMatchObject({ status: 410 });
  const expiring = h.invite();
  h.advance(10 * 60_000);
  expect(await probe(target(expiring), [["Origin", pageA]])).toMatchObject({ status: 410 });
  expect(await probe("/ws", [["Origin", pageA]])).toMatchObject({ allow: null });
  expect(await refusal(openPageSocket(origin, { origin: pageA, invite: live }))).toBe(403);
}, 30_000);

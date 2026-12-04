import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import WebSocket from "ws";
import {
  canonicalJson,
  CommandIdSchema,
  DEFAULT_DEVICE_PERMISSIONS,
  DeviceIdSchema,
  DeviceKeyIdSchema,
  P256PublicKeySchema,
  PairingRequestIdSchema,
  pairingLink,
  RouteIdSchema,
  type CommandReceipt,
  type PrincipalId,
  type RouteCatalog,
  type ServerHello,
  type SessionConfiguration,
  type SignedRequest,
} from "@kraka/protocol";
import { verifyP256 } from "@kraka/protocol/web-crypto";
import {
  businessSocketUrl,
  isLinkedInvite,
  machineLabelOf,
  planLinkedPin,
  readInviteLink,
  RouteAttempt,
  selectLinkedRoute,
  type InviteLink,
} from "@kraka/client-runtime";
import {
  listenBrowserDaemon,
  openAccessHost,
  openPageSocket,
  pageDevice,
  replayScriptExecutor,
  UpgradeRefused,
  type PageDevice,
} from "@kraka/daemon/testing";
import { sign } from "node:crypto";
import { certificate } from "../fixtures/shared/browser-cert";
import { configureLocalOwner } from "../fixtures/common/local-owner";

type Daemon = Awaited<ReturnType<typeof listenBrowserDaemon>>;
type Access = Awaited<ReturnType<typeof openAccessHost>>;
let scratch = "";
let machineA: Daemon | undefined;
let machineB: Daemon | undefined;
let accessB: Access | undefined;
let caB = "";
let caA = "";
const owner = pageDevice();

beforeAll(async () => {
  scratch = await realpath(await mkdtemp(join(tmpdir(), "kraka-linked-pages-")));
  const a = await certificate(scratch, "a", "DNS:a.kraka.test,IP:127.0.0.1");
  const b = await certificate(scratch, "b", "DNS:b.kraka.test,IP:127.0.0.1");
  caA = a.ca;
  caB = b.ca;
  const stateB = join(scratch, "machine-b");
  await configureLocalOwner(stateB);
  accessB = await openAccessHost(stateB, { present: async () => true, approve: async () => true });
  await accessB.trusted.confirm({
    kind: "bootstrap",
    environment: accessB.identity,
    deviceId: v.parse(DeviceIdSchema, owner.deviceId),
    keyId: v.parse(DeviceKeyIdSchema, owner.keyId),
    publicKey: v.parse(P256PublicKeySchema, owner.publicKey),
  });
  machineB = await listenBrowserDaemon(
    stateB,
    {
      host: "127.0.0.1",
      port: 0,
      certificate: b.cert,
      privateKey: b.key,
      publicOrigin: "https://b.kraka.test",
    },
    { access: accessB, families: [replayScriptExecutor({ paceMs: 0 }).family] },
  );
  const site = join(scratch, "site");
  await mkdir(site);
  await writeFile(join(site, "index.html"), "<!doctype html><title>Kraka</title>");
  machineA = await listenBrowserDaemon(join(scratch, "machine-a"), {
    host: "127.0.0.1",
    port: 0,
    certificate: a.cert,
    privateKey: a.key,
    publicOrigin: "https://a.kraka.test",
    interfaceDirectory: site,
    linkedOrigins: [machineB.ready.origin],
  });
}, 60_000);

afterAll(async () => {
  await machineA?.shutdown();
  await machineB?.shutdown();
  accessB?.close();
  if (scratch) await rm(scratch, { recursive: true, force: true });
}, 60_000);

function loopback(url: string) {
  const parsed = new URL(url);
  parsed.hostname = "127.0.0.1";
  return parsed.href;
}

function ownerCommand(request: Pick<SignedRequest, "method" | "payload">): CommandReceipt {
  const actor = accessB?.store.device(v.parse(DeviceIdSchema, owner.deviceId));
  if (!accessB || !actor) throw Error("Machine B is not running");
  return accessB.store.command(actor, {
    ...request,
    commandId: v.parse(CommandIdSchema, crypto.randomUUID()),
  } as Parameters<Access["store"]["command"]>[1]);
}

function pageAttempt(
  pageOrigin: string,
  invite: InviteLink,
  device: PageDevice | null,
  registered: { principal: PrincipalId; ownerId: PrincipalId } | null,
  listen: {
    verified(hello: ServerHello): void;
    frame(value: unknown): void;
    configured?(configuration: SessionConfiguration): void;
    failed(reason: unknown): void;
  },
) {
  const credentials =
    device && registered
      ? {
          identity: invite.identity,
          principal: {
            kind: "device" as const,
            id: registered.principal,
            ownerId: registered.ownerId,
            deviceId: v.parse(DeviceIdSchema, device.deviceId),
          },
          signer: {
            kind: "device" as const,
            deviceId: v.parse(DeviceIdSchema, device.deviceId),
            keyId: v.parse(DeviceKeyIdSchema, device.keyId),
          },
          sign: async (canonical: string) =>
            sign("sha256", Buffer.from(canonical), {
              key: device.privateKey,
              dsaEncoding: "ieee-p1363",
            }).toString("base64url"),
        }
      : null;
  const attempt: RouteAttempt = new RouteAttempt(
    {
      id: v.parse(RouteIdSchema, "machine-b-linked"),
      environmentId: invite.identity.id,
      kind: "lan",
      endpoint: invite.origin,
      status: { kind: "untested" },
    },
    invite.identity,
    {
      clock: {
        nowMilliseconds: () => performance.now(),
        utcMilliseconds: () => Date.now(),
        after(ms, run) {
          const timer = setTimeout(run, ms);
          return () => clearTimeout(timer);
        },
      },
      random: { bytes: (length) => crypto.getRandomValues(new Uint8Array(length)) },
      verify: verifyP256,
      credentials,
      dial(url, receive) {
        const socket = new WebSocket(loopback(url), [], { origin: pageOrigin, ca: caB });
        socket.on("message", (data) => receive({ kind: "frame", value: JSON.parse(String(data)) }));
        socket.on("close", (code) => receive({ kind: "closed", code }));
        socket.on("error", () => receive({ kind: "closed" }));
        return {
          send: (frame) => socket.send(JSON.stringify(frame)),
          close: (code) => socket.close(code),
        };
      },
    },
    {
      verified: listen.verified,
      authorized() {},
      configured: (_hello, configuration) => listen.configured?.(configuration),
      frame: listen.frame,
      failed: listen.failed,
    },
    registered ? undefined : invite.inviteId,
  );
  attempt.open();
  return attempt;
}

test("a page served by machine A pairs with machine B through an invite, then reaches B only as the device bound to A", async () => {
  if (!machineA || !machineB || !accessB) throw Error("Machines are not running");
  const pageA = machineA.ready.origin;
  const originB = machineB.ready.origin;
  expect(pageA).toMatch(/^https:\/\/a\.kraka\.test:\d+$/);
  expect(originB).toMatch(/^https:\/\/b\.kraka\.test:\d+$/);

  const served = await fetch(loopback(`${pageA}/`), { tls: { ca: caA } });
  const policy = served.headers.get("content-security-policy") ?? "";
  expect(policy).toContain(
    `connect-src 'self' ${pageA.replace("https", "wss")} ${originB} ${originB.replace("https", "wss")};`,
  );
  expect(policy).not.toContain("*");

  const invited = ownerCommand({ method: "device.invite", payload: {} });
  if (invited.kind !== "accepted" || invited.result.kind !== "deviceInvited") throw Error();
  const invite = readInviteLink(pairingLink(originB, invited.result.invitation), URL);
  if (!invite) throw Error("Expected a readable invite link");
  expect(isLinkedInvite(pageA, invite, URL)).toBe(true);

  const website = "https://news.example";
  for (const [origin, inviteId] of [
    [website, undefined],
    [pageA, undefined],
    [`http://a.kraka.test:${new URL(pageA).port}`, invite.inviteId],
  ] as const) {
    const refused = await openPageSocket(loopback(originB), {
      origin,
      ca: caB,
      ...(inviteId ? { invite: inviteId } : {}),
    }).then(
      () => null,
      (error: unknown) => (error instanceof UpgradeRefused ? error.status : String(error)),
    );
    expect([origin, refused]).toEqual([origin, 403]);
  }

  const device = pageDevice();
  let catalog: RouteCatalog = { formatVersion: 1, environments: [] };
  const paired = Promise.withResolvers<{ principal: PrincipalId; ownerId: PrincipalId }>();
  let pendingCode = "";
  const pairing = pageAttempt(pageA, invite, device, null, {
    verified(hello) {
      const pin = planLinkedPin(
        pageA,
        catalog,
        {
          invite,
          verifiedIdentity: hello.identity,
          routeId: v.parse(RouteIdSchema, "machine-b-linked"),
          confirmed: true,
        },
        URL,
      );
      if (pin.kind !== "commit") return paired.reject(Error(`Pin ${pin.kind}`));
      catalog = pin.catalog;
      const requestId = v.parse(PairingRequestIdSchema, crypto.randomUUID());
      pairing.stayPublic((raw) => {
        const frame = raw as Record<string, string> & { kind: string };
        if (frame.kind === "pairing.pending") {
          pendingCode = frame.confirmationCode ?? "";
          const listed = ownerCommand({ method: "device.pairing.listPending", payload: {} });
          if (listed.kind !== "accepted" || listed.result.kind !== "pendingListed") return;
          const application = listed.result.applications.find((a) => a.requestId === requestId);
          expect(application).toMatchObject({ pageOrigin: pageA, confirmationCode: pendingCode });
          ownerCommand({
            method: "device.pairing.approve",
            payload: {
              requestId,
              confirmationCode: pendingCode,
              permissions: application?.permissions ?? [],
            },
          });
        } else if (frame.kind === "pairing.challenge") {
          const fields = {
            kind: "pairing.exchange",
            method: "pairing.exchange",
            protocolVersion: { major: 1, minor: 0 },
            environmentId: hello.identity.id,
            inviteId: invite.inviteId,
            requestId,
            claimId: frame.claimId,
            deviceId: device.deviceId,
            deviceKeyId: device.keyId,
            publicKey: device.publicKey,
            challengeId: frame.challengeId,
            challenge: frame.challenge,
            sequence: 1,
          };
          pairing.send({
            ...fields,
            signature: sign("sha256", Buffer.from(canonicalJson(fields)), {
              key: device.privateKey,
              dsaEncoding: "ieee-p1363",
            }).toString("base64url"),
          });
        } else if (frame.kind === "pairing.completed") {
          const completed = raw as { principal: { id: PrincipalId; ownerId: PrincipalId } };
          paired.resolve({
            principal: completed.principal.id,
            ownerId: completed.principal.ownerId,
          });
        } else paired.reject(Error(`Unexpected ${frame.kind}`));
      });
      pairing.send({
        kind: "pairing.request",
        environmentId: hello.identity.id,
        inviteId: invite.inviteId,
        requestId,
        deviceId: device.deviceId,
        publicKey: device.publicKey,
        target: { kind: "environment", environmentId: hello.identity.id },
        requestedPermissions: [...DEFAULT_DEVICE_PERMISSIONS],
        label: "Page on machine A",
      });
    },
    frame() {},
    failed: (reason) => paired.reject(Error(`Pairing failed ${JSON.stringify(reason)}`)),
  });
  const registered = await paired.promise;
  pairing.close();
  expect(pendingCode).toMatch(/^\d{6}$/);

  const listed = ownerCommand({ method: "device.list", payload: {} });
  if (listed.kind !== "accepted" || listed.result.kind !== "devicesListed") throw Error();
  expect(listed.result.devices.find((d) => d.deviceId === device.deviceId)).toMatchObject({
    label: "Page on machine A",
    pageOrigin: pageA,
  });
  const consumed = await openPageSocket(loopback(originB), {
    origin: website,
    ca: caB,
    invite: invite.inviteId,
  }).then(
    () => null,
    (error: unknown) => (error instanceof UpgradeRefused ? error.status : String(error)),
  );
  expect(consumed).toBe(403);

  expect(
    selectLinkedRoute(
      {
        pageOrigin: pageA,
        secureContext: true,
        subtleAvailable: true,
        expectedIdentity: invite.identity,
        catalog: { kind: "ready", catalog },
      },
      URL,
    ),
  ).toMatchObject({ kind: "selected", endpoint: originB });
  expect(businessSocketUrl(originB, "N")).toBe(`${originB.replace("https", "wss")}/ws?nonce=N`);

  const configured = Promise.withResolvers<SessionConfiguration>();
  const ended = Promise.withResolvers<unknown>();
  const sessionB = pageAttempt(pageA, invite, device, registered, {
    verified: () => void sessionB.authenticate(),
    frame() {},
    configured: configured.resolve,
    failed(reason) {
      configured.reject(Error(`Session failed ${JSON.stringify(reason)}`));
      ended.resolve(reason);
    },
  });
  const configuration = await configured.promise;
  expect(typeof machineLabelOf(configuration)).toBe("string");

  const elsewhere = Promise.withResolvers<unknown>();
  pageAttempt(website, invite, device, registered, {
    verified: () => elsewhere.resolve("verified"),
    frame() {},
    failed: elsewhere.resolve,
  });
  expect(await elsewhere.promise).toBe("noResponse");

  expect(
    ownerCommand({ method: "device.revoke", payload: { deviceId: device.deviceId } }).kind,
  ).toBe("accepted");
  expect(await ended.promise).toBe("revoked");
  const gone = await openPageSocket(loopback(originB), { origin: pageA, ca: caB }).then(
    () => null,
    (error: unknown) => (error instanceof UpgradeRefused ? error.status : String(error)),
  );
  expect(gone).toBe(403);
}, 60_000);

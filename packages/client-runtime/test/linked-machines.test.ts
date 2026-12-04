import { expect, test } from "bun:test";
import * as v from "valibot";
import {
  EnvironmentIdentitySchema,
  PairingInviteIdSchema,
  RouteIdSchema,
  pairingLink,
  type RouteCatalog,
  type SessionConfiguration,
} from "@kraka/protocol";
import {
  isLinkedInvite,
  planLinkedPin,
  readInviteLink,
  selectLinkedRoute,
  sessionMachineLabel,
} from "../src/linked-machines";
import { businessSocketUrl, RouteAttempt } from "../src/route-attempt";
import type { SessionSnapshot } from "../src/session";

const identity = v.parse(EnvironmentIdentitySchema, {
  id: "machine-b",
  publicKey: "B".repeat(87),
  keyVersion: 2,
});
const page = "https://studio.tail1234.ts.net";
const remote = "https://build-box.tail1234.ts.net";
const inviteId = v.parse(PairingInviteIdSchema, "0c6f5c1e-8a8e-4c1b-9d0e-2f3a4b5c6d7e");
const invitation = (projectId?: string) => ({
  inviteId,
  target: projectId
    ? { kind: "project" as const, projectId: projectId as never }
    : { kind: "environment" as const, environmentId: identity.id },
  expiresAt: 1,
  identity,
  origins: [],
});
const link = pairingLink(remote, invitation());
const empty: RouteCatalog = { formatVersion: 1, environments: [] };
const routeId = v.parse(RouteIdSchema, "machine-b-linked");

test("an invite link names the remote origin, identity, project and invite exactly as the host wrote it", () => {
  expect(readInviteLink(link, URL)).toEqual({
    origin: remote,
    identity,
    projectId: null,
    inviteId,
  });
  expect(readInviteLink(pairingLink(`${remote}/`, invitation("prj_1")), URL)).toMatchObject({
    origin: remote,
    projectId: "prj_1",
  });
  const fragment = link.slice(link.indexOf("#") + 1);
  for (const bad of [
    remote,
    `${remote}/path#${fragment}`,
    `${remote}#${fragment}`.replace("keyVersion=2", "keyVersion=02"),
    `${remote}#${fragment}`.replace("keyVersion=2", "keyVersion=0"),
    `${remote}#${fragment}&extra=1`,
    `${remote}#${fragment}&inviteId=${inviteId}`,
    `${remote}#inviteId=${inviteId}&${fragment.replace(`&inviteId=${inviteId}`, "")}`,
    `${remote}#${fragment.replace(`&inviteId=${inviteId}`, "")}`,
    `${remote}#${fragment.replace("B".repeat(87), "B".repeat(86))}`,
    `${remote}#${fragment}`.replace("environmentId=machine-b", "environmentId=%E0%A4%A"),
    `ftp://build-box.example#${fragment}`,
  ])
    expect([bad, readInviteLink(bad, URL)]).toEqual([bad, null]);
});

test("only an HTTPS page and an HTTPS remote on another origin make a linked invite", () => {
  const invite = readInviteLink(link, URL);
  if (!invite) throw Error("Expected the invite");
  expect(isLinkedInvite(page, invite, URL)).toBe(true);
  expect(isLinkedInvite("https://STUDIO.tail1234.ts.net:443/", invite, URL)).toBe(true);
  expect(isLinkedInvite(remote, invite, URL)).toBe(false);
  expect(isLinkedInvite("http://studio.example", invite, URL)).toBe(false);
  expect(isLinkedInvite("https://localhost:4100", invite, URL)).toBe(false);
  const loopback = readInviteLink(pairingLink("http://127.0.0.1:4100", invitation()), URL);
  if (!loopback) throw Error("Expected the loopback invite");
  expect(isLinkedInvite(page, loopback, URL)).toBe(false);
});

test("a linked pin commits the remote route only for the identity the remote's hello proved", () => {
  const invite = readInviteLink(link, URL);
  if (!invite) throw Error("Expected the invite");
  const input = { invite, verifiedIdentity: identity, routeId, confirmed: true as const };
  const first = planLinkedPin(page, empty, input, URL);
  if (first.kind !== "commit") throw Error("Expected a commit");
  expect(first.catalog.environments).toEqual([
    {
      environmentId: identity.id,
      pinnedIdentity: identity,
      preferredRouteId: routeId,
      routes: [
        {
          id: routeId,
          environmentId: identity.id,
          kind: "userMesh",
          endpoint: remote,
          lastObservedSecureContext: true,
          status: { kind: "untested" },
        },
      ],
    },
  ]);
  expect(planLinkedPin(page, first.catalog, input, URL).kind).toBe("alreadyPinned");
  const other = { ...identity, publicKey: "C".repeat(87) };
  expect(planLinkedPin(page, empty, { ...input, verifiedIdentity: other }, URL).kind).toBe(
    "conflict",
  );
  expect(
    planLinkedPin(
      page,
      {
        formatVersion: 1,
        environments: [
          { environmentId: identity.id, pinnedIdentity: other, preferredRouteId: null, routes: [] },
        ],
      },
      input,
      URL,
    ).kind,
  ).toBe("conflict");
  expect(planLinkedPin(remote, empty, input, URL).kind).toBe("conflict");
  expect(planLinkedPin("http://studio.example", empty, input, URL).kind).toBe("conflict");
  const taken = planLinkedPin(
    page,
    first.catalog,
    {
      ...input,
      invite: { ...invite, origin: "https://elsewhere.example" },
    },
    URL,
  );
  expect(taken.kind).toBe("conflict");
  const second = planLinkedPin(
    page,
    first.catalog,
    {
      ...input,
      invite: { ...invite, origin: "https://build-box.example:8443" },
      routeId: v.parse(RouteIdSchema, "machine-b-lan"),
    },
    URL,
  );
  if (second.kind !== "commit") throw Error("Expected a second route");
  expect(second.catalog.environments[0]?.routes.map((r) => [r.kind, r.endpoint])).toEqual([
    ["userMesh", remote],
    ["lan", "https://build-box.example:8443"],
  ]);
  expect(second.catalog.environments[0]?.preferredRouteId).toBe(routeId);
});

test("a linked machine is dialled on its own origin, never on the page's", () => {
  const invite = readInviteLink(link, URL);
  if (!invite) throw Error("Expected the invite");
  const pinned = planLinkedPin(
    page,
    empty,
    { invite, verifiedIdentity: identity, routeId, confirmed: true },
    URL,
  );
  if (pinned.kind !== "commit") throw Error("Expected a commit");
  const input = {
    pageOrigin: page,
    secureContext: true,
    subtleAvailable: true,
    expectedIdentity: identity,
    catalog: { kind: "ready" as const, catalog: pinned.catalog },
  };
  expect(selectLinkedRoute(input, URL)).toEqual({
    kind: "selected",
    environmentId: identity.id,
    routeId,
    endpoint: remote,
  });
  expect(selectLinkedRoute({ ...input, pageOrigin: remote }, URL)).toEqual({
    kind: "unavailable",
    reason: "noLinkedRoute",
  });
  expect(selectLinkedRoute({ ...input, secureContext: false }, URL)).toMatchObject({
    reason: "insecureContext",
  });
  expect(selectLinkedRoute({ ...input, pageOrigin: "http://studio.example" }, URL)).toMatchObject({
    reason: "insecureContext",
  });
  expect(
    selectLinkedRoute({ ...input, catalog: { kind: "ready", catalog: empty } }, URL),
  ).toMatchObject({ reason: "pairingRequired" });
  expect(
    selectLinkedRoute({ ...input, expectedIdentity: { ...identity, keyVersion: 3 } }, URL),
  ).toMatchObject({ reason: "identityConflict" });
  expect(selectLinkedRoute({ ...input, catalog: { kind: "invalidCatalog" } }, URL)).toMatchObject({
    reason: "invalidCatalog",
  });
});

test("the pairing attempt dials the invite-gated upgrade and never authenticates on it", async () => {
  const nonce = "A".repeat(43);
  expect(businessSocketUrl(`${remote}/`, nonce, inviteId)).toBe(
    `wss://build-box.tail1234.ts.net/ws?nonce=${nonce}&invite=${inviteId}`,
  );
  expect(businessSocketUrl("http://127.0.0.1:4100", nonce)).toBe(
    `ws://127.0.0.1:4100/ws?nonce=${nonce}`,
  );
  const dialled: string[] = [];
  const sent: object[] = [];
  let verified = false;
  const attempt = new RouteAttempt(
    {
      id: routeId,
      environmentId: identity.id,
      kind: "userMesh",
      endpoint: remote,
      status: { kind: "untested" },
    },
    identity,
    {
      clock: {
        nowMilliseconds: () => 0,
        utcMilliseconds: () => 0,
        after: () => () => {},
      },
      random: { bytes: (length) => new Uint8Array(length) },
      verify: async () => true,
      credentials: {
        identity,
        principal: {
          kind: "device",
          id: "p" as never,
          ownerId: "o" as never,
          deviceId: "d" as never,
        },
        signer: { kind: "device", deviceId: "d" as never, keyId: "k" as never },
        sign: async () => "S",
      },
      dial(url, receive) {
        dialled.push(url);
        queueMicrotask(() =>
          receive({
            kind: "frame",
            value: {
              kind: "server.hello",
              connectionId: "c",
              challengeId: "h",
              challenge: "A".repeat(43),
              clientNonce: "A".repeat(43),
              protocolVersion: { major: 1, minor: 23 },
              features: ["strictSchemas", "signedRequests"],
              identity,
              identityProof: "P".repeat(86),
            },
          }),
        );
        return { send: (frame) => sent.push(frame), close() {} };
      },
    },
    {
      verified() {
        verified = true;
      },
      authorized() {},
      configured() {},
      frame() {},
      failed() {},
    },
    inviteId,
  );
  attempt.open();
  await Bun.sleep(0);
  await Bun.sleep(0);
  expect(dialled).toEqual([
    `wss://build-box.tail1234.ts.net/ws?nonce=${"A".repeat(43)}&invite=${inviteId}`,
  ]);
  expect(verified).toBe(true);
  await attempt.authenticate();
  expect(sent).toEqual([]);
  attempt.close();
});

test("the machine label is read from a sendable session only", () => {
  const configuration = { machineLabel: "Build box" } as SessionConfiguration;
  const sendable = {
    generation: 1,
    phase: "sendable",
    configuration,
  } as unknown as SessionSnapshot;
  expect(sessionMachineLabel(sendable)).toBe("Build box");
  expect(
    sessionMachineLabel({ ...sendable, configuration: {} } as unknown as SessionSnapshot),
  ).toBeNull();
  expect(sessionMachineLabel({ generation: 1, phase: "opening" })).toBeNull();
});

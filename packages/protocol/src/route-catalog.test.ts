import { expect, test } from "bun:test";
import * as v from "valibot";
import { RouteDiagnosticSchema } from "./route-diagnostics";
import {
  BUSINESS_CLOSE_CODES,
  BUSINESS_WEBSOCKET_PATH,
  ROUTE_LIMITS,
  migrateRouteCatalog,
} from "./routes";
import { SshProfileSchema, sshRemoteOrigin } from "./ssh-profiles";

const first = {
  id: "first",
  environmentId: "environment",
  kind: "lan",
  endpoint: "https://environment.local",
  lastObservedSecureContext: true,
  status: { kind: "reachable", checkedAt: 10 },
};
const second = { ...first, id: "second", kind: "ssh", endpoint: "http://127.0.0.1:49152" };
const catalog = {
  formatVersion: 1,
  environments: [
    {
      environmentId: "environment",
      pinnedIdentity: { id: "environment", publicKey: "A".repeat(87), keyVersion: 1 },
      preferredRouteId: "second",
      routes: [first, { ...second, sshProfileReference: "ssh-profile" }],
    },
  ],
};

test("loading a current route catalog preserves trust and manual order and reprobes every route", () => {
  const loaded = migrateRouteCatalog(catalog);
  expect<unknown>(loaded).toEqual({
    kind: "ready",
    catalog: {
      ...catalog,
      environments: [
        {
          ...catalog.environments[0],
          routes: [
            { ...first, status: { kind: "untested" } },
            { ...second, sshProfileReference: "ssh-profile", status: { kind: "untested" } },
          ],
        },
      ],
    },
  });
  expect(catalog.environments[0]?.routes[0]?.status.kind).toBe("reachable");
  if (loaded.kind === "ready") expect(migrateRouteCatalog(loaded.catalog)).toEqual(loaded);
});

test("legacy route rows migrate without inferring a pinned identity from reachability", () => {
  const loaded = migrateRouteCatalog([first, second]);
  expect<unknown>(loaded).toEqual({
    kind: "ready",
    catalog: {
      formatVersion: 1,
      environments: [
        {
          environmentId: "environment",
          pinnedIdentity: null,
          preferredRouteId: null,
          routes: [
            { ...first, status: { kind: "untested" } },
            { ...second, status: { kind: "untested" } },
          ],
        },
      ],
    },
  });
  expect(migrateRouteCatalog(null)).toEqual({
    kind: "ready",
    catalog: { formatVersion: 1, environments: [] },
  });
});

test("future formats and invalid bindings leave the supplied catalog intact", () => {
  const future = { formatVersion: 2, futureData: "retained" };
  expect(migrateRouteCatalog(future)).toEqual({ kind: "unsupportedFormat", formatVersion: 2 });
  expect(future).toEqual({ formatVersion: 2, futureData: "retained" });
  for (const invalid of [
    { ...catalog, environments: [{ ...catalog.environments[0], preferredRouteId: "absent" }] },
    { ...catalog, environments: [{ ...catalog.environments[0], routes: [first, first] }] },
    {
      ...catalog,
      environments: [
        {
          ...catalog.environments[0],
          pinnedIdentity: { id: "other", publicKey: "A".repeat(87), keyVersion: 1 },
        },
      ],
    },
    {
      ...catalog,
      environments: [
        { ...catalog.environments[0], routes: [{ ...first, environmentId: "other" }] },
      ],
    },
    [{ ...first, privateKey: "secret" }],
  ])
    expect(migrateRouteCatalog(invalid)).toEqual({ kind: "invalidCatalog" });
});

test("route trust diagnostics preserve their failure stage without raw proofs", () => {
  const context = { routeId: "route", environmentId: "environment", observedAt: 10 };
  for (const detail of [
    { stage: "tlsCertificate", reason: "untrusted" },
    { stage: "sshHostKey", reason: "keyChanged" },
    { stage: "environmentIdentity", reason: "invalidSignature" },
    {
      stage: "protocolVersion",
      reason: "unsupportedProtocolVersion",
      localVersion: { major: 1, minor: 0 },
      remoteVersion: { major: 2, minor: 0 },
    },
  ])
    expect(v.safeParse(RouteDiagnosticSchema, { ...context, detail }).success).toBe(true);
  expect(
    v.safeParse(RouteDiagnosticSchema, {
      ...context,
      detail: { stage: "environmentIdentity", reason: "invalidSignature", signature: "raw" },
    }).success,
  ).toBe(false);
});

test("route peers share upgrade, close and scheduling constants", () => {
  expect(BUSINESS_WEBSOCKET_PATH).toBe("/ws");
  expect(BUSINESS_CLOSE_CODES).toEqual({ normal: 1000, cancelledAttempt: 4000, revoked: 4001 });
  expect(ROUTE_LIMITS).toMatchObject({
    preferredHeadStartMs: 500,
    maxConcurrentProbes: 4,
    identityTimeoutMs: 2500,
    authenticationTimeoutMs: 15000,
    configurationIdleTimeoutMs: 75000,
    sshBindAttempts: 3,
    sshReadyTimeoutMs: 15000,
  });
});

test("a saved SSH route keeps its priority, profile reference and pin across a reload", () => {
  const written = JSON.parse(JSON.stringify(catalog));
  const loaded = migrateRouteCatalog(written);
  if (loaded.kind !== "ready") throw Error("Expected a current catalog");
  const [entry] = loaded.catalog.environments;
  expect(entry?.routes.map((route) => [route.id, route.sshProfileReference])).toEqual([
    ["first", undefined],
    ["second", "ssh-profile"],
  ]);
  expect<unknown>(entry?.preferredRouteId).toBe("second");
  expect<unknown>(entry?.pinnedIdentity).toEqual(catalog.environments[0]?.pinnedIdentity);
  // Two rows with one origin stay distinct while their profile references differ.
  const twoProfiles = {
    ...catalog,
    environments: [
      {
        ...catalog.environments[0],
        routes: [
          { ...second, sshProfileReference: "ssh-profile" },
          { ...second, id: "third", sshProfileReference: "other-profile" },
        ],
      },
    ],
  };
  const both = migrateRouteCatalog(twoProfiles);
  expect(both.kind === "ready" && both.catalog.environments[0]?.routes).toHaveLength(2);
  // The route row holds a reference only: login material and commands are not part of its shape.
  for (const extra of [
    { password: "secret" },
    { privateKey: "secret" },
    { command: "ssh host" },
    { sshProfileReference: "" },
  ])
    expect(
      migrateRouteCatalog({
        ...catalog,
        environments: [{ ...catalog.environments[0], routes: [{ ...second, ...extra }] }],
      }),
    ).toEqual({ kind: "invalidCatalog" });
});

test("an SSH profile names a host alias and a remote loopback port without login material", () => {
  const profile = {
    reference: "ssh-profile",
    environmentId: "environment",
    hostAlias: "dev-box.internal",
    remotePort: 49152,
  };
  expect(v.parse(SshProfileSchema, profile)).toEqual(v.parse(SshProfileSchema, { ...profile }));
  expect(sshRemoteOrigin(v.parse(SshProfileSchema, profile))).toBe(second.endpoint);
  for (const invalid of [
    { ...profile, hostAlias: "-oProxyCommand=sh" },
    { ...profile, hostAlias: "user@host" },
    { ...profile, hostAlias: "host;id" },
    { ...profile, hostAlias: "host " },
    { ...profile, remotePort: 0 },
    { ...profile, remotePort: 65536 },
    { ...profile, reference: "" },
    { ...profile, identityFile: "~/.ssh/id_ed25519" },
    { ...profile, password: "secret" },
  ])
    expect(v.safeParse(SshProfileSchema, invalid).success).toBe(false);
});

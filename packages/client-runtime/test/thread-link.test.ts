import { expect, test } from "bun:test";
import {
  ConnectionIdSchema,
  DeviceIdSchema,
  DeviceKeyIdSchema,
  DevicePrincipalSchema,
  EnvironmentIdSchema,
  EnvironmentIdentitySchema,
  RouteSchema,
  SessionAuthorizedSchema,
  SessionConfigurationSchema,
  SyncCursorSchema,
  ThreadIdSchema,
  TRANSPORT_LIMITS,
  type PermissionItem,
  type RouteCatalogRead,
} from "@kraka/protocol";
import * as v from "valibot";
import { InputOutbox, type OutboxConnection, type TransactionalState } from "../src/outbox";
import { selectRoute, type RouteEvent } from "../src/routes";
import type { SessionSnapshot } from "../src/session";
import type { SocketEvent } from "../src/route-attempt";
import {
  formatThreadCompanionLink,
  formatThreadLink,
  parseThreadCompanionLink,
  parseThreadFragment,
  parseThreadLink,
  resolveThreadLink,
  type ThreadLinkAuthorization,
  type ThreadLinkOutcome,
} from "../src/thread-link";

test("thread links encode each identifier as one UTF-8 path segment", () => {
  const environmentId = v.parse(EnvironmentIdSchema, "環境/a"),
    threadId = v.parse(ThreadIdSchema, "thread b");
  const link = formatThreadLink({ environmentId, threadId });
  expect(link).toBe("kraka://thread/%E7%92%B0%E5%A2%83%2Fa/thread%20b");
  expect(parseThreadLink(link)).toEqual({ environmentId, threadId });
});

test("thread links reject malformed or decorated URLs", () => {
  for (const link of [
    "kraka://thread/env/%ZZ",
    "kraka://thread/env/thread/extra",
    "kraka://user@thread/env/thread",
    "kraka://thread:8080/env/thread",
    "kraka://thread/env/thread?query=1",
    "kraka://thread/env/thread#fragment",
  ])
    expect(() => parseThreadLink(link)).toThrow("Invalid thread link");
});

const environmentId = v.parse(EnvironmentIdSchema, "E"),
  threadId = v.parse(ThreadIdSchema, "T");
const target = { environmentId, threadId };
const F = v.parse(EnvironmentIdSchema, "F"),
  other = v.parse(EnvironmentIdSchema, "other");
const identity = v.parse(EnvironmentIdentitySchema, {
  id: "E",
  publicKey: "A".repeat(87),
  keyVersion: 1,
});
const route = v.parse(RouteSchema, {
  id: "r",
  environmentId: "E",
  kind: "lan",
  endpoint: "https://kraka.test:8443",
  status: { kind: "untested" },
});
const catalog: RouteCatalogRead = {
  kind: "ready",
  catalog: {
    formatVersion: 1,
    environments: [
      { environmentId, pinnedIdentity: identity, preferredRouteId: null, routes: [route] },
    ],
  },
};
const head = (thread = "T", environment = "E") =>
  v.parse(SyncCursorSchema, {
    environmentId: environment,
    databaseGeneration: "g",
    visibilityGeneration: "1",
    scope: { kind: "thread", threadId: thread },
    shapeVersion: 1,
    through: "7",
  });
const principal = v.parse(DevicePrincipalSchema, {
  kind: "device",
  id: "principal",
  ownerId: "owner",
  deviceId: "device",
});
const signer = {
  kind: "device" as const,
  deviceId: v.parse(DeviceIdSchema, "device"),
  keyId: v.parse(DeviceKeyIdSchema, "key"),
};
const sendable = (id = "E"): SessionSnapshot => ({
  phase: "sendable",
  generation: 1,
  routeId: route.id,
  connectionId: v.parse(ConnectionIdSchema, "c"),
  identity: { ...identity, id: v.parse(EnvironmentIdSchema, id) },
  authorization: v.parse(SessionAuthorizedSchema, {
    kind: "session.authorized",
    environmentId: id,
    connectionId: "c",
    environmentSessionId: "s",
    principal,
    signer,
    authorizedAt: 0,
    protocolVersion: { major: 1, minor: 0 },
    features: [],
  }),
  configuration: v.parse(SessionConfigurationSchema, {
    kind: "session.configuration",
    connectionId: "c",
    environmentSessionId: "s",
    environment: { id, version: "1" },
    version: "1",
    transportLimits: TRANSPORT_LIMITS,
    executors: [],
  }),
});
const granted = (permissions: PermissionItem[], installed = head()): ThreadLinkAuthorization => ({
  receipt: "accepted",
  permissions,
  installed,
  cached: installed,
});

test("the HTTPS companion binds the same ID pair with the same segment codec", () => {
  const odd = {
    environmentId: v.parse(EnvironmentIdSchema, "環境/a"),
    threadId: v.parse(ThreadIdSchema, "t b#?"),
  };
  const application = formatThreadLink(odd);
  const companion = formatThreadCompanionLink({ origin: "https://kraka.test:8443/", ...odd });
  expect(companion).toBe("https://kraka.test:8443/#" + application.slice("kraka://".length));
  expect(parseThreadCompanionLink(companion)).toEqual({
    origin: "https://kraka.test:8443",
    ...odd,
  });
  expect(parseThreadFragment(new URL(companion).hash)).toEqual(parseThreadLink(application));
  // Neither address has room for a credential.
  for (const address of [application, companion]) expect(address).not.toMatch(/[@?]|token|key=/);
  for (const origin of ["http://kraka.test", "https://user@kraka.test", "https://kraka.test/path"])
    expect(() => formatThreadCompanionLink({ origin, ...odd })).toThrow(
      "Invalid thread link origin",
    );
  for (const link of [
    "https://kraka.test/#thread/E",
    "https://kraka.test/#thread/E/T/extra",
    "https://kraka.test/#thread/E/%ZZ",
    "https://kraka.test/?q=1#thread/E/T",
    "https://user@kraka.test/#thread/E/T",
    "https://kraka.test/app#thread/E/T",
    "http://kraka.test/#thread/E/T",
  ])
    expect(() => parseThreadCompanionLink(link)).toThrow("Invalid thread link");
});

test("a link resolves from the receiving device's own catalog, session and rights", () => {
  const resolve = (
    session: SessionSnapshot | null,
    authorization: ThreadLinkAuthorization | null,
    raw: string = formatThreadLink(target),
    saved: RouteCatalogRead = catalog,
  ) => resolveThreadLink({ target: raw, catalog: saved, session, authorization });
  for (const raw of [
    "kraka://thread/E/%ZZ",
    "/tmp/project",
    "file:///tmp/project",
    "kraka://project/E/T",
    "",
  ])
    expect(resolve(null, null, raw)).toEqual({ kind: "malformed" });
  // An environment this device never pinned goes to pairing, whatever the link says.
  expect(resolve(null, null, formatThreadLink({ ...target, environmentId: other }))).toEqual({
    kind: "unknownEnvironment",
    environmentId: other,
    threadId,
  });
  expect(resolve(null, null, undefined, { kind: "invalidCatalog" }).kind).toBe(
    "unknownEnvironment",
  );
  expect(resolve({ phase: "unpaired", generation: 1, reason: "notRegistered" }, null).kind).toBe(
    "unknownEnvironment",
  );
  // Without a verified route the saved copy is named as cached, and nothing can be sent.
  expect(
    resolve(null, { receipt: null, permissions: [], installed: null, cached: head() }),
  ).toEqual({
    kind: "offline",
    cached: head(),
    ...target,
  });
  expect(
    resolve(
      { phase: "failed", generation: 1, failure: { stage: "route", reason: "noResponse" } },
      granted(["thread.view", "thread.send"]),
    ).kind,
  ).toBe("offline");
  expect(
    resolve(sendable(), { receipt: null, permissions: [], installed: null, cached: null }).kind,
  ).toBe("offline");
  // A missing or forbidden thread is a typed result of the environment's own answer.
  expect(
    resolve(sendable(), {
      receipt: { rejected: "notFound" },
      permissions: [],
      installed: null,
      cached: null,
    }),
  ).toEqual({ kind: "inaccessible", reason: "notFound", ...target });
  // A head of another thread or environment never opens this link.
  expect(resolve(sendable(), granted(["thread.view"], head("other"))).kind).toBe("offline");
  expect(resolve(sendable(), granted(["thread.view"], head("T", "F"))).kind).toBe("offline");
  expect(resolve(sendable(), granted(["thread.view"]))).toEqual({
    kind: "opened",
    head: head(),
    canSend: false,
    ...target,
  });
  expect(resolve(sendable(), granted(["thread.view", "thread.send"]))).toMatchObject({
    kind: "opened",
    canSend: true,
  });
  expect(resolve(sendable(), granted(["thread.send"])).kind).toBe("inaccessible");
  // The companion address and its fragment resolve like the application link.
  const companion = formatThreadCompanionLink({ origin: route.endpoint, ...target });
  for (const raw of [companion, new URL(companion).hash])
    expect(resolve(sendable(), granted(["thread.view"]), raw).kind).toBe("opened");
  expect(resolve(sendable("F"), granted(["thread.view", "thread.send"]))).toEqual({
    kind: "identityMismatch",
    actualEnvironmentId: F,
    ...target,
  });
});

function memoryState(): TransactionalState {
  const rows = new Map<string, Uint8Array>();
  const state: TransactionalState = {
    read: async (key) => rows.get(key) ?? null,
    commit: async (changes) => state.transact([], () => ({ result: undefined, writes: changes })),
    async transact(keys, change) {
      const { result, writes } = change(keys.map((key) => rows.get(key) ?? null));
      for (const { key, value } of writes)
        if (value === null) rows.delete(key);
        else rows.set(key, value);
      return result;
    },
  };
  return state;
}
/** A queued follow-up and a connection that sends only while the link is open for sending. */
async function queuedFollowUp(outcome: () => ThreadLinkOutcome) {
  const scope = { principalId: principal.id, environmentId, threadId };
  const sent: unknown[] = [];
  const outbox = new InputOutbox({
    state: memoryState(),
    random: { bytes: (n) => crypto.getRandomValues(new Uint8Array(n)) },
    now: () => 1000,
    utf8: {
      encode: (s) => new TextEncoder().encode(s),
      decode: (b) => new TextDecoder().decode(b),
    },
    withSender: (_key, work) => work(),
  });
  const draft = await outbox.saveDraft(scope, "follow-up");
  await outbox.queueInput(scope, draft.revision);
  const connection: OutboxConnection = {
    writable() {
      const now = outcome();
      return now.kind === "opened" && now.canSend ? "epoch" : null;
    },
    async send(intent) {
      sent.push(intent);
      return null;
    },
    installed: async () => false,
  };
  return {
    sent,
    flush: () => outbox.flushHead(scope, connection),
    inspect: () => outbox.inspect(scope),
  };
}

test("a route proving a different identity never receives the device proof or follow-up", async () => {
  const signed: string[] = [],
    sent: object[] = [],
    events: RouteEvent[] = [];
  let emit: ((event: SocketEvent) => void) | undefined,
    nonce = "";
  const client = selectRoute({
    expectedIdentity: identity,
    orderedRoutes: [route],
    activeEpoch: 1,
    clock: { nowMilliseconds: () => 0, utcMilliseconds: () => 1, after: () => () => {} },
    random: { bytes: (length) => new Uint8Array(length).fill(7) },
    credentials: {
      identity,
      principal,
      signer,
      async sign(text) {
        signed.push(text);
        return "S".repeat(86);
      },
    },
    verify: async () => true,
    observe: (event) => events.push(event),
    dial(url, receive) {
      nonce = new URL(url).searchParams.get("nonce") ?? "";
      emit = receive;
      return { send: (frame) => void sent.push(frame), close() {} };
    },
  });
  // The endpoint is reachable and its hello verifies, but it is environment F with thread T.
  emit?.({
    kind: "frame",
    value: {
      kind: "server.hello",
      identity: { ...identity, id: "F" },
      identityProof: "S".repeat(86),
      connectionId: "c",
      challengeId: "q",
      challenge: "Q".repeat(43),
      clientNonce: nonce,
      protocolVersion: { major: 1, minor: 0 },
      features: [],
    },
  });
  await Promise.resolve();
  await Promise.resolve();
  const status = client.status(route.id);
  if (status?.kind !== "unavailable") throw Error("Expected a settled route failure");
  expect(status.reason).toEqual({ kind: "wrongEnvironment", actualEnvironmentId: F });
  const outcome = resolveThreadLink({
    target,
    catalog,
    session: { phase: "failed", generation: 1, failure: { stage: "route", reason: status.reason } },
    // Even a stale grant and a cached head of the same local thread ID open nothing here.
    authorization: granted(["thread.view", "thread.send"]),
  });
  expect(outcome).toEqual({ kind: "identityMismatch", actualEnvironmentId: F, ...target });
  const followUp = await queuedFollowUp(() => outcome);
  await followUp.flush();
  expect(signed).toEqual([]);
  expect(sent).toEqual([]);
  expect(followUp.sent).toEqual([]);
  expect(events.some((event) => event.kind === "authorized" || event.kind === "sender")).toBe(
    false,
  );
  expect((await followUp.inspect()).queue.items).toHaveLength(1);
  client.close();
});

test("a failed or read-only open keeps the queued text on the device and writes nothing", async () => {
  const outcomes: ThreadLinkOutcome[] = [
    { kind: "malformed" },
    { kind: "unknownEnvironment", ...target },
    { kind: "inaccessible", reason: "notFound", ...target },
    { kind: "offline", cached: head(), ...target },
    resolveThreadLink({
      target,
      catalog,
      session: sendable(),
      authorization: granted(["thread.view"]),
    }),
  ];
  expect(outcomes.at(-1)).toMatchObject({ kind: "opened", canSend: false });
  for (const outcome of outcomes) {
    const followUp = await queuedFollowUp(() => outcome);
    await followUp.flush();
    expect(followUp.sent).toEqual([]);
    expect((await followUp.inspect()).queue.items).toHaveLength(1);
  }
  // The separate user action sends once the same thread is open with the right to send.
  const open = resolveThreadLink({
    target,
    catalog,
    session: sendable(),
    authorization: granted(["thread.view", "thread.send"]),
  });
  const followUp = await queuedFollowUp(() => open);
  await followUp.flush();
  expect(followUp.sent).toMatchObject([{ method: "input.send", payload: { threadId } }]);
});

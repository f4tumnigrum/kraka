import { expect, test } from "bun:test";
import { emptyThreadCache } from "@kraka/client-runtime";
import { Refusal } from "@kraka/interface-core";
import {
  type EnvironmentIdentity,
  type PairingPending,
  PairingPendingSchema,
  ProjectIdSchema,
  PairingInviteIdSchema,
  ThreadIdSchema,
  RouteIdSchema,
  ConnectionIdSchema,
  TimelineItemIdSchema,
} from "@kraka/protocol";
import * as v from "valibot";
import { rejection } from "../../../tools/fixtures/shared/settled";
import { Store } from "../src/lib/store";
import { type WorkSource, type WorkState, browserLink } from "../src/platform/live/browser-link";
import { pairingClient, pairingView, troubleOf } from "../src/platform/live/pairing-client";
import { LinkDouble, allPermissions } from "./link-double";

const now = (flush: () => void): void => {
  flush();
};

const identity = {
  id: "studio",
  publicKey: "B".repeat(87),
  keyVersion: 1,
} as EnvironmentIdentity;
const invite = {
  identity,
  projectId: v.parse(ProjectIdSchema, "project"),
  inviteId: v.parse(PairingInviteIdSchema, "invite-1"),
};
const routeId = v.parse(RouteIdSchema, "route");
const connectionId = v.parse(ConnectionIdSchema, "epoch");
const pending: PairingPending = v.parse(PairingPendingSchema, {
  kind: "pairing.pending",
  inviteId: "invite-1",
  environmentId: "studio",
  deviceId: "device",
  publicKey: "C".repeat(87),
  target: { kind: "project", projectId: "project" },
  permissions: ["thread.view"],
  requestId: "request",
  confirmationCode: "424242",
});

test("the pairing view follows each stage and keeps pairing out of the problem line", async () => {
  const link = new LinkDouble();
  const client = pairingClient(link);
  expect(client.state.get()).toMatchObject({ stage: null, problem: null });

  link.setSession({ generation: 1, phase: "unpaired", reason: "pairingRequired" });
  link.pairingStep.set({ stage: "identify", invite: null });
  expect(client.state.get()).toMatchObject({ stage: "identify", invited: false, problem: null });

  link.pairingStep.set({ stage: "identify", invite });
  expect(client.state.get()).toMatchObject({
    stage: "identify",
    invited: true,
    environmentId: "studio",
    publicKey: identity.publicKey,
  });

  link.setSession({ generation: 2, phase: "unpaired", reason: "notRegistered" });
  link.pairingStep.set({ stage: "request", invite });
  expect(client.state.get()).toMatchObject({ stage: "request", invited: true, problem: null });

  link.setSession({
    generation: 3,
    phase: "helloVerified",
    routeId,
    connectionId,
    identity,
    unpairedReason: "pendingExchange",
  });
  link.pairingStep.set({ stage: "approve", waiting: true, pending });
  expect(client.state.get()).toMatchObject({
    stage: "approve",
    invited: true,
    code: "424242",
    waiting: true,
    problem: null,
  });

  link.setSession({
    generation: 4,
    phase: "failed",
    failure: { stage: "handshake", reason: "expired" },
  });
  link.pairingStep.set({ stage: "approve", waiting: false, pending });
  expect(client.state.get()).toMatchObject({ waiting: false, problem: "err.pair.expired" });

  expect(client.offer("https://studio.test/#inviteId=x")).toBe(true);
  expect(link.offers).toEqual(["https://studio.test/#inviteId=x"]);
  void client.proceed("Safari on iPhone");
  client.cancel();
  client.retry();
  await client.restart();
  expect([link.proceeded, link.cancelled, link.retries, link.restarted]).toEqual([1, 1, 1, 1]);
});

test("a revoked or expired key asks for a new invitation with its reason", () => {
  const link = new LinkDouble();
  const client = pairingClient(link);
  link.pairingStep.set({ stage: "request", invite: null });
  link.setSession({
    generation: 6,
    phase: "failed",
    failure: {
      stage: "route",
      reason: { kind: "authenticationRejected", reason: "revokedKey" },
    },
  });
  expect(client.state.get()).toMatchObject({
    stage: "request",
    invited: false,
    trouble: "revoked",
  });
  link.setSession({
    generation: 7,
    phase: "failed",
    failure: {
      stage: "route",
      reason: { kind: "authenticationRejected", reason: "keyExpired" },
    },
  });
  expect(client.state.get().trouble).toBe("keyExpired");
});

test("a connection problem outside pairing comes from the session", () => {
  const link = new LinkDouble();
  link.connect();
  expect(pairingView(link.state.get(), null).problem).toBeNull();
  link.setSession({
    generation: 5,
    phase: "failed",
    failure: { stage: "preDial", reason: "originMismatch" },
  });
  expect(pairingView(link.state.get(), null)).toMatchObject({
    stage: null,
    problem: "local.web.origin_mismatch",
  });
  link.setSession({
    generation: 6,
    phase: "failed",
    failure: { stage: "preDial", reason: "catalogChanged" },
  });
  expect(pairingView(link.state.get(), null).problem).toBe("local.web.catalog_changed");
});

function workError(reason: string): Error {
  const error = new Error(reason);
  error.name = "WorkLinkError";
  return error;
}

test("the browser link maps work state and refuses with sentence keys", async () => {
  const state = new Store<WorkState>(
    {
      session: { generation: 1, phase: "opening" },
      identity: null,
      local: false,
      permissions: [],
      project: null,
      reconnecting: false,
      pairing: null,
      device: null,
    },
    now,
  );
  const scope = new Store({ phase: "stale" as const, permissions: [], problem: null }, now);
  const offers: string[] = [];
  let retried = 0;
  const work: WorkSource = {
    state,
    forget: async () => true,
    rpc: () => Promise.reject(workError("offline")),
    openList: () => ({
      reading: new Store(null, now),
      scope,
      earlier: new Store([], now),
      readEarlier: () => Promise.reject(workError("offline")),
      close: () => undefined,
    }),
    openThread: () => ({
      cache: new Store(emptyThreadCache(), now),
      scope,
      inputs: new Store({ pending: [], returned: [] }, now),
      older: () => Promise.reject(Error("socket closed")),
      markRead: () => Promise.reject(workError("offline")),
      close: () => undefined,
    }),
    readActivity: () => Promise.reject(workError("unsupported")),
    sendInput: () => Promise.reject(workError("unpaired")),
    recoverInput: () => Promise.reject(workError("offline")),
    editQueued: () => Promise.reject(workError("expired")),
    submitSecret: () => Promise.reject(workError("offline")),
    uploadAttachment: () => Promise.reject(workError("interrupted")),
    watchGit: () => () => undefined,
    notices: () => () => undefined,
    live: () => () => undefined,
    pairing: {
      offer: (link) => {
        offers.push(link);
        return true;
      },
      proceed: async () => undefined,
      cancel: () => undefined,
      restart: async () => undefined,
    },
    retry: () => {
      retried += 1;
    },
    close: () => undefined,
  };
  const link = browserLink(work);
  expect(link.state.get()).toMatchObject({ environment: null, pairing: null });

  state.set({
    ...state.get(),
    session: {
      generation: 2,
      phase: "helloVerified",
      routeId,
      connectionId,
      identity,
      unpairedReason: "pendingExchange",
    },
    identity,
    local: true,
    permissions: allPermissions,
    pairing: { stage: "approve", waiting: true, pending },
  });
  expect(link.state.get()).toMatchObject({
    environment: { id: "studio" },
    local: true,
    pairing: { confirmationCode: "424242" },
  });
  expect(link.pairing.step.get()).toEqual({ stage: "approve", waiting: true, pending });

  const keyOf = async (promise: Promise<unknown>) => {
    const error = await rejection(promise);
    return error instanceof Refusal ? error.key : String(error);
  };
  const threadId = v.parse(ThreadIdSchema, "thread");
  expect(await keyOf(link.rpc("thread.rename", { threadId, title: "x" }))).toBe(
    "local.client.offline",
  );
  expect(
    await keyOf(link.sendInput(threadId, { text: "x", attachments: [], references: [] })),
  ).toBe("local.client.needs_pairing");
  expect(await keyOf(link.readActivity(threadId, v.parse(TimelineItemIdSchema, "item")))).toBe(
    "err.proto.unavailable",
  );
  expect(await keyOf(link.openThread(threadId).older())).toBe("local.client.connection_lost");
  expect(await keyOf(link.openList(null).readEarlier())).toBe("local.client.offline");

  expect(link.pairing.offer("x")).toBe(true);
  expect(offers).toEqual(["x"]);
  link.retry();
  expect(retried).toBe(1);
});

test("the desktop's environment start reaches the pairing view", () => {
  const link = new LinkDouble();
  link.setState({ start: { phase: "failed", detail: "state directory is not private" } });
  expect(pairingView(link.state.get(), null).start).toEqual({
    phase: "failed",
    detail: "state directory is not private",
  });
  link.setState({ start: null });
  expect(pairingView(link.state.get(), null).start).toBeNull();
});

test("a problem key becomes one trouble with one remedy", () => {
  expect(troubleOf(null, false)).toBeNull();
  expect(troubleOf(null, true)).toBe("reconnecting");
  expect(troubleOf("local.client.offline", true)).toBe("reconnecting");
  expect(troubleOf("local.client.offline", false)).toBe("offline");
  expect(troubleOf("local.client.daemon_too_old", false)).toBe("outdated");
  expect(troubleOf("local.client.identity_changed", false)).toBe("identityChanged");
  expect(troubleOf("err.pair.expired", false)).toBe("expired");
  expect(troubleOf("local.client.pairing_refused", false)).toBe("declined");
  expect(troubleOf("err.auth.proof_invalid", false)).toBe("other");
});

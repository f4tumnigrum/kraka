import { afterEach, expect, test } from "bun:test";
import * as v from "valibot";
import {
  canonicalJson,
  keyString,
  ProjectIdSchema,
  ThreadIdSchema,
  type SyncCursor,
  type ThreadId,
} from "@kraka/protocol";
import { openWorkLink, type WorkLink, type WorkScope } from "../src/work-link";
import { FakeEnvironment, granted, installBrowser, until } from "./browser-double";

const projectId = v.parse(ProjectIdSchema, "project");
const first = v.parse(ThreadIdSchema, "thread-one");
const second = v.parse(ThreadIdSchema, "thread-two");
const content = { text: "hello", attachments: [], references: [] };

const opened: WorkLink[] = [];

afterEach(() => {
  for (const link of opened.splice(0)) link.close();
});

function listContent(through: SyncCursor): readonly unknown[] {
  return [first, second].flatMap((threadId, index) => [
    { kind: "window.enter", key: { objectType: "thread", id: threadId } },
    {
      kind: "thread.summary",
      summary: {
        threadId,
        projectId,
        parentThreadId: null,
        version: "1",
        title: index === 0 ? "First" : "Second",
        createdAt: 1000 + index,
        lastActivityAt: 1000 + index,
        lifecycle: {
          archivedAt: null,
          state: {
            kind: "active",
            pinnedAt: null,
            pinPosition: null,
            manualPosition: null,
            snoozedUntil: null,
          },
        },
        openTodos: 0,
        activeRounds: 0,
      },
    },
    {
      kind: "attention.facts",
      facts: {
        ownerId: "person-browser",
        environmentId: "studio",
        databaseGeneration: "db",
        through: through.through,
        root: { threadId, readThrough: null, grouping: "ordinary", requests: [], rounds: [] },
        descendants: [],
      },
    },
    ...(index === 1
      ? [
          {
            kind: "list.counts",
            counts: { active: 2, settled: 0, archived: 0, pinned: 0, snoozed: 0 },
          },
        ]
      : []),
  ]);
}

function threadContent(threadId: ThreadId) {
  return (): readonly unknown[] => [
    { kind: "window.enter", key: { objectType: "thread", id: threadId } },
    {
      kind: "object.replace",
      object: {
        objectType: "thread",
        value: {
          id: threadId,
          projectId,
          worktreeId: null,
          title: threadId,
          lineage: { kind: "root" },
          version: "1",
        },
      },
    },
  ];
}

const listKey = canonicalJson({ kind: "list", projectId });
const threadKey = (threadId: ThreadId) => canonicalJson({ kind: "thread", threadId });

function serve(environment: FakeEnvironment) {
  environment.content.set(listKey, listContent);
  environment.content.set(threadKey(first), threadContent(first));
  environment.content.set(threadKey(second), threadContent(second));
}

function start(environment: FakeEnvironment, invite: string | null) {
  const socket = environment.thread();
  const dials = { count: 0 };
  const link = openWorkLink({
    socket: (url, events) => {
      dials.count += 1;
      return socket(url, events);
    },
    control: environment.control(),
    invite,
  });
  opened.push(link);
  return { link, dials };
}

const phase = (link: WorkLink) => link.state.get().session.phase;
const current = (scope: { readonly get: () => WorkScope }) => scope.get().phase === "current";

async function paired() {
  installBrowser();
  const environment = await FakeEnvironment.create();
  serve(environment);
  const started = start(environment, environment.invite);
  const { link } = started;
  await until(() => link.state.get().pairing?.stage === "identify", "identify");
  await link.pairing.proceed();
  await until(() => link.state.get().pairing?.stage === "request", "request");
  await link.pairing.proceed();
  await until(() => {
    const pairing = link.state.get().pairing;
    return pairing?.stage === "approve" && pairing.pending !== null;
  }, "confirmation code");
  environment.approve();
  await until(() => phase(link) === "sendable", "sendable");
  return { environment, ...started };
}

test("pairing walks identify, request and approve before the work connection opens", async () => {
  installBrowser();
  const environment = await FakeEnvironment.create();
  const { link, dials } = start(environment, null);

  await until(() => link.state.get().pairing?.stage === "identify", "identify");
  expect(link.state.get().session).toMatchObject({ phase: "unpaired", reason: "pairingRequired" });
  expect(link.state.get().pairing).toEqual({ stage: "identify", invite: null });
  expect(link.pairing.offer("https://elsewhere.test/#nothing=here")).toBe(false);
  expect(link.pairing.offer(environment.invite)).toBe(true);
  expect(link.state.get().pairing).toMatchObject({
    stage: "identify",
    invite: { identity: environment.identity, projectId: "project", inviteId: "invite-1" },
  });

  await link.pairing.proceed();
  await until(() => link.state.get().pairing?.stage === "request", "request");
  expect(link.state.get().session).toMatchObject({ phase: "unpaired", reason: "notRegistered" });
  expect(link.state.get().identity).toEqual(environment.identity);

  await link.pairing.proceed();
  await until(() => {
    const pairing = link.state.get().pairing;
    return pairing?.stage === "approve" && pairing.pending !== null;
  }, "confirmation code");
  expect(link.state.get().pairing).toMatchObject({
    stage: "approve",
    waiting: true,
    pending: { confirmationCode: "424242", permissions: granted },
  });
  expect(link.state.get().session).toMatchObject({
    phase: "helloVerified",
    unpairedReason: "pendingExchange",
  });
  const requestId = environment.requested();

  link.pairing.cancel();
  expect(link.state.get().pairing).toMatchObject({ stage: "approve", waiting: false });
  expect(phase(link)).toBe("closed");
  environment.pairingRequest = null;
  await link.pairing.proceed();
  await until(() => environment.pairingRequest !== null, "a resumed pairing request");
  expect(environment.requested()).toBe(requestId);
  await until(() => link.state.get().pairing?.stage === "approve", "approve again");

  expect(dials.count).toBe(0);
  environment.approve();
  await until(() => phase(link) === "sendable", "sendable");
  expect(link.state.get().pairing).toBeNull();
  expect(link.state.get().permissions).toEqual(granted);
  expect(dials.count).toBe(1);
}, 15000);

test("a rejected pairing surfaces as a handshake failure", async () => {
  installBrowser();
  const environment = await FakeEnvironment.create();
  const { link } = start(environment, environment.invite);
  await until(() => link.state.get().pairing?.stage === "identify", "identify");
  await link.pairing.proceed();
  await until(() => link.state.get().pairing?.stage === "request", "request");
  await link.pairing.proceed();
  await until(() => environment.pairingRequest !== null, "pairing request");
  environment.reject("expired");
  await until(() => phase(link) === "failed", "failure");
  expect(link.state.get().session).toMatchObject({
    phase: "failed",
    failure: { stage: "handshake", reason: "expired" },
  });
  expect(link.state.get().pairing).toMatchObject({ stage: "approve", waiting: false });
}, 15000);

test("one connection carries the list, two threads and an rpc", async () => {
  const { link, dials, environment } = await paired();
  const list = link.openList(projectId);
  const one = link.openThread(first);
  const two = link.openThread(second);
  await until(
    () => current(list.scope) && current(one.scope) && current(two.scope),
    "current feeds",
  );
  expect(list.reading.get()?.rows.map((row) => row.summary.title)).toEqual(["Second", "First"]);
  expect(one.scope.get().permissions).toEqual(granted);
  const rows = one.cache.get().rows;
  expect(rows[keyString({ objectType: "thread", id: first })]?.row?.objectType).toBe("thread");
  expect(rows[keyString({ objectType: "thread", id: second })]?.row?.objectType).toBe("thread");

  const receipt = await link.rpc("thread.rename", { threadId: first, title: "Renamed" });
  expect(receipt.kind).toBe("accepted");
  expect(environment.of("thread.rename").map((request) => request.payload)).toEqual([
    { threadId: first, title: "Renamed" },
  ]);
  expect(dials.count).toBe(1);
  expect(environment.of("subscription.openThread")).toHaveLength(2);
  expect(environment.of("subscription.openList")).toHaveLength(1);
}, 15000);

test("a dropped socket keeps cached feeds and resubscribes every feed from its cursor", async () => {
  const { link, environment } = await paired();
  const list = link.openList(projectId);
  const one = link.openThread(first);
  await until(() => current(list.scope) && current(one.scope), "current feeds");
  const cursors = one.cache.get().scopes;
  const listCursor = cursors[listKey]?.cursor;
  const threadCursor = cursors[threadKey(first)]?.cursor;
  expect(listCursor).toBeDefined();
  expect(threadCursor).toBeDefined();

  environment.down = true;
  environment.drop();
  await until(() => phase(link) === "failed" && link.state.get().reconnecting, "reconnecting");
  expect(one.scope.get().phase).toBe("stale");
  expect(list.scope.get().phase).toBe("stale");
  expect(list.reading.get()?.rows).toHaveLength(2);
  expect(one.cache.get().rows[keyString({ objectType: "thread", id: first })]).toBeDefined();

  const two = link.openThread(second);
  expect(two.scope.get().phase).not.toBe("current");

  const before = environment.requests.length;
  environment.down = false;
  link.retry();
  await until(
    () =>
      phase(link) === "sendable" && current(list.scope) && current(one.scope) && current(two.scope),
    "resubscribed feeds",
  );
  const reopened = environment.requests.slice(before);
  const threadOpen = reopened.find(
    (request) => request.method === "subscription.openThread" && request.payload.threadId === first,
  );
  const listOpen = reopened.find((request) => request.method === "subscription.openList");
  expect(threadOpen?.method === "subscription.openThread" && threadOpen.payload.after).toEqual(
    threadCursor ?? null,
  );
  expect(listOpen?.method === "subscription.openList" && listOpen.payload.after).toEqual(
    listCursor ?? null,
  );
  const secondOpen = reopened.find(
    (request) =>
      request.method === "subscription.openThread" && request.payload.threadId === second,
  );
  expect(secondOpen).toBeDefined();
  expect(link.state.get().reconnecting).toBe(false);
}, 15000);

test("input queued while offline is sent when the connection returns", async () => {
  const { link, environment } = await paired();
  environment.answers.set("input.send", () => ({
    kind: "accepted",
    result: {
      kind: "inputScheduled",
      messageId: "message-1",
      roundId: "round-1",
      attemptId: "attempt-1",
      deliveryId: "delivery-1",
    },
  }));
  environment.answers.set("thread.readHistory", () => ({
    kind: "rejected",
    failure: { kind: "notFound" },
  }));
  const one = link.openThread(first);
  await until(() => current(one.scope), "current thread");

  environment.down = true;
  environment.drop();
  await until(() => phase(link) === "failed", "offline");
  await link.sendInput(first, content);
  expect(one.inputs.get().pending.map((item) => [item.content.text, item.progress.kind])).toEqual([
    ["hello", "queued"],
  ]);
  expect(environment.of("input.send")).toHaveLength(0);

  environment.down = false;
  link.retry();
  await until(() => one.inputs.get().pending[0]?.progress.kind === "accepted", "accepted input");
  expect(environment.of("input.send").map((request) => request.payload)).toEqual([
    { threadId: first, content },
  ]);
}, 15000);

test("a changed environment identity is a failed route the link does not retry", async () => {
  const { link, environment } = await paired();
  await environment.rotate();
  environment.drop();
  await until(() => phase(link) === "failed", "dropped");
  link.retry();
  await until(() => {
    const session = link.state.get().session;
    return (
      session.phase === "failed" &&
      session.failure.stage === "route" &&
      session.failure.diagnostic !== undefined
    );
  }, "identity failure");
  expect(link.state.get().session).toMatchObject({
    phase: "failed",
    failure: {
      stage: "route",
      diagnostic: { detail: { stage: "environmentIdentity", reason: "pinnedKeyMismatch" } },
    },
  });
  expect(link.state.get().reconnecting).toBe(false);
}, 15000);

test("an environment on another major protocol version fails the version gate", async () => {
  const { link, environment } = await paired();
  environment.version = { major: 2, minor: 0 };
  environment.drop();
  await until(() => phase(link) === "failed", "dropped");
  link.retry();
  await until(() => {
    const session = link.state.get().session;
    return (
      session.phase === "failed" &&
      session.failure.stage === "route" &&
      session.failure.diagnostic !== undefined
    );
  }, "version failure");
  expect(link.state.get().session).toMatchObject({
    phase: "failed",
    failure: {
      stage: "route",
      diagnostic: {
        detail: {
          stage: "protocolVersion",
          localVersion: { major: 1, minor: 10 },
          remoteVersion: { major: 2, minor: 0 },
        },
      },
    },
  });
  expect(link.state.get().reconnecting).toBe(false);
}, 15000);

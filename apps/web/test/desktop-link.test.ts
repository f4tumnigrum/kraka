import { expect, test } from "bun:test";
import type { ThreadCache } from "@kraka/client-runtime";
import type { WorkBridge } from "@kraka/interface-core";
import {
  DESKTOP_WORK_LIMITS,
  RoundLiveFrameSchema,
  type DesktopWorkPush,
  type ProjectId,
  type ThreadId,
} from "@kraka/protocol";
import * as v from "valibot";
import { desktopLink, patchCache } from "../src/platform/live/desktop-link";
import { ListDouble, listCounts, listThread, sendable } from "./link-double";

type Sent = { readonly message: Record<string, unknown>; readonly bytes: Uint8Array | undefined };

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function bridge(answer: (message: Record<string, unknown>) => unknown = () => null) {
  const sent: Sent[] = [];
  let listener: ((message: unknown) => void) | null = null;
  const held: { release: () => void }[] = [];
  let holding = false;
  const work: WorkBridge = {
    request: async (message, bytes) => {
      const record = message as Record<string, unknown>;
      sent.push({ message: record, bytes });
      if (holding) await new Promise<void>((resolve) => held.push({ release: resolve }));
      const value = answer(record);
      return value instanceof Error
        ? { kind: "failed", failure: value.message }
        : { kind: "done", value };
    },
    onPush: (next) => {
      listener = next;
      return () => {
        listener = null;
      };
    },
  };
  return {
    work,
    sent,
    kinds: () => sent.map((each) => each.message["kind"]),
    push: (message: DesktopWorkPush | Record<string, unknown>) => listener?.(message),
    listening: () => listener !== null,
    hold: () => {
      holding = true;
    },
    release: () => {
      holding = false;
      for (const each of held.splice(0)) each.release();
    },
  };
}

function handles() {
  let next = 0;
  return (message: Record<string, unknown>): unknown => {
    switch (message["kind"]) {
      case "list.open":
      case "thread.open":
        next += 1;
        return { feed: `f${String(next)}` };
      case "git.watch":
        return { watch: "w1" };
      case "thread.older":
        return true;
      case "upload.begin":
        return { upload: "u1" };
      case "rpc":
        return { kind: "accepted", commandId: "c1", result: { kind: "actionAccepted" } };
      case "upload.finish":
        return {
          id: "att-1",
          reference: { kind: "file", id: "att-1", version: "1" },
          owner: { kind: "person", principalId: "owner" },
          target: { kind: "thread", threadId: "t1" },
          mediaType: "text/plain",
          byteLength: DESKTOP_WORK_LIMITS.chunkBytes * 2 + 5,
          digest: "0".repeat(64),
          version: "1",
          expiresAt: 10,
          claim: { kind: "available" },
        };
      default:
        return null;
    }
  };
}

const current = { phase: "current", permissions: ["thread.view"], problem: null } as const;

async function listCache(threads: readonly [string, string][]) {
  const list = new ListDouble("project" as ProjectId);
  const reading = await list.install([
    ...threads.flatMap(([id, title]) => listThread(id, title)),
    listCounts(threads.length),
  ]);
  return { cache: list.cache.get(), head: reading.head };
}

test("the link attaches at once and mirrors the main process's state without a pairing step", async () => {
  const fake = bridge();
  const link = desktopLink(fake.work);
  expect(fake.kinds()).toEqual(["attach"]);
  expect(link.state.get().session.phase).toBe("opening");
  fake.push({
    kind: "state",
    session: sendable(),
    environment: { id: "studio" },
    local: true,
    permissions: ["thread.view"],
    project: "project",
    reconnecting: false,
    start: null,
  });
  await settle();
  expect(link.state.get()).toMatchObject({
    session: { phase: "sendable" },
    environment: { id: "studio" },
    local: true,
    reconnecting: false,
    pairing: null,
    start: null,
  });
  expect(link.pairing.step.get()).toBeNull();
  expect(link.pairing.offer("kraka://pair")).toBe(false);
  fake.push({
    kind: "state",
    session: { generation: 2, phase: "failed", failure: { stage: "route", reason: "noResponse" } },
    environment: { id: "studio" },
    local: true,
    permissions: [],
    project: "project",
    reconnecting: true,
    start: { phase: "failed", detail: "kraka: the state directory is not private" },
  });
  fake.push({ kind: "state", session: "not checked", extra: true });
  await settle();
  expect(link.state.get()).toMatchObject({
    session: { phase: "failed" },
    reconnecting: true,
    start: { phase: "failed", detail: "kraka: the state directory is not private" },
  });
  fake.push({
    kind: "state",
    session: { generation: 3, phase: "failed", failure: { stage: "route", reason: "noResponse" } },
    environment: null,
    local: true,
    permissions: [],
    project: null,
    reconnecting: true,
    start: { phase: "starting" },
  });
  await settle();
  expect(link.state.get().start).toEqual({ phase: "starting", detail: null });
  link.retry();
  expect(fake.kinds().at(-1)).toBe("retry");
});

test("a list and two threads read from one mirrored cache, including pushes that beat their replies", async () => {
  const fake = bridge(handles());
  const link = desktopLink(fake.work);
  const { cache, head } = await listCache([
    ["t1", "First"],
    ["t2", "Second"],
  ]);
  fake.push({ kind: "cache.reset", revision: 3, cache });
  fake.hold();
  const list = link.openList("project" as ProjectId);
  fake.push({ kind: "feed.scope", feed: "f1", scope: current, installed: head, status: "current" });
  fake.push({ kind: "feed.earlier", feed: "f1", pages: [] });
  fake.release();
  await settle();
  await settle();
  expect(list.scope.get().phase).toBe("current");
  expect([...(list.reading.get()?.threadIds ?? [])] as string[]).toEqual(["t1", "t2"]);
  const first = link.openThread("t1" as ThreadId);
  const second = link.openThread("t2" as ThreadId);
  await settle();
  fake.push({ kind: "feed.scope", feed: "f2", scope: current, installed: null, status: "current" });
  fake.push({
    kind: "feed.inputs",
    feed: "f3",
    pending: [],
    returned: [{ revision: "r1", content: { text: "draft", references: [], attachments: [] } }],
  });
  await settle();
  expect(first.scope.get().phase).toBe("current");
  expect(second.scope.get().phase).toBe("opening");
  expect(second.inputs.get().returned).toEqual([
    { revision: "r1", content: { text: "draft", references: [], attachments: [] } },
  ]);
  expect(first.cache).toBe(second.cache);
  expect(first.cache.get()).toBe(cache);
  expect(fake.sent.map((each) => each.message)).toEqual([
    { kind: "attach" },
    { kind: "list.open", projectId: "project" },
    { kind: "thread.open", threadId: "t1" },
    { kind: "thread.open", threadId: "t2" },
  ]);
  expect(await second.older()).toBe(true);
  expect(fake.sent.at(-1)?.message).toEqual({ kind: "thread.older", feed: "f3" });
  first.close();
  first.close();
  expect(fake.sent.filter((each) => each.message["kind"] === "feed.close")).toHaveLength(1);
  fake.push({ kind: "feed.scope", feed: "f2", scope: current, installed: null, status: "gap" });
  await settle();
  expect(first.scope.get().phase).toBe("current");
});

test("cache deltas apply in order and a gap asks for a fresh snapshot", async () => {
  const fake = bridge();
  const link = desktopLink(fake.work);
  const base: ThreadCache = { ...(await listCache([["t1", "First"]])).cache };
  const feed = link.openThread("t1" as ThreadId);
  fake.push({
    kind: "cache.delta",
    revision: 1,
    changes: [{ op: "set", path: ["format"], value: 1 }],
  });
  await settle();
  expect(feed.cache.get().rows).toEqual({});
  fake.push({ kind: "cache.reset", revision: 1, cache: base });
  fake.push({
    kind: "cache.delta",
    revision: 2,
    changes: [{ op: "set", path: ["summaries", "t1"], value: { title: "Renamed" } }],
  });
  await settle();
  expect(feed.cache.get().summaries as unknown).toEqual({
    ...base.summaries,
    t1: { title: "Renamed" },
  });
  expect(base.summaries["t1"]).toBeUndefined();
  const attaches = fake.kinds().filter((kind) => kind === "attach").length;
  fake.push({ kind: "cache.delta", revision: 4, changes: [] });
  await settle();
  expect(fake.kinds().filter((kind) => kind === "attach").length).toBe(attaches + 1);
  fake.push({
    kind: "cache.delta",
    revision: 5,
    changes: [{ op: "unset", path: ["summaries", "t1"] }],
  });
  await settle();
  expect(feed.cache.get().summaries as unknown).toEqual({
    ...base.summaries,
    t1: { title: "Renamed" },
  });
});

test("patches copy only the path they change and never write prototype keys", () => {
  const base = {
    format: 1,
    rows: { a: { row: { n: 1 } }, b: { row: { n: 2 } } },
    scopes: {},
  } as unknown as ThreadCache;
  const next = patchCache(base, [
    { op: "set", path: ["rows", "a", "row", "n"], value: 9 },
    { op: "set", path: ["rows", "c"], value: { row: { n: 3 } } },
    { op: "unset", path: ["rows", "b"] },
    { op: "set", path: ["history", "h", "keys"], value: ["k"] },
  ]) as unknown as Record<string, Record<string, unknown>>;
  expect(next["rows"]).toEqual({ a: { row: { n: 9 } }, c: { row: { n: 3 } } });
  expect(next["history"]).toEqual({ h: { keys: ["k"] } });
  expect((base as unknown as Record<string, Record<string, unknown>>)["rows"]).toEqual({
    a: { row: { n: 1 } },
    b: { row: { n: 2 } },
  });
  expect(next["scopes"]).toBe(base.scopes as unknown as Record<string, unknown>);
});

test("rpc, input, secrets and uploads travel as validated requests and map failures to refusals", async () => {
  let fail = false;
  const answers = handles();
  const fake = bridge((message) => (fail ? Error("offline") : answers(message)));
  const link = desktopLink(fake.work);
  const receipt = await link.rpc("project.list", {});
  expect(receipt).toMatchObject({ kind: "accepted", result: { kind: "actionAccepted" } });
  expect(fake.sent.at(-1)?.message).toEqual({ kind: "rpc", method: "project.list", payload: {} });
  await link.sendInput("t1" as ThreadId, { text: "hi", references: [], attachments: [] });
  expect(fake.sent.at(-1)?.message).toEqual({
    kind: "input.send",
    threadId: "t1",
    content: { text: "hi", references: [], attachments: [] },
  });
  const bytes = new Uint8Array(DESKTOP_WORK_LIMITS.chunkBytes * 2 + 5).fill(7);
  const uploaded = await link.uploadAttachment({
    attachmentId: "att-1" as never,
    target: { kind: "thread", threadId: "t1" as ThreadId },
    mediaType: "text/plain",
    bytes,
  });
  expect(uploaded.byteLength).toBe(bytes.byteLength);
  const chunks = fake.sent.filter((each) => each.message["kind"] === "upload.chunk");
  expect(chunks.map((each) => each.bytes?.byteLength)).toEqual([
    DESKTOP_WORK_LIMITS.chunkBytes,
    DESKTOP_WORK_LIMITS.chunkBytes,
    5,
  ]);
  expect(chunks.map((each) => each.message["byteLength"])).toEqual([
    DESKTOP_WORK_LIMITS.chunkBytes,
    DESKTOP_WORK_LIMITS.chunkBytes,
    5,
  ]);
  expect(fake.kinds().slice(-5)).toEqual([
    "upload.begin",
    "upload.chunk",
    "upload.chunk",
    "upload.chunk",
    "upload.finish",
  ]);
  fail = true;
  await expect(link.rpc("project.list", {})).rejects.toMatchObject({
    name: "Refusal",
    key: "local.client.offline",
  });
  await expect(link.submitSecret({} as never, "secret")).rejects.toMatchObject({ name: "Refusal" });
});

test("live frames, notices and git status reach only their listeners", async () => {
  const fake = bridge(handles());
  const link = desktopLink(fake.work);
  const frames: unknown[] = [];
  const notices: unknown[] = [];
  const statuses: unknown[] = [];
  const stopLive = link.live((frame) => frames.push(frame));
  link.notices((notice) => notices.push(notice));
  const unwatch = link.watchGit(
    {
      target: { kind: "thread", threadId: "t1", directoryId: "d", generation: "1" },
      granularity: "branch",
    } as never,
    (status) => statuses.push(status),
    () => undefined,
  );
  await settle();
  const frame = v.parse(RoundLiveFrameSchema, {
    kind: "round.live",
    subscriptionId: "s",
    threadId: "t1",
    roundId: "r1",
    attemptId: "a1",
    itemId: "i1",
    role: "assistant",
    offset: 0,
    text: "Hel",
    final: false,
  });
  fake.push({ kind: "live", frame });
  fake.push({ kind: "live", frame: { ...frame, text: 7 } });
  fake.push({ kind: "notice", message: { kind: "transport.probe", serial: 1 } });
  await settle();
  expect(frames).toEqual([frame]);
  expect(notices).toHaveLength(1);
  stopLive();
  fake.push({ kind: "live", frame: { ...frame, offset: 3, text: "lo" } });
  expect(frames).toHaveLength(1);
  unwatch();
  expect(fake.sent.at(-1)?.message).toEqual({ kind: "git.unwatch", watch: "w1" });
  expect(statuses).toEqual([]);
});

test("closing the link detaches the window and silences it", async () => {
  const fake = bridge(handles());
  const link = desktopLink(fake.work);
  const frames: unknown[] = [];
  link.live((frame) => frames.push(frame));
  link.close();
  expect(fake.kinds().at(-1)).toBe("detach");
  expect(fake.listening()).toBe(false);
  await expect(link.rpc("project.list", {})).rejects.toMatchObject({
    key: "local.client.offline",
  });
  link.close();
  expect(fake.kinds().filter((kind) => kind === "detach")).toHaveLength(1);
});

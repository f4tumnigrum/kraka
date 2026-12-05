import { expect, test } from "bun:test";
import type { ListThread } from "@kraka/interface-core";
import {
  AttentionFactsSchema,
  EarlierSettledPageSchema,
  ProjectIdSchema,
  RequestResultSchema,
} from "@kraka/protocol";
import * as v from "valibot";
import { rejection } from "../../../tools/fixtures/shared/settled";
import { Store } from "../src/lib/store";
import { threadList } from "../src/platform/live/live-list";
import { LinkDouble, listCounts, listThread } from "./link-double";

type Change = Record<string, unknown>;

const result = (value: unknown) => v.parse(RequestResultSchema, value);

const plain = (value: unknown): unknown => value;

function thread(
  threadId: string,
  title: string,
  options: {
    readonly at?: number;
    readonly summary?: Change;
    readonly lifecycle?: Change;
    readonly facts?: Change;
  } = {},
): readonly unknown[] {
  return listThread(threadId, title, { at: options.at ?? 1_000 }).map((change) => {
    const held = change as Change & { kind: string };
    if (held.kind === "thread.summary") {
      const summary = held.summary as Change;
      return {
        ...held,
        summary: {
          ...summary,
          threadVersion: "1",
          ...options.summary,
          lifecycle: { ...(summary.lifecycle as Change), ...options.lifecycle },
        },
      };
    }
    if (held.kind === "attention.facts" && options.facts !== undefined) {
      const facts = held.facts as Change;
      return {
        ...held,
        facts: v.parse(AttentionFactsSchema, {
          ...facts,
          root: { ...(facts.root as Change), ...options.facts },
        }),
      };
    }
    return change;
  });
}

function counts(patch: Change): unknown {
  return {
    kind: "list.counts",
    counts: { ...((listCounts(0) as Change).counts as Change), ...patch },
  };
}

const working = {
  kind: "working",
  root: { sessionId: "s", id: "native", beganAt: 1 },
  receipt: null,
};

function round(quota: unknown): Change {
  return {
    rounds: [
      {
        changedAt: "5",
        round: { id: "round", attempt: { attemptId: "a", deliveryId: "d", phase: working } },
        quota,
        review: null,
      },
    ],
  };
}

const approval = {
  requests: [
    {
      openedAt: "4",
      request: {
        id: "permit",
        body: { kind: "approval", tool: "command", choices: [] },
        state: {
          kind: "open",
          route: {
            kind: "live",
            subject: "approval",
            sessionId: "s",
            requestId: "native-permit",
            fallback: { kind: "expire" },
          },
        },
      },
    },
  ],
};

function summaryOf(base: ListThread, patch: Change): unknown {
  return { ...base, ...patch };
}

function world(work: Change = {}): readonly unknown[] {
  return [
    ...thread("thread-work", "Working", { at: 3_000, facts: round(null), ...work }),
    ...thread("thread-limit", "Limited", { at: 2_000, facts: round({ resetAt: 9_000 }) }),
    ...thread("thread-ask", "Asking", { at: 1_000, facts: approval }),
    ...thread("thread-pin", "Pinned", {
      at: 500,
      lifecycle: {
        state: {
          kind: "active",
          pinnedAt: 400,
          pinPosition: null,
          manualPosition: null,
          snoozedUntil: null,
        },
      },
    }),
    counts({ active: 4, pinned: 1, settled: 30, archived: 2 }),
  ];
}

async function connected() {
  const link = new LinkDouble();
  const list = threadList(link);
  link.connect();
  await link.list(null).install(world());
  return { link, list };
}

function rowOf(list: ReturnType<typeof threadList>, id: string) {
  const row = list.state.get().rows.find((held) => held.summary.threadId === id);
  if (row === undefined) throw Error(`No row ${id}`);
  return row;
}

test("rows carry attention, the usage-limit marker, list order and counts", async () => {
  const { list } = await connected();
  const state = list.state.get();
  expect(state.link).toBe("current");
  expect(state.rows.map((row) => row.summary.threadId)).toEqual([
    "thread-pin",
    "thread-work",
    "thread-limit",
    "thread-ask",
  ]);
  expect(state.rows.map((row) => [row.state, row.needsHuman])).toEqual([
    ["ready", false],
    ["work", false],
    ["quota", true],
    ["approval", true],
  ]);
  expect(state.counts).toEqual({ active: 4, pinned: 1, snoozed: 0, settled: 30, archived: 2 });
  expect(rowOf(list, "thread-work").summary.threadVersion).toBe("1");
  expect(state.moreEarlier).toBe(true);
});

test("before and after a session the list is empty and actions are refused", async () => {
  const link = new LinkDouble();
  const list = threadList(link);
  expect(list.state.get()).toMatchObject({ link: "connecting", rows: [], earlier: [] });
  const offline = await rejection(list.readEarlier());
  expect(offline).toMatchObject({ name: "Refusal", key: "local.client.offline" });
  const fake = { threadId: "x", threadVersion: "1" } as ListThread;
  expect(await rejection(list.change(fake, { kind: "archive" }))).toMatchObject({
    key: "local.client.offline",
  });
  expect(await rejection(list.search("hello"))).toMatchObject({ key: "local.client.offline" });
  link.disconnect();
  expect(list.state.get().link).toBe("offline");
});

test("a device bound to a project lists and pages that project", async () => {
  const link = new LinkDouble();
  const list = threadList(link);
  const everything = link.list(null);
  link.connect({ project: v.parse(ProjectIdSchema, "project") });
  expect(everything.closed).toBe(1);
  const bound = link.list(v.parse(ProjectIdSchema, "project"));
  expect(bound.opened).toBe(1);
  await bound.install([...thread("thread-a", "A"), counts({ active: 1 })]);
  expect(list.state.get().rows.map((row) => row.summary.threadId)).toEqual(["thread-a"]);
  link.answer("thread.readPage", () =>
    result({
      kind: "threadPage",
      page: { verifiedAt: bound.reading.get()?.head, rows: [], next: null },
    }),
  );
  await list.readArchived();
  expect(link.callsOf("thread.readPage").map((call) => call.query)).toEqual([
    { kind: "archived", projectId: v.parse(ProjectIdSchema, "project") },
  ]);
  link.setState({ project: null });
  expect(bound.closed).toBe(1);
  expect(list.state.get().rows).toEqual([]);
});

test("earlier settled threads page in until the last page", async () => {
  const { link, list } = await connected();
  const double = link.list(null);
  const head = double.reading.get()?.head;
  const settledThread = (id: string, at: number) => ({
    ...(thread(id, id)[1] as { summary: Change }).summary,
    lifecycle: { archivedAt: null, state: { kind: "settled", at, reason: "idle" } },
  });
  const page = (threads: unknown[], next: unknown) =>
    v.parse(EarlierSettledPageSchema, {
      through: head,
      threads,
      counts: { active: 4, pinned: 1, snoozed: 0, settled: 30, archived: 2 },
      next,
    });
  double.pages.push(
    page([settledThread("old-1", 90), settledThread("old-2", 80)], {
      snapshot: head,
      settledAt: 80,
      threadId: "old-2",
    }),
    page([settledThread("old-3", 70)], null),
  );
  await list.readEarlier();
  expect(list.state.get().earlier.map((held) => held.threadId)).toEqual(["old-1", "old-2"]);
  expect(list.state.get().moreEarlier).toBe(true);
  await list.readEarlier();
  expect(list.state.get().earlier.map((held) => held.threadId)).toEqual([
    "old-1",
    "old-2",
    "old-3",
  ]);
  expect(list.state.get().moreEarlier).toBe(false);
});

test("archived threads are read page by page, newest archive first", async () => {
  const { link, list } = await connected();
  const archivedRow = (id: string, archivedAt: number) => ({
    summary: {
      ...(thread(id, id)[1] as { summary: Change }).summary,
      lifecycle: {
        archivedAt,
        state: {
          kind: "active",
          pinnedAt: null,
          pinPosition: null,
          manualPosition: null,
          snoozedUntil: null,
        },
      },
    },
    createdPosition: "1",
    lineage: null,
  });
  const head = link.list(null).reading.get()?.head;
  link.answer("thread.readPage", (payload) =>
    result({
      kind: "threadPage",
      page:
        payload.continuation === null
          ? { verifiedAt: head, rows: [archivedRow("gone-1", 10)], next: "more" }
          : { verifiedAt: head, rows: [archivedRow("gone-2", 20)], next: null },
    }),
  );
  const archived = await list.readArchived();
  expect(archived.map((held) => held.threadId)).toEqual(["gone-2", "gone-1"]);
  expect(link.callsOf("thread.readPage").map((call) => call.continuation)).toEqual([null, "more"]);
});

test("lifecycle changes send the thread version and show the returned summary at once", async () => {
  const { link, list } = await connected();
  const before = rowOf(list, "thread-ask").summary;
  link.answer("thread.changeLifecycle", () =>
    result({
      kind: "threadChanged",
      summary: summaryOf(before, {
        version: "2",
        threadVersion: "2",
        lifecycle: { ...before.lifecycle, archivedAt: 5_000 },
      }),
    }),
  );
  const pinned = rowOf(list, "thread-work").summary;
  link.answer("thread.changeLifecycle", () =>
    result({
      kind: "threadChanged",
      summary: summaryOf(pinned, {
        version: "2",
        threadVersion: "2",
        lifecycle: {
          archivedAt: null,
          state: {
            kind: "active",
            pinnedAt: 6_000,
            pinPosition: null,
            manualPosition: null,
            snoozedUntil: null,
          },
        },
      }),
    }),
  );
  link.reject("thread.changeLifecycle", {
    kind: "threadVersionConflict",
    threadId: "thread-limit",
    currentVersion: "9",
  } as never);
  await list.change(before, { kind: "archive" });
  expect(plain(link.callsOf("thread.changeLifecycle"))).toEqual([
    { threadId: "thread-ask", baseVersion: "1", change: { kind: "archive" } },
  ]);
  expect(list.state.get().rows.some((row) => row.summary.threadId === "thread-ask")).toBe(false);

  await list.change(pinned, { kind: "pin", position: null });
  expect(
    list.state
      .get()
      .rows.map((row) => row.summary.threadId)
      .slice(0, 2),
  ).toEqual(["thread-work", "thread-pin"]);
  expect(rowOf(list, "thread-work").summary.threadVersion).toBe("2");

  expect(
    await rejection(list.change(rowOf(list, "thread-limit").summary, { kind: "settle" })),
  ).toMatchObject({ key: "local.threads.conflict" });
  const { threadVersion: _, ...old } = rowOf(list, "thread-limit").summary;
  expect(await rejection(list.change(old, { kind: "settle" }))).toMatchObject({
    key: "local.client.daemon_too_old",
  });
});

test("renames trim the title, show it at once and refuse empty or unknown threads", async () => {
  const { link, list } = await connected();
  const target = rowOf(list, "thread-work").summary;
  link.answer("thread.rename", () =>
    result({ kind: "threadRenamed", threadId: "thread-work", version: "3" }),
  );
  link.reject("thread.rename", { kind: "notFound" });
  await list.rename(target, "  Renamed  ");
  expect(plain(link.callsOf("thread.rename"))).toEqual([
    { threadId: "thread-work", title: "Renamed" },
  ]);
  expect(rowOf(list, "thread-work").summary).toMatchObject({
    title: "Renamed",
    threadVersion: "3",
  });
  await link
    .list(null)
    .install(
      world({ summary: { version: "2", title: "Server title" } }).filter(
        (change) => (change as Change).kind !== "window.enter",
      ),
    );
  expect(rowOf(list, "thread-work").summary.title).toBe("Server title");
  expect(await rejection(list.rename(target, "   "))).toMatchObject({
    key: "err.proto.invalid_params",
    args: { path: "title" },
  });
  expect(await rejection(list.rename(target, "Again"))).toMatchObject({
    key: "local.client.scope_removed",
  });
});

test("removal drops the row and failures become refusals", async () => {
  const { link, list } = await connected();
  const target = rowOf(list, "thread-limit").summary;
  link.answer("thread.delete", () =>
    result({
      kind: "threadDeleted",
      threadId: "thread-limit",
      version: "2",
      deletedAt: 7_000,
      cancelledRounds: [],
      stoppingRounds: [],
      worktree: null,
    }),
  );
  link.fault("thread.delete");
  await list.remove(target);
  expect(plain(link.callsOf("thread.delete"))).toEqual([
    { threadId: "thread-limit", baseVersion: "1" },
  ]);
  expect(list.state.get().rows.some((row) => row.summary.threadId === "thread-limit")).toBe(false);
  expect(await rejection(list.remove(rowOf(list, "thread-ask").summary))).toMatchObject({
    key: "err.generic.final",
  });
});

test("search pages through hits and resolves threads from the list and settled pages", async () => {
  const { link, list } = await connected();
  const session = link.state.get().session;
  if (session.phase !== "sendable") throw Error("Expected a sendable session");
  const environmentId = session.authorization.environmentId;
  const snapshot = {
    environmentId,
    databaseGeneration: "db",
    visibilityGeneration: "owner",
    through: "10",
    startedAt: 1,
  };
  const hit = (threadId: string) => ({
    kind: "thread",
    environmentId,
    threadId,
    field: "title",
    quality: "substring",
    matched: "i",
  });
  link.answer("thread.search", (payload) =>
    result({
      kind: "threadSearch",
      page:
        payload.continuation === null
          ? { snapshot, hits: [hit("thread-ask")], coverage: "partial", checked: 1, next: "more" }
          : {
              snapshot,
              hits: [hit("thread-work"), hit("old-9")],
              coverage: "complete",
              checked: 2,
              next: null,
            },
    }),
  );
  const head = link.list(null).reading.get()?.head;
  link.answer("thread.readPage", () =>
    result({
      kind: "threadPage",
      page: {
        verifiedAt: head,
        rows: [
          {
            summary: {
              ...(thread("old-9", "Old", { at: 9_000 })[1] as { summary: Change }).summary,
              lifecycle: {
                archivedAt: null,
                state: { kind: "settled", at: 9_500, reason: "idle" },
              },
            },
            createdPosition: "1",
            lineage: null,
          },
        ],
        next: null,
      },
    }),
  );
  const found = await list.search("  i  ");
  expect(link.callsOf("thread.search")[0]).toEqual({
    query: { kind: "threads", text: "i" },
    continuation: null,
  });
  expect(found.complete).toBe(true);
  expect(found.threads.map((held) => held.threadId)).toEqual([
    "old-9",
    "thread-work",
    "thread-ask",
  ]);
  expect(link.callsOf("thread.readPage")[0]?.query).toEqual({ kind: "settled", projectId: null });
  expect(await list.search("   ")).toEqual({ threads: [], complete: true });
});

test("a device granted several projects lists, counts, pages and archives all of them", async () => {
  const link = new LinkDouble();
  const own = v.parse(ProjectIdSchema, "project");
  const other = v.parse(ProjectIdSchema, "project-b");
  const projects = new Store<readonly string[]>([], (flush) => flush());
  const list = threadList(link, projects);
  link.connect({ project: own });
  projects.set(["project", "project-b", "project"]);
  const first = link.list(own);
  const second = link.list(other);
  expect([first.opened, second.opened]).toEqual([1, 1]);
  await first.install([
    ...thread("thread-a", "A", { at: 1_000 }),
    counts({ active: 1, settled: 2 }),
  ]);
  expect(list.state.get().link).toBe("connecting");
  await second.install([
    ...thread("thread-b", "B", { at: 2_000 }),
    counts({ active: 1, archived: 3 }),
  ]);
  const state = list.state.get();
  expect(state.link).toBe("current");
  expect(state.rows.map((row) => row.summary.threadId)).toEqual(["thread-b", "thread-a"]);
  expect(state.counts).toEqual({ active: 2, pinned: 0, snoozed: 0, settled: 2, archived: 3 });
  expect(state.moreEarlier).toBe(true);
  const settled = (id: string, project: string) =>
    v.parse(EarlierSettledPageSchema, {
      through: first.reading.get()?.head,
      threads: [
        {
          ...(thread(id, id)[1] as { summary: Change }).summary,
          projectId: project,
          lifecycle: { archivedAt: null, state: { kind: "settled", at: 50, reason: "idle" } },
        },
      ],
      counts: { active: 1, pinned: 0, snoozed: 0, settled: 2, archived: 0 },
      next: null,
    });
  first.pages.push(settled("old-a", "project"));
  await list.readEarlier();
  expect(list.state.get().earlier.map((held) => held.threadId)).toEqual(["old-a"]);
  expect(list.state.get().moreEarlier).toBe(false);
  link.answer("thread.readPage", () =>
    result({
      kind: "threadPage",
      page: { verifiedAt: first.reading.get()?.head, rows: [], next: null },
    }),
  );
  await list.readArchived();
  expect(link.callsOf("thread.readPage").map((call) => call.query)).toEqual([
    { kind: "archived", projectId: own },
    { kind: "archived", projectId: other },
  ]);
  projects.set(["project"]);
  expect(second.closed).toBe(1);
  expect(list.state.get().rows.map((row) => row.summary.threadId)).toEqual(["thread-a"]);
  second.scope.set({ phase: "refused", permissions: [], problem: null });
  link.setState({ project: null });
  expect(first.closed).toBe(1);
  expect(link.list(null).opened).toBe(2);
});

test("a refused project leaves the rest of the list current", async () => {
  const link = new LinkDouble();
  const projects = new Store<readonly string[]>(["project", "project-b"], (flush) => flush());
  const list = threadList(link, projects);
  link.connect({ project: v.parse(ProjectIdSchema, "project") });
  await link
    .list(v.parse(ProjectIdSchema, "project"))
    .install([...thread("thread-a", "A"), counts({ active: 1 })]);
  link.list(v.parse(ProjectIdSchema, "project-b")).scope.set({
    phase: "refused",
    permissions: [],
    problem: null,
  });
  expect(list.state.get().link).toBe("current");
  expect(list.state.get().rows).toHaveLength(1);
});

test("the access facts choose the environment-wide list or one list per granted project", () => {
  const link = new LinkDouble();
  const own = v.parse(ProjectIdSchema, "project");
  const other = v.parse(ProjectIdSchema, "project-b");
  const scope = new Store<"environment" | "project">("environment", (flush) => flush());
  const projects = new Store<readonly string[]>(["project", "project-b"], (flush) => flush());
  threadList(link, projects, scope);
  link.connect({ project: own });
  const everything = link.list(null);
  expect([everything.opened, link.list(own).opened, link.list(other).opened]).toEqual([1, 0, 0]);
  scope.set("project");
  expect(everything.closed).toBe(1);
  expect([link.list(own).opened, link.list(other).opened]).toEqual([1, 1]);
  link.setState({ project: null });
  expect(link.list(own).closed).toBe(0);
  scope.set("environment");
  expect([link.list(own).closed, link.list(other).closed, everything.opened]).toEqual([1, 1, 2]);
});

test("while a list catches up with its next sync position it keeps showing the last rows", async () => {
  const { link, list } = await connected();
  const feed = link.list(null);
  const ids = () => list.state.get().rows.map((row) => row.summary.threadId);
  const before = ids();
  feed.reading.set(null);
  expect(ids()).toEqual(before);
  feed.scope.set({ phase: "refused", permissions: [], problem: null });
  expect(ids()).toEqual([]);
});

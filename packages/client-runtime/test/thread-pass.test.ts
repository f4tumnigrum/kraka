import { expect, test } from "bun:test";
import * as v from "valibot";
import {
  ObjectVersionSchema,
  TextReturnedEventSchema,
  SyncCursorSchema,
  HistoryPageSchema,
  TimelineItemIdSchema,
  ThreadIdSchema,
  ToolActivityHistoryItemSchema,
  keyString,
  WorkRelationshipSchema,
  HistoryCoverageSchema,
  ControlMessageSchema,
  SubscriptionPageSchema,
  type SyncCursor,
} from "@kraka/protocol";
import { fixtureSession } from "../../../tools/fixtures/shared/flow-session";
import { ThreadInstallation } from "../src/thread-installation";
import {
  childOverviewsOf,
  descendantRequestsOf,
  emptyThreadCache,
  installHistoryPage,
  installThreadPass,
  relationshipCoverage,
  scopeKey,
  threadContextOf,
  type ThreadCacheStore,
} from "../src/thread-pass";

const head = (through: string) =>
  v.parse(SyncCursorSchema, {
    environmentId: "studio",
    databaseGeneration: "db",
    visibilityGeneration: "owner",
    scope: { kind: "thread", threadId: "t" },
    shapeVersion: 1,
    through,
  });
const thread = (title: string, version = "1") => ({
  kind: "object.replace",
  object: {
    objectType: "thread",
    value: { id: "t", projectId: "p", worktreeId: null, title, lineage: { kind: "root" }, version },
  },
});
const key = { id: "t", objectType: "thread" };
function fixture() {
  let cache = emptyThreadCache();
  const acks: string[] = [];
  const store: ThreadCacheStore = {
    async transact(edit) {
      const { next, result } = edit(cache);
      cache = next;
      return result;
    },
  };
  return {
    read: () => cache,
    store,
    acks,
    open(
      after: string | null,
      extras: { staged?: () => Promise<void>; store?: ThreadCacheStore; recheck?: string[] } = {},
    ) {
      const session = fixtureSession("desktop", "epoch");
      const req = session.request("subscription.openThread", {
        threadId: "t",
        streamId: 1,
        subscriptionId: "s",
        after: after === null ? null : head(after),
        knownWindow: [],
        recheckTodos: extras.recheck ?? [],
      });
      if (req.method !== "subscription.openThread") throw Error("Expected open");
      const sub = new ThreadInstallation(req, {
        store: extras.store ?? store,
        ack: (a) => acks.push(a.method),
        ...(extras.staged ? { pageStaged: extras.staged } : {}),
      });
      const frame = (message: unknown, streamId = 0) =>
        sub.frame({ epoch: "epoch", streamId, message });
      const receipt = () =>
        frame({
          kind: "accepted",
          commandId: req.commandId,
          result: { kind: "subscriptionOpened", subscriptionId: "s", streamId: 1 },
        });
      function pass(through: string, changes: unknown[], passId = "p") {
        const cursor = head(through);
        frame({
          kind: "subscription.begin",
          subscriptionId: "s",
          passId,
          base: after === null ? null : head(after),
          through: cursor,
          mode: after === null ? "replace" : "merge",
        });
        const page = (cs = changes) =>
          frame(
            {
              kind: "subscription.page",
              subscriptionId: "s",
              passId,
              through: cursor,
              pageNumber: 0,
              pageCount: 1,
              changes: cs,
            },
            1,
          );
        const seal = () =>
          frame({ kind: "subscription.seal", subscriptionId: "s", passId, cursor, pages: 1 });
        return { page, seal };
      }
      return { sub, receipt, pass };
    },
  };
}
test("identical pages are idempotent and early data waits for the receipt and staged write", async () => {
  const f = fixture(),
    hold = Promise.withResolvers<void>(),
    s = f.open(null, { staged: () => hold.promise });
  const p = s.pass("0", [thread("zero"), { kind: "window.enter", key }]);
  p.page();
  p.page();
  p.seal();
  expect(f.acks).toEqual([]);
  s.receipt();
  expect(f.read().scopes).toEqual({});
  hold.resolve();
  await s.sub.settled;
  expect(f.read().scopes[scopeKey(head("0"))]?.cursor).toEqual(head("0"));
  expect(f.acks).toEqual(["subscription.pageSaved", "subscription.installed"]);
});
test("conflicting repeats, unknown changes and missing todo reconciliation preserve the old cursor", async () => {
  const f = fixture(),
    initial = f.open(null);
  initial.receipt();
  const a = initial.pass("1", [thread("first")]);
  a.page();
  a.seal();
  await initial.sub.settled;
  for (const issue of ["peer", "unknown", "todo", "missing"]) {
    const s = f.open("1", issue === "todo" ? { recheck: ["r"] } : {});
    s.receipt();
    const p = s.pass("2", [thread("next", "2")]);
    if (issue !== "missing") p.page(issue === "unknown" ? [{ kind: "future" }] : undefined);
    if (issue === "peer") p.page([thread("other", "2")]);
    p.seal();
    await s.sub.settled;
    expect(s.sub.state.status).toBe("gap");
    expect(f.read().scopes[scopeKey(head("1"))]?.cursor).toEqual(head("1"));
  }
  expect(f.acks.filter((a) => a === "subscription.installed")).toHaveLength(1);
});
test("departures retain the object, deletions keep a tombstone, and an old writer loses the base comparison", async () => {
  const f = fixture();
  async function apply(after: string | null, h: string, cs: unknown[]) {
    const s = f.open(after);
    s.receipt();
    const p = s.pass(h, cs);
    p.page();
    p.seal();
    await s.sub.settled;
    return s;
  }
  await apply(null, "1", [thread("old"), { kind: "window.enter", key }]);
  await apply("1", "2", [{ kind: "window.leave", key }]);
  expect(String(f.read().rows['["thread","t"]']?.row?.value.id)).toBe("t");
  expect(f.read().scopes[scopeKey(head("1"))]?.members).toEqual({});
  const late = await apply("1", "5", [thread("late", "5")]);
  expect(late.sub.state.status).toBe("gap");
  await apply("2", "3", [{ kind: "object.remove", key, version: "10" }]);
  await apply("3", "4", [thread("stale", "9")]);
  expect(f.read().rows['["thread","t"]']).toEqual({
    row: null,
    version: v.parse(ObjectVersionSchema, "10"),
  });
});
test("one returned text retains its input identity and coverage when resumed or interrupted", async () => {
  const f = fixture(),
    ret = {
      kind: "handoff.textReturned",
      version: "1",
      result: {
        kind: "textReturned",
        transferId: "transfer",
        source: { environmentId: "studio", threadId: "child", roundId: "r" },
        target: { environmentId: "studio", threadId: "t" },
        text: "saved return",
        history: { coverage: "complete", omittedItems: 3, missingSources: [] },
        input: { messageId: "m", roundId: "r2", attemptId: "a", deliveryId: "d" },
      },
    };
  for (const [after, to] of [
    [null, "1"],
    ["1", "2"],
  ] as const) {
    const s = f.open(after);
    s.receipt();
    const p = s.pass(to, [ret]);
    p.page();
    p.seal();
    await s.sub.settled;
  }
  expect(Object.values(f.read().returns)).toEqual([v.parse(TextReturnedEventSchema, ret)]);
  for (const coverage of [
    ret.result.history,
    {
      coverage: "partial",
      omittedItems: 2,
      missingSources: [{ kind: "missingThread", environmentId: "studio", threadId: "missing" }],
    },
    undefined,
  ]) {
    const relation = v.parse(WorkRelationshipSchema, {
      kind: "providerHandoff",
      threadId: "t",
      sourceSessionId: "s",
      targetSessionId: null,
      messageIds: [],
      ...(coverage ? { history: coverage } : {}),
    });
    if (relation.kind !== "providerHandoff") throw Error("Expected handoff");
    expect(relationshipCoverage(relation)).toEqual(
      v.parse(HistoryCoverageSchema, coverage ?? { coverage: "unknown", omittedItems: null }),
    );
  }
  const before = f.read();
  const s = f.open("2", {
    store: {
      async transact(edit) {
        edit(before);
        throw Error("Interrupted before commit");
      },
    },
  });
  s.receipt();
  const p = s.pass("3", [thread("new")]);
  p.page();
  p.seal();
  await s.sub.settled;
  expect(f.read()).toEqual(before);
  expect(f.acks.at(-1)).toBe("subscription.gap");
});

test("a late history page cannot replace a newer timeline version or merge a reused native call across sources", async () => {
  const f = fixture(),
    threadId = v.parse(ThreadIdSchema, "t"),
    otherThreadId = v.parse(ThreadIdSchema, "other-thread"),
    itemId = v.parse(TimelineItemIdSchema, "activity"),
    item = (sourceThreadId: string, version: string, phase: "started" | "ended") =>
      v.parse(ToolActivityHistoryItemSchema, {
        kind: "toolActivity",
        id: itemId,
        threadId: sourceThreadId,
        source: {
          instanceId: "codex",
          nativeSessionId: "session",
          epoch: 1,
          eventId: "event-1",
          sourceId: "native-item",
          callId: "native-call",
        },
        assignment: { kind: "session" },
        phase,
        inputSummary: "command",
        outputSummary: phase === "ended" ? "complete" : null,
        createdAt: 10,
        createdPosition: "9",
        version,
      });
  const ended = { objectType: "timelineItem" as const, value: item("t", "2", "ended") },
    otherSource = {
      objectType: "timelineItem" as const,
      value: item(otherThreadId, "1", "started"),
    };
  await f.store.transact((cache) => ({
    next: {
      ...cache,
      rows: {
        ...cache.rows,
        [keyString({ objectType: "timelineItem", threadId, id: itemId })]: {
          version: v.parse(ObjectVersionSchema, "2"),
          row: ended,
        },
        [keyString({ objectType: "timelineItem", threadId: otherThreadId, id: itemId })]: {
          version: v.parse(ObjectVersionSchema, "1"),
          row: otherSource,
        },
      },
    },
    result: undefined,
  }));
  const page = v.parse(HistoryPageSchema, {
    kind: "history.page",
    threadId,
    anchor: "anchor",
    verifiedAt: head("3"),
    pageNumber: 0,
    pageCount: 1,
    rows: [{ objectType: "timelineItem", value: item("t", "1", "started") }],
    olderAnchor: null,
  });
  await installHistoryPage(f.store, page, {
    head: head("1"),
    threadId,
    anchor: null,
    timelineItems: true,
    allows: () => true,
  });
  const saved = f.read().rows[keyString({ objectType: "timelineItem", threadId, id: itemId })];
  expect(String(saved?.version)).toBe("2");
  expect(saved?.row).toEqual(ended);
  expect(
    f.read().rows[keyString({ objectType: "timelineItem", threadId: otherThreadId, id: itemId })]
      ?.row,
  ).toEqual(otherSource);
});

test("child overviews and descendant requests follow their versions and start over on a replacing pass", async () => {
  const f = fixture();
  const overview = (taskId: string, version: string, createdPosition: string, title = taskId) => ({
    kind: "child.overview",
    overview: {
      taskId,
      parentThreadId: "t",
      parentRoundId: "round",
      childThreadId: `thread-${taskId}`,
      title,
      instruction: "Do the work",
      state: { kind: "working" },
      activity: { kind: "working", roundId: "child-round" },
      instanceId: "codex",
      model: { id: "model", options: {} },
      effectiveMode: "edits",
      checkout: "shared",
      startedAt: 1,
      endedAt: null,
      deletedAt: null,
      createdPosition,
      version,
    },
  });
  const held = (id: string, version: string, open: boolean, title = "Child", owner = "t") => ({
    kind: "descendant.request",
    request: {
      ancestorThreadId: owner,
      childTaskId: "a",
      threadId: "thread-a",
      title,
      answerable: true,
      request: {
        id,
        threadId: "thread-a",
        roundId: "child-round",
        body: { kind: "secret", slot: "token" },
        state: open
          ? {
              kind: "open",
              route: {
                kind: "live",
                subject: "secret",
                sessionId: "native",
                requestId: `native-${id}`,
                fallback: { kind: "expire" },
              },
            }
          : { kind: "expired", reason: "settled" },
        version,
      },
    },
  });
  const install = (
    base: SyncCursor | null,
    through: string,
    merge: boolean,
    changes: unknown[],
  ) => {
    const cursor = head(through);
    const begin = v.parse(ControlMessageSchema, {
      kind: "subscription.begin",
      subscriptionId: "s",
      passId: `pass-${through}-${merge}`,
      base: merge ? base : null,
      through: cursor,
      mode: merge ? "merge" : "replace",
    });
    if (begin.kind !== "subscription.begin") throw Error("Expected begin");
    const page = v.parse(SubscriptionPageSchema, {
      kind: "subscription.page",
      subscriptionId: "s",
      passId: begin.passId,
      through: cursor,
      pageNumber: 0,
      pageCount: 1,
      changes,
    });
    return installThreadPass(f.store, base, { begin, recheck: new Set(), pages: [page] });
  };
  const titles = () => childOverviewsOf(f.read(), "studio", "t").map((item) => item.title);
  const requests = () =>
    descendantRequestsOf(f.read(), "studio", "t").map((item) => [
      item.request.id,
      item.request.version,
      item.title,
    ]);

  expect(
    await install(null, "5", false, [
      thread("zero"),
      { kind: "window.enter", key },
      overview("b", "5", "4"),
      overview("a", "3", "2"),
      held("one", "1", true),
      held("two", "1", true),
    ]),
  ).toBe("installed");
  expect(titles()).toEqual(["a", "b"]);
  expect(requests()).toEqual([
    ["one", "1", "Child"],
    ["two", "1", "Child"],
  ]);
  expect(childOverviewsOf(f.read(), "studio", "other")).toEqual([]);
  expect(childOverviewsOf(f.read(), "elsewhere", "t")).toEqual([]);
  expect(descendantRequestsOf(f.read(), "studio", "t-child")).toEqual([]);

  expect(
    await install(head("5"), "8", true, [
      overview("a", "7", "2", "renamed"),
      overview("b", "4", "4", "stale"),
      overview("c", "8", "6"),
      held("one", "2", false),
      held("two", "1", true, "Renamed child"),
      held("three", "1", false),
    ]),
  ).toBe("installed");
  expect(titles()).toEqual(["renamed", "b", "c"]);
  expect(requests()).toEqual([["two", "1", "Renamed child"]]);

  let refused: unknown = null;
  await install(head("8"), "9", true, [held("four", "1", true, "Child", "another")]).catch(
    (error) => {
      refused = error;
    },
  );
  expect(String(refused)).toContain("Descendant request outside ancestor");
  expect(requests()).toEqual([["two", "1", "Renamed child"]]);

  expect(
    await install(head("8"), "9", false, [
      thread("zero"),
      { kind: "window.enter", key },
      overview("c", "8", "6"),
    ]),
  ).toBe("installed");
  expect(titles()).toEqual(["c"]);
  expect(requests()).toEqual([]);
});

test("a thread's context state follows its version and starts over on a replacing pass", async () => {
  const f = fixture();
  const context = (version: string, usedTokens: number | null, owner = "t") => ({
    kind: "thread.context",
    context: {
      threadId: owner,
      instanceId: "claude",
      model: "claude-sonnet-4-6",
      usedTokens,
      windowTokens: 200000,
      windowSource: "reported",
      autoCompactAt: null,
      observedAt: 10,
      version,
    },
  });
  const install = (
    base: SyncCursor | null,
    through: string,
    merge: boolean,
    changes: unknown[],
  ) => {
    const cursor = head(through);
    const begin = v.parse(ControlMessageSchema, {
      kind: "subscription.begin",
      subscriptionId: "s",
      passId: `pass-${through}-${merge}`,
      base: merge ? base : null,
      through: cursor,
      mode: merge ? "merge" : "replace",
    });
    if (begin.kind !== "subscription.begin") throw Error("Expected begin");
    const page = v.parse(SubscriptionPageSchema, {
      kind: "subscription.page",
      subscriptionId: "s",
      passId: begin.passId,
      through: cursor,
      pageNumber: 0,
      pageCount: 1,
      changes,
    });
    return installThreadPass(f.store, base, { begin, recheck: new Set(), pages: [page] });
  };
  const used = () => threadContextOf(f.read(), "studio", "t")?.usedTokens;
  const opening = [thread("zero"), { kind: "window.enter", key }];

  expect(threadContextOf(f.read(), "studio", "t")).toBeNull();
  expect(await install(null, "5", false, [...opening, context("2", 1200)])).toBe("installed");
  expect(used()).toBe(1200);
  expect(threadContextOf(f.read(), "studio", "other")).toBeNull();
  expect(threadContextOf(f.read(), "elsewhere", "t")).toBeNull();

  expect(await install(head("5"), "6", true, [context("3", 4800), context("1", 7)])).toBe(
    "installed",
  );
  expect(used()).toBe(4800);
  expect(await install(head("6"), "7", true, [context("4", null)])).toBe("installed");
  expect(used()).toBeNull();
  expect(threadContextOf(f.read(), "studio", "t")?.version).toBe(v.parse(ObjectVersionSchema, "4"));

  let refused: unknown = null;
  await install(head("7"), "8", true, [context("5", 1, "another")]).catch((error) => {
    refused = error;
  });
  expect(String(refused)).toContain("Context state outside thread");
  expect(threadContextOf(f.read(), "studio", "t")?.version).toBe(v.parse(ObjectVersionSchema, "4"));

  expect(await install(head("7"), "8", false, opening)).toBe("installed");
  expect(threadContextOf(f.read(), "studio", "t")).toBeNull();
});

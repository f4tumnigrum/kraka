import { expect, test } from "bun:test";
import {
  EnvironmentIdSchema,
  HistoryAnchorIdSchema,
  SearchLocatorSchema,
  SearchPageSchema,
  SyncCursorSchema,
  TimelineItemSchema,
  type SearchPage,
} from "@kraka/protocol";
import * as v from "valibot";
import {
  SearchProgress,
  cachedSearchItem,
  formatSearchLocator,
  parseSearchLocator,
} from "../src/thread-search";
import { emptyThreadCache } from "../src/thread-pass";

const one = v.parse(EnvironmentIdSchema, "environment-one"),
  two = v.parse(EnvironmentIdSchema, "environment-two");
function page(
  environmentId: string,
  threads: string[],
  next: string | null,
  through = "9",
): SearchPage {
  return v.parse(SearchPageSchema, {
    snapshot: {
      environmentId,
      databaseGeneration: "generation",
      visibilityGeneration: "visible",
      through,
      startedAt: 1,
    },
    hits: threads.map((threadId) => ({
      kind: "thread",
      environmentId,
      threadId,
      field: "title",
      quality: "substring",
      matched: threadId,
    })),
    coverage: next === null ? "complete" : "partial",
    checked: threads.length,
    next,
  });
}
const ids = (progress: SearchProgress) =>
  progress.hits().map((hit): string => (hit.kind === "thread" ? hit.threadId : ""));

test("a query is complete only when every requested environment reached its end", () => {
  const progress = new SearchProgress([one, two]);
  expect(progress.coverage).toBe("partial");
  progress.page(one, page(one, ["a"], null));
  // The second environment answered nothing yet, so an empty result is still partial.
  expect(progress.coverage).toBe("partial");
  progress.page(two, page(two, [], "token-1"));
  expect(progress.coverage).toBe("partial");
  expect(progress.continuation(two)).toEqual({ continuation: "token-1" });
  progress.disconnected(two);
  expect(progress.coverage).toBe("partial");
  expect(progress.environments().find((state) => state.environmentId === two)).toMatchObject({
    status: "disconnected",
    next: "token-1",
  });
  progress.reconnected(two);
  progress.page(two, page(two, ["b"], null));
  expect(progress.coverage).toBe("complete");
  expect(ids(progress)).toEqual(["a", "b"]);
  expect(progress.continuation(one)).toBeNull();
  expect(() => progress.page(one, page(one, ["c"], null))).toThrow();
});

test("a page from another snapshot is refused and an expired read restarts explicitly", () => {
  const progress = new SearchProgress([one]);
  progress.page(one, page(one, ["a"], "token-1"));
  expect(() => progress.page(one, page(one, ["b"], null, "12"))).toThrow(
    "Search page does not continue this query",
  );
  expect(() => progress.page(one, page(two, ["b"], null))).toThrow();
  progress.expired(one);
  expect(progress.coverage).toBe("partial");
  expect(progress.continuation(one)).toBeNull();
  progress.restart(one);
  expect(ids(progress)).toEqual([]);
  progress.page(one, page(one, ["b"], null, "12"));
  expect(progress.coverage).toBe("complete");
  expect(ids(progress)).toEqual(["b"]);
});

test("a saved hit round-trips and an old cached item stays unverified until its page is reread", () => {
  const locator = v.parse(SearchLocatorSchema, {
    environmentId: one,
    viewingThreadId: "thread",
    sourceThreadId: "parent thread/需",
    kind: "timelineItem",
    itemId: "item",
    createdPosition: "4",
    observedVersion: "1",
    anchor: null,
  });
  const token = formatSearchLocator(locator);
  expect(parseSearchLocator(token)).toEqual(locator);
  for (const bad of [token + "x", token.replace("kraka-hit:", ""), "kraka-hit:%7B%7D"])
    expect(() => parseSearchLocator(bad)).toThrow("Invalid search hit");
  const head = (through: string) =>
    v.parse(SyncCursorSchema, {
      environmentId: one,
      databaseGeneration: "generation",
      visibilityGeneration: "visible",
      scope: { kind: "thread", threadId: locator.viewingThreadId },
      shapeVersion: 4,
      through,
    });
  const key = JSON.stringify(["timelineItem", locator.sourceThreadId, locator.itemId]);
  const cache = emptyThreadCache();
  expect(cachedSearchItem(cache, locator, head("9"))).toBeNull();
  cache.rows[key] = {
    version: locator.observedVersion,
    row: {
      objectType: "timelineItem",
      value: v.parse(TimelineItemSchema, {
        kind: "toolActivity",
        id: locator.itemId,
        threadId: locator.sourceThreadId,
        source: {
          instanceId: "instance",
          nativeSessionId: "session",
          epoch: 1,
          eventId: "event",
          sourceId: "source",
          callId: "call",
        },
        assignment: { kind: "session" },
        phase: "started",
        inputSummary: null,
        outputSummary: null,
        createdAt: 1,
        createdPosition: locator.createdPosition,
        version: locator.observedVersion,
      }),
    },
  };
  cache.history[JSON.stringify("anchor")] = {
    threadId: locator.viewingThreadId,
    anchor: v.parse(HistoryAnchorIdSchema, "anchor"),
    verifiedAt: head("5"),
    olderAnchor: null,
    keys: [key],
    timelineItems: true,
  };
  // The recent window moved on to 9. That does not certify the page verified at 5.
  expect(cachedSearchItem(cache, locator, head("9"))).toMatchObject({ verified: false });
  expect(cachedSearchItem(cache, locator, head("5"))).toMatchObject({ verified: true });
  expect(cachedSearchItem(cache, { ...locator, kind: "plan" }, head("5"))).toBeNull();
});

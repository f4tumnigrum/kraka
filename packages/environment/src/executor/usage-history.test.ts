import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import * as v from "valibot";
import {
  ExecutorInstanceIdSchema,
  NativeSessionIdSchema,
  ObjectVersionSchema,
  RoundIdSchema,
  ThreadIdSchema,
  UsageHistorySchema,
  type UsageBucket,
} from "@kraka/protocol";
import { AccountUsageStore, accountUsageTables, type PriceTable } from "./account-usage";
import { aggregateUsage, usageBucketStarts } from "./usage-history";

const at = (iso: string) => Date.parse(iso);
const HOUR = 3_600_000;
const starts = (from: string, to: string, grain: "hour" | "day", timeZone: string) => {
  const window = usageBucketStarts({ from: at(from), to: at(to), grain, timeZone });
  if (window.kind !== "starts") throw Error(window.kind);
  return window.starts.map((start) => new Date(start).toISOString());
};

test("day buckets begin at local midnight on both sides of a clock change", () => {
  expect(starts("2026-10-31T15:00:00Z", "2026-11-03T05:00:00Z", "day", "America/New_York")).toEqual(
    ["2026-10-31T04:00:00.000Z", "2026-11-01T04:00:00.000Z", "2026-11-02T05:00:00.000Z"],
  );
  expect(starts("2026-03-07T05:00:00Z", "2026-03-10T03:59:59Z", "day", "America/New_York")).toEqual(
    ["2026-03-07T05:00:00.000Z", "2026-03-08T05:00:00.000Z", "2026-03-09T04:00:00.000Z"],
  );
  expect(
    starts("2026-03-07T05:00:00Z", "2026-03-10T04:00:01Z", "day", "America/New_York"),
  ).toHaveLength(4);
  expect(starts("2026-06-01T00:00:00Z", "2026-06-02T00:00:00Z", "day", "UTC")).toEqual([
    "2026-06-01T00:00:00.000Z",
  ]);
  expect(starts("2026-06-01T10:00:00Z", "2026-06-01T10:00:01Z", "day", "Asia/Tokyo")).toEqual([
    "2026-05-31T15:00:00.000Z",
  ]);
  for (const zone of [
    "America/Santiago",
    "America/Havana",
    "Asia/Beirut",
    "Australia/Lord_Howe",
    "Africa/Cairo",
  ]) {
    const window = usageBucketStarts({
      from: at("2026-01-01T12:00:00Z"),
      to: at("2026-04-02T12:00:00Z"),
      grain: "day",
      timeZone: zone,
    });
    const later = usageBucketStarts({
      from: at("2026-08-15T12:00:00Z"),
      to: at("2026-11-14T12:00:00Z"),
      grain: "day",
      timeZone: zone,
    });
    for (const half of [window, later]) {
      if (half.kind !== "starts") throw Error(zone + " " + half.kind);
      const days = half.starts.map((start) =>
        new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(start),
      );
      expect(new Set(days).size).toBe(days.length);
      expect(half.starts.every((start, i) => i === 0 || start > (half.starts[i - 1] ?? 0))).toBe(
        true,
      );
      for (const [i, start] of half.starts.entries()) {
        const before = new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(start - 1);
        expect(before).not.toBe(days[i]);
        const length = (half.starts[i + 1] ?? start + 24 * HOUR) - start;
        expect(length).toBeGreaterThanOrEqual(23 * HOUR);
        expect(length).toBeLessThanOrEqual(25 * HOUR);
      }
    }
  }
}, 15000);

test("hour buckets begin on the local hour, and a window has at most 48 hours or 92 days", () => {
  expect(starts("2026-01-01T00:10:00Z", "2026-01-01T02:00:00Z", "hour", "Asia/Kolkata")).toEqual([
    "2025-12-31T23:30:00.000Z",
    "2026-01-01T00:30:00.000Z",
    "2026-01-01T01:30:00.000Z",
  ]);
  expect(
    starts("2026-11-01T04:30:00Z", "2026-11-01T07:30:00Z", "hour", "America/New_York"),
  ).toEqual([
    "2026-11-01T04:00:00.000Z",
    "2026-11-01T05:00:00.000Z",
    "2026-11-01T06:00:00.000Z",
    "2026-11-01T07:00:00.000Z",
  ]);
  const ask = (from: string, to: string, grain: "hour" | "day", timeZone = "UTC") =>
    usageBucketStarts({ from: at(from), to: at(to), grain, timeZone });
  expect(ask("2026-01-01T00:00:00Z", "2026-01-03T00:00:00Z", "hour")).toMatchObject({
    kind: "starts",
    starts: { length: 48 },
  });
  expect(ask("2026-01-01T00:00:00Z", "2026-01-03T00:00:01Z", "hour")).toEqual({
    kind: "tooWide",
    maxBuckets: 48,
  });
  expect(ask("2026-01-01T00:00:00Z", "2026-04-03T00:00:00Z", "day")).toMatchObject({
    kind: "starts",
    starts: { length: 92 },
  });
  expect(ask("2026-01-01T00:00:00Z", "2026-04-03T00:00:01Z", "day")).toEqual({
    kind: "tooWide",
    maxBuckets: 92,
  });
  expect(ask("2020-01-01T00:00:00Z", "2026-01-01T00:00:00Z", "day")).toEqual({
    kind: "tooWide",
    maxBuckets: 92,
  });
  expect(ask("2026-01-02T00:00:00Z", "2026-01-02T00:00:00Z", "day")).toEqual({ kind: "invalid" });
  expect(ask("2026-01-02T00:00:00Z", "2026-01-01T00:00:00Z", "hour")).toEqual({ kind: "invalid" });
  expect(ask("2026-01-01T00:00:00Z", "2026-01-02T00:00:00Z", "day", "Mars/Olympus")).toEqual({
    kind: "invalid",
  });
}, 5000);

const version = v.parse(ObjectVersionSchema, "7");
const id = {
  thread: (name: string) => v.parse(ThreadIdSchema, name),
  instance: (name: string) => v.parse(ExecutorInstanceIdSchema, name),
  round: (name: string) => v.parse(RoundIdSchema, name),
};
function open() {
  const db = new Database(":memory:", { strict: true });
  db.exec(accountUsageTables);
  const store = new AccountUsageStore(db);
  let serial = 0;
  const record = (
    thread: string,
    instance: string,
    scope: "round" | "step" | "session",
    round: string,
    observedAt: string,
    more: {
      model?: string;
      counters?: Partial<UsageBucket["counters"]>;
      amount?: number;
      currency?: string;
      priceSource?: "reported" | "providerEstimated";
    } = {},
  ) => {
    const sourceId = "source-" + ++serial;
    store.recordUsage({
      instanceId: id.instance(instance),
      threadId: id.thread(thread),
      nativeSessionId: v.parse(NativeSessionIdSchema, "session-" + thread),
      sourceId,
      scope:
        scope === "session"
          ? { kind: "session" }
          : scope === "round"
            ? { kind: "round", roundId: id.round(round) }
            : { kind: "step", roundId: id.round(round), stepId: sourceId },
      model: more.model ?? "model-a",
      observedAt: at(observedAt),
      counters: {
        uncachedInput: 100,
        cacheRead: 40,
        cacheWrite: 10,
        output: 50,
        reasoning: null,
        total: null,
        ...more.counters,
      },
      amount: more.amount ?? null,
      currency: more.amount === undefined ? null : (more.currency ?? "USD"),
      priceSource: more.amount === undefined ? "unknown" : (more.priceSource ?? "reported"),
    });
  };
  const history = (
    from: string,
    to: string,
    custom: PriceTable | null = null,
    catalog: PriceTable | null = null,
    grain: "hour" | "day" = "day",
    timeZone = "America/New_York",
  ) => {
    const window = usageBucketStarts({ from: at(from), to: at(to), grain, timeZone });
    if (window.kind !== "starts") throw Error(window.kind);
    return v.parse(
      UsageHistorySchema,
      aggregateUsage(
        grain,
        window.starts,
        store.observedBetween(window.starts[0] ?? 0, at(to)),
        custom,
        catalog,
        99,
      ),
    );
  };
  return { db, store, record, history };
}

test("a round counts once, in the bucket of its last observation, and running session totals never count", () => {
  const f = open();
  try {
    f.record("t1", "claude", "round", "r1", "2026-10-31T20:00:00Z", { amount: 0.5 });
    f.record("t1", "claude", "step", "r1", "2026-10-31T19:00:00Z", { amount: 9 });
    f.record("t1", "claude", "session", "r1", "2026-10-31T20:00:00Z", { amount: 77 });
    f.record("t1", "claude", "round", "r2", "2026-11-01T04:30:00Z", { amount: 0.25 });
    f.record("t2", "pi", "step", "r3", "2026-11-01T10:00:00Z", { amount: 0.1 });
    f.record("t2", "pi", "step", "r3", "2026-11-02T04:59:59Z", { amount: 0.2 });
    f.record("t2", "pi", "step", "r3", "2026-11-02T05:00:00Z", { model: "model-b" });
    f.record("t3", "pi", "step", "r4", "2026-11-02T06:00:00Z", { amount: 3 });
    f.record("t3", "pi", "round", "r4", "2026-11-09T06:00:00Z", { amount: 4 });
    f.record("t4", "pi", "round", "r5", "2026-10-31T03:59:59Z", { amount: 5 });
    f.record("t4", "pi", "round", "r6", "2026-11-03T05:00:00Z", { amount: 6 });

    const read = f.history("2026-10-31T15:00:00Z", "2026-11-03T05:00:00Z");
    expect(read.starts.map((start) => new Date(start).toISOString())).toEqual([
      "2026-10-31T04:00:00.000Z",
      "2026-11-01T04:00:00.000Z",
      "2026-11-02T05:00:00.000Z",
    ]);
    const cells = read.buckets.map((cell) => [
      new Date(cell.start).toISOString().slice(0, 13),
      cell.instanceId,
      cell.model,
      cell.records,
      cell.amount,
      cell.unpricedRecords,
      cell.unpricedTokens,
    ]);
    expect(cells).toEqual([
      ["2026-10-31T04", "claude", "model-a", 1, 0.5, 0, 0],
      ["2026-11-01T04", "claude", "model-a", 1, 0.25, 0, 0],
      ["2026-11-01T04", "pi", "model-a", 2, 0.1 + 0.2, 0, 0],
      ["2026-11-02T05", "pi", "model-b", 1, null, 1, 200],
    ]);
    expect(read.buckets[2]).toMatchObject({
      counters: {
        uncachedInput: 200,
        cacheRead: 80,
        cacheWrite: 20,
        output: 100,
        reasoning: null,
        total: 400,
      },
      currency: "USD",
      amountByKind: null,
      cacheSavings: null,
    });
    expect(read.buckets[3]).toMatchObject({ amount: null, currency: null });
    expect(read.threads).toEqual([
      { instanceId: id.instance("claude"), count: 1 },
      { instanceId: id.instance("pi"), count: 1 },
    ]);
    expect(read.threadCount).toBe(2);
    expect(read).toMatchObject({ kind: "usageHistory", grain: "day", observedAt: 99 });

    const hours = f.history(
      "2026-11-01T04:10:00Z",
      "2026-11-01T11:00:00Z",
      null,
      null,
      "hour",
      "Asia/Kolkata",
    );
    expect(hours.starts).toHaveLength(8);
    expect(hours.starts[0]).toBe(at("2026-11-01T03:30:00Z"));
    expect(hours.buckets.map((cell) => [cell.start, cell.instanceId, cell.records])).toEqual([
      [at("2026-11-01T04:30:00Z"), id.instance("claude"), 1],
      [at("2026-11-01T09:30:00Z"), id.instance("pi"), 1],
    ]);

    const plan = f.db
      .query<{ detail: string }, []>(
        "EXPLAIN QUERY PLAN SELECT u.thread FROM usage_records u WHERE json_extract(u.data,'$.observedAt')>=1 AND json_extract(u.data,'$.observedAt')<2",
      )
      .all()
      .map((row) => row.detail)
      .join("\n");
    expect(plan).toContain("usage_records_observed");
  } finally {
    f.db.close(true);
  }
}, 5000);

test("model rates price before the executor's amount, a catalog only after it, and what is left is counted as unpriced", () => {
  const f = open();
  try {
    const day = "2026-06-10T12:00:00Z";
    f.record("t1", "codex", "round", "r1", day, { model: "rated", amount: 9 });
    f.record("t1", "codex", "round", "r2", day, { model: "rated" });
    f.record("t2", "codex", "round", "r3", day, { model: "reported", amount: 1.5 });
    f.record("t2", "codex", "round", "r4", day, { model: "listed" });
    f.record("t2", "codex", "round", "r5", day, { model: "listed", amount: 2 });
    f.record("t3", "codex", "round", "r6", day, { model: "unknown" });
    f.record("t3", "codex", "round", "r7", day, {
      model: "unknown",
      counters: { cacheRead: null, total: 500 },
    });
    f.record("t3", "codex", "round", "r8", day, {
      model: "partial",
      counters: { cacheWrite: 0 },
      amount: 0.75,
    });
    f.record("t3", "codex", "round", "r9", day, { model: "mixed", amount: 1, currency: "EUR" });
    f.record("t3", "codex", "round", "r10", day, { model: "mixed", amount: 1 });
    const custom: PriceTable = {
      version,
      models: {
        rated: { currency: "USD", uncachedInput: 3, cacheRead: 0.3, cacheWrite: 3.75, output: 15 },
        partial: { currency: "USD", uncachedInput: 3, output: 15 },
      },
    };
    const catalog: PriceTable = {
      version,
      models: {
        rated: {
          currency: "USD",
          uncachedInput: 100,
          cacheRead: 100,
          cacheWrite: 100,
          output: 100,
        },
        listed: { currency: "USD", uncachedInput: 1, cacheRead: 1, cacheWrite: 1, output: 1 },
      },
    };
    const read = f.history(
      "2026-06-10T00:00:00Z",
      "2026-06-11T00:00:00Z",
      custom,
      catalog,
      "day",
      "UTC",
    );
    const cell = (model: string) => {
      const found = read.buckets.find((entry) => entry.model === model);
      if (!found) throw Error("Missing " + model);
      return found;
    };
    const once = (100 * 3 + 40 * 0.3 + 10 * 3.75 + 50 * 15) / 1_000_000;
    expect(cell("rated").amount).toBeCloseTo(2 * once, 12);
    expect(cell("rated")).toMatchObject({ currency: "USD", records: 2, unpricedRecords: 0 });
    expect(cell("rated").amountByKind?.input).toBeCloseTo((2 * 100 * 3) / 1_000_000, 12);
    expect(cell("rated").amountByKind?.cacheRead).toBeCloseTo((2 * 40 * 0.3) / 1_000_000, 12);
    expect(cell("rated").amountByKind?.cacheWrite).toBeCloseTo((2 * 10 * 3.75) / 1_000_000, 12);
    expect(cell("rated").amountByKind?.output).toBeCloseTo((2 * 50 * 15) / 1_000_000, 12);
    expect(cell("rated").cacheSavings).toBeCloseTo((2 * 40 * (3 - 0.3)) / 1_000_000, 12);

    expect(cell("reported")).toMatchObject({
      amount: 1.5,
      currency: "USD",
      amountByKind: null,
      cacheSavings: null,
      unpricedRecords: 0,
    });
    expect(cell("listed").amount).toBeCloseTo(2 + 200 / 1_000_000, 12);
    expect(cell("listed")).toMatchObject({ records: 2, unpricedRecords: 0, amountByKind: null });
    expect(cell("listed").cacheSavings).toBe(0);
    expect(cell("unknown")).toMatchObject({
      amount: null,
      currency: null,
      amountByKind: null,
      cacheSavings: null,
      records: 2,
      unpricedRecords: 2,
      unpricedTokens: 700,
      counters: { uncachedInput: 200, cacheRead: 40, total: 700 },
    });
    expect(cell("partial")).toMatchObject({ amount: 0.75, amountByKind: null, unpricedRecords: 0 });
    expect(cell("mixed")).toMatchObject({
      amount: null,
      currency: null,
      records: 2,
      unpricedRecords: 0,
    });
    expect(read.threads).toEqual([{ instanceId: id.instance("codex"), count: 3 }]);
    expect(read.threadCount).toBe(3);

    const bare = f.history(
      "2026-06-10T00:00:00Z",
      "2026-06-11T00:00:00Z",
      null,
      null,
      "day",
      "UTC",
    );
    expect(bare.buckets.find((entry) => entry.model === "rated")).toMatchObject({
      amount: 9,
      unpricedRecords: 1,
      unpricedTokens: 200,
    });
    expect(bare.buckets.find((entry) => entry.model === "listed")).toMatchObject({
      amount: 2,
      unpricedRecords: 1,
    });
  } finally {
    f.db.close(true);
  }
}, 5000);

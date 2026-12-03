import {
  USAGE_HISTORY_LIMITS,
  type ThreadId,
  type UsageHistory,
  type UsageHistoryQuery,
} from "@kraka/protocol";
import {
  addCounters,
  countedTotal,
  noCounters,
  priceUsage,
  type ObservedUsage,
  type PriceTable,
} from "./account-usage";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function zoneClock(timeZone: string) {
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  });
  const wall = (at: number) => {
    const read = { year: 0, month: 1, day: 1, hour: 0, minute: 0, second: 0 };
    for (const part of format.formatToParts(at))
      if (part.type in read) Object.assign(read, { [part.type]: Number(part.value) });
    return read;
  };
  const offset = (at: number) => {
    const w = wall(at);
    return (
      Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second) -
      Math.floor(at / 1000) * 1000
    );
  };
  const midnight = (year: number, month: number, day: number) => {
    const local = Date.UTC(year, month - 1, day);
    const offsets = [offset(local - 26 * HOUR), offset(local + 26 * HOUR)];
    const exact = offsets.map((held) => local - held).filter((at) => at + offset(at) === local);
    return exact.length ? Math.min(...exact) : local - Math.min(...offsets);
  };
  return { wall, offset, midnight };
}

export function usageBucketStarts(
  query: UsageHistoryQuery,
):
  | { kind: "starts"; starts: number[] }
  | { kind: "tooWide"; maxBuckets: number }
  | { kind: "invalid" } {
  const { from, to, grain } = query;
  const maxBuckets = USAGE_HISTORY_LIMITS[grain];
  if (to <= from) return { kind: "invalid" };
  if (to - from > (maxBuckets + 2) * (grain === "hour" ? HOUR : DAY))
    return { kind: "tooWide", maxBuckets };
  let clock: ReturnType<typeof zoneClock>;
  try {
    clock = zoneClock(query.timeZone);
  } catch {
    return { kind: "invalid" };
  }
  const starts: number[] = [];
  if (grain === "hour") {
    const floor = (at: number) => at - ((((at + clock.offset(at)) % HOUR) + HOUR) % HOUR);
    for (let start = floor(from); start < to; ) {
      starts.push(start);
      if (starts.length > maxBuckets) return { kind: "tooWide", maxBuckets };
      const next = floor(start + HOUR);
      start = next > start ? next : start + HOUR;
    }
    return { kind: "starts", starts };
  }
  const first = clock.wall(from);
  let day = Date.UTC(first.year, first.month - 1, first.day);
  const begins = (local: number) => {
    const date = new Date(local);
    return clock.midnight(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
  };
  if (begins(day) > from) day -= DAY;
  for (let start = begins(day); start < to; ) {
    if (start > (starts.at(-1) ?? -1)) starts.push(start);
    if (starts.length > maxBuckets) return { kind: "tooWide", maxBuckets };
    day += DAY;
    start = begins(day);
  }
  return { kind: "starts", starts };
}

type Cell = UsageHistory["buckets"][number];
type Sum = {
  cell: Cell;
  amounts: Map<string, number>;
  kinds: NonNullable<Cell["amountByKind"]>;
  rated: number;
  priced: number;
  savings: number | null;
};

export function aggregateUsage(
  grain: UsageHistory["grain"],
  starts: readonly number[],
  records: readonly ObservedUsage[],
  custom: PriceTable | null,
  catalog: PriceTable | null,
  observedAt: number,
): UsageHistory {
  const sums = new Map<string, Sum>();
  const threads = new Map<Cell["instanceId"], Set<ThreadId>>();
  const everywhere = new Set<ThreadId>();
  let bucket = 0;
  for (const record of records) {
    while (bucket + 1 < starts.length && (starts[bucket + 1] ?? Infinity) <= record.observedAt)
      bucket++;
    const start = starts[bucket];
    if (start === undefined || record.observedAt < start) continue;
    const key = JSON.stringify([start, record.instanceId, record.model]);
    const sum = sums.get(key) ?? {
      cell: {
        start,
        instanceId: record.instanceId,
        model: record.model,
        counters: noCounters(),
        amount: null,
        currency: null,
        amountByKind: null,
        cacheSavings: null,
        records: 0,
        unpricedRecords: 0,
        unpricedTokens: 0,
      },
      amounts: new Map(),
      kinds: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 },
      rated: 0,
      priced: 0,
      savings: null,
    };
    sums.set(key, sum);
    const { uncachedInput, cacheRead, cacheWrite, output, reasoning, total } = record;
    const counters = { uncachedInput, cacheRead, cacheWrite, output, reasoning, total };
    addCounters(sum.cell.counters, counters);
    sum.cell.records++;
    const price = priceUsage({ ...record, counters }, custom, catalog);
    if (price.amount === null || price.currency === null) {
      sum.cell.unpricedRecords++;
      sum.cell.unpricedTokens += countedTotal(counters) ?? 0;
    } else {
      sum.priced++;
      sum.amounts.set(price.currency, (sum.amounts.get(price.currency) ?? 0) + price.amount);
      if (price.kinds) {
        sum.rated++;
        sum.kinds.input += price.kinds.input;
        sum.kinds.cacheRead += price.kinds.cacheRead;
        sum.kinds.cacheWrite += price.kinds.cacheWrite;
        sum.kinds.output += price.kinds.output;
      }
      if (price.savings !== null) sum.savings = (sum.savings ?? 0) + price.savings;
    }
    const seen = threads.get(record.instanceId) ?? new Set();
    threads.set(record.instanceId, seen.add(record.threadId));
    everywhere.add(record.threadId);
  }
  const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return {
    kind: "usageHistory",
    grain,
    starts: [...starts],
    buckets: [...sums.values()]
      .map(({ cell, amounts, kinds, rated, priced, savings }) => {
        const [only] = amounts.size === 1 ? amounts : [];
        const sound = only !== undefined && Number.isFinite(only[1]);
        return {
          ...cell,
          amount: only && sound ? only[1] : null,
          currency: only && sound ? only[0] : null,
          amountByKind: sound && rated === priced ? kinds : null,
          cacheSavings: sound ? savings : null,
        };
      })
      .sort(
        (a, b) =>
          a.start - b.start ||
          order(a.instanceId, b.instanceId) ||
          order(a.model ?? "", b.model ?? ""),
      ),
    threads: [...threads]
      .map(([instanceId, seen]) => ({ instanceId, count: seen.size }))
      .sort((a, b) => order(a.instanceId, b.instanceId)),
    threadCount: everywhere.size,
    observedAt,
  };
}

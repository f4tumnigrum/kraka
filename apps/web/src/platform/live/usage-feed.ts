import type { UsageBucket, UsageHistory, UsagePeriod } from "@kraka/interface-core";
import { type UsageHistory as UsageRead, USAGE_CONTEXT_MINOR } from "@kraka/protocol";
import type { EnvironmentLink } from "./link";
import { minorOf, refusal, requestResult, sendableOf } from "./work-request";

const hour = 3_600_000;

export interface UsageWindow {
  readonly from: number;
  readonly to: number;
  readonly grain: "hour" | "day";
}

const periodDays: Readonly<Record<Exclude<UsagePeriod, "day">, number>> = {
  week: 7,
  month: 30,
  quarter: 90,
};

export function usageWindow(period: UsagePeriod, now: number): UsageWindow {
  const today = new Date(now);
  if (period === "day") {
    const current = new Date(now);
    current.setMinutes(0, 0, 0);
    return { from: current.getTime() - 23 * hour, to: now + 1, grain: "hour" };
  }
  const days = periodDays[period];
  const first = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (days - 1));
  return { from: first.getTime(), to: now + 1, grain: "day" };
}

type Cell = UsageRead["buckets"][number];

function bucketOf(cell: Cell): UsageBucket {
  const tokens = {
    input: cell.counters.uncachedInput ?? 0,
    cacheRead: cell.counters.cacheRead ?? 0,
    cacheWrite: cell.counters.cacheWrite ?? 0,
    output: cell.counters.output ?? 0,
  };
  const dollars = cell.currency === "USD" && cell.amount !== null;
  const used = tokens.input + tokens.cacheRead + tokens.cacheWrite + tokens.output;
  return {
    start: cell.start,
    instanceId: cell.instanceId,
    model: cell.model,
    tokens,
    cost: dollars ? cell.amount : null,
    costByKind: dollars ? cell.amountByKind : null,
    saved: dollars ? cell.cacheSavings : null,
    unpricedTokens: dollars || cell.amount === null ? cell.unpricedTokens : used,
  };
}

export function usageHistoryOf(read: UsageRead): UsageHistory {
  return {
    grain: read.grain,
    starts: read.starts,
    buckets: read.buckets.map(bucketOf),
    threads: Object.fromEntries(read.threads.map((entry) => [entry.instanceId, entry.count])),
    threadCount: read.threadCount,
  };
}

export async function readUsage(
  link: EnvironmentLink,
  period: UsagePeriod,
  now: number,
): Promise<UsageHistory> {
  const session = sendableOf(link);
  if (session === null) throw refusal("local.client.offline");
  if (minorOf(session) < USAGE_CONTEXT_MINOR) throw refusal("local.client.daemon_too_old");
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const result = await requestResult(
    link,
    "usage.readHistory",
    { ...usageWindow(period, now), timeZone },
    "usageHistory",
  );
  return usageHistoryOf(result);
}

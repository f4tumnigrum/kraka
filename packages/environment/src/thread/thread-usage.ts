import * as v from "valibot";
import {
  UsageHistorySchema,
  UsageReadSchema,
  TokenCountersSchema,
  type Round,
  type ThreadId,
  type UsageBucket,
  type UsageHistoryQuery,
} from "@kraka/protocol";
import { roundUsage, type PriceTable } from "../executor/account-usage";
import { aggregateUsage, usageBucketStarts } from "../executor/usage-history";
import { matchesAdapterEvent } from "../executor/adapter-contract";
import { type AdapterEventEnvelope } from "../executor/adapter-events";
import type { ThreadSessionBinding } from "../executor/executor-records";
import type { EnvironmentStore } from "../store/store";
import { settingsSnapshot } from "../settings/setting-store";
import { readSetting } from "../settings/settings";

export function recordUsageEvent(
  store: EnvironmentStore,
  binding: ThreadSessionBinding,
  round: Round,
  model: string,
  event: AdapterEventEnvelope,
  at: number,
) {
  const p = event.payload;
  if (
    p.kind !== "usageUpdated" ||
    !matchesAdapterEvent(binding, event) ||
    !binding.nativeSessionId ||
    round.threadId !== binding.threadId ||
    p.attemptId !== round.attempt.attemptId ||
    p.attemptId !== binding.attemptId ||
    !p.sourceId
  )
    return false;
  const scope: UsageBucket["scope"] =
    p.scope === "session"
      ? { kind: "session" }
      : p.scope === "round"
        ? { kind: "round", roundId: round.id }
        : { kind: "step", roundId: round.id, stepId: p.sourceId };
  const normalized = Object.fromEntries(
    Object.keys(TokenCountersSchema.entries).map((k) => [k, p.counters[k] ?? null]),
  );
  const priceSource = p.priceSource === "estimated" ? "providerEstimated" : p.priceSource;
  const risen =
    p.cost === null && p.sessionCost && p.currency && priceSource !== "unknown"
      ? sessionCostRise(
          p.sessionCost.total,
          p.sessionCost.fresh
            ? 0
            : store.services.accountUsage.sessionCost(
                { ...binding, nativeSessionId: binding.nativeSessionId },
                p.currency,
                priceSource,
              ),
        )
      : null;
  const amount = p.cost ?? risen;
  store.services.accountUsage.recordUsage({
    instanceId: binding.instanceId,
    threadId: binding.threadId,
    nativeSessionId: binding.nativeSessionId,
    sourceId: p.sourceId,
    scope,
    model: p.model ?? model,
    observedAt: at,
    counters: v.parse(TokenCountersSchema, normalized),
    amount,
    currency: amount === null ? null : p.currency,
    priceSource: amount === null ? "unknown" : priceSource,
  });
  return true;
}
function sessionCostRise(total: number, baseline: number | null) {
  if (baseline === null) return null;
  return total >= baseline ? Math.round((total - baseline) * 1e9) / 1e9 : total;
}
function customRates(store: EnvironmentStore) {
  const query = {
    field: "modelRates",
    target: { kind: "environment", environmentId: store.writer.environmentId },
    checkout: null,
  } as const;
  const snapshot = settingsSnapshot(store, query);
  const row = snapshot && readSetting(snapshot, query);
  return row?.field === "modelRates" && row.effective.sourceVersion !== null
    ? { models: row.effective.value.models, version: row.effective.sourceVersion }
    : null;
}
export function readUsageHistory(
  store: EnvironmentStore,
  query: UsageHistoryQuery,
  observedAt: number,
  catalog: PriceTable | null = null,
  covers: (threadId: ThreadId) => boolean = () => true,
) {
  const window = usageBucketStarts(query);
  if (window.kind !== "starts") return window;
  const [first] = window.starts;
  if (first === undefined) return { kind: "invalid" } as const;
  return store.db.transaction(() =>
    v.parse(
      UsageHistorySchema,
      aggregateUsage(
        query.grain,
        window.starts,
        store.services.accountUsage
          .observedBetween(first, query.to)
          .filter((record) => covers(record.threadId)),
        customRates(store),
        catalog,
        observedAt,
      ),
    ),
  )();
}
export function readThreadUsage(store: EnvironmentStore, threadId: ThreadId) {
  return store.db.transaction(() => {
    const rate = customRates(store);
    const failures = store.db
      .query<{ round: string; resetAt: number | null }, [string]>(
        `SELECT round,json_extract(data,'$.quota.resetAt') AS resetAt FROM list_attempts
       WHERE source=? AND terminal=1 AND json_type(data,'$.quota')='object' ORDER BY rowid`,
      )
      .all(threadId);
    const buckets = store.services.accountUsage.buckets(threadId, rate);
    return v.parse(UsageReadSchema, {
      kind: "threadUsage",
      threadId,
      buckets,
      version: store.services.accountUsage.usageVersion(threadId),
      rounds: roundUsage(buckets),
      limits: failures.map((row) => ({
        roundId: row.round,
        resetAt: row.resetAt,
        failure: "usageLimit",
        autoResume: false,
        recovery: "waitingForManualRetry",
      })),
    });
  })();
}

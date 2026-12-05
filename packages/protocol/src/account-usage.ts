import * as v from "valibot";
import {
  ExecutorInstanceIdSchema,
  ObjectVersionSchema,
  NativeSessionIdSchema,
  RoundIdSchema,
  ThreadIdSchema,
} from "./ids";

const count = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const amount = v.pipe(v.number(), v.minValue(0), v.maxValue(Number.MAX_VALUE));
const name = v.pipe(v.string(), v.minLength(1));
const percent = v.pipe(amount, v.maxValue(100));
export const USAGE_CONTEXT_MINOR = 10;
export const QuotaSourceSchema = v.strictObject({
  instanceId: ExecutorInstanceIdSchema,
  credentialVersion: v.nullable(ObjectVersionSchema),
  account: v.nullable(name),
  endpoint: name,
});
export const QuotaWindowSchema = v.strictObject({
  id: name,
  kind: name,
  unit: v.literal("percent"),
  durationMinutes: v.nullable(count),
  used: v.nullable(percent),
  remaining: v.nullable(percent),
  resetAt: v.nullable(count),
  label: v.optional(
    v.pipe(
      name,
      v.description(
        "From protocol minor 10. The executor's own name for the window, such as the model a weekly window counts.",
      ),
    ),
  ),
  usedAmount: v.optional(
    v.pipe(
      amount,
      v.description(
        "From protocol minor 10. The absolute amount used in the executor's own unit, when the executor reports one beside the percent.",
      ),
    ),
  ),
  limitAmount: v.optional(
    v.pipe(
      amount,
      v.description(
        "From protocol minor 10. The absolute limit in the executor's own unit, when the executor reports one beside the percent.",
      ),
    ),
  ),
});
export type QuotaWindow = v.InferOutput<typeof QuotaWindowSchema>;
export const QuotaCreditsSchema = v.strictObject({
  hasCredits: v.boolean(),
  unlimited: v.boolean(),
  balance: v.nullable(v.string()),
});
export type QuotaCredits = v.InferOutput<typeof QuotaCreditsSchema>;
const failure = v.picklist(["unsupported", "probeFailed"]);
const state = v.variant("kind", [
  v.strictObject({ kind: v.literal("neverObserved") }),
  v.strictObject({ kind: v.literal("fresh") }),
  v.strictObject({
    kind: v.literal("stale"),
    reason: v.union([failure, v.literal("resetReached")]),
  }),
  v.strictObject({ kind: v.literal("unavailable"), reason: failure }),
]);
export const AccountQuotaSnapshotSchema = v.strictObject({
  source: QuotaSourceSchema,
  version: count,
  lastSuccessAt: v.nullable(count),
  lastAttemptAt: v.nullable(count),
  outcome: v.nullable(v.union([failure, v.literal("success")])),
  state,
  windows: v.array(
    v.strictObject({ ...QuotaWindowSchema.entries, observedAt: count, stale: v.boolean() }),
  ),
  planType: v.optional(
    v.pipe(
      v.nullable(name),
      v.description(
        "From protocol minor 10. The account's plan as the executor names it. Absent when the executor reports no plan.",
      ),
    ),
  ),
  credits: v.optional(
    v.pipe(
      v.nullable(QuotaCreditsSchema),
      v.description(
        "From protocol minor 10. The account's credit state as the executor reports it. Absent when the executor reports none.",
      ),
    ),
  ),
});
export type AccountQuotaSnapshot = v.InferOutput<typeof AccountQuotaSnapshotSchema>;
export function quotaSnapshotForProtocol(
  snapshot: AccountQuotaSnapshot,
  minor: number,
): AccountQuotaSnapshot {
  if (minor >= USAGE_CONTEXT_MINOR) return snapshot;
  const { planType, credits, ...known } = snapshot;
  const windows = known.windows.map((window) => {
    const { label, usedAmount, limitAmount, ...rest } = window;
    return label === undefined && usedAmount === undefined && limitAmount === undefined
      ? window
      : rest;
  });
  return planType === undefined &&
    credits === undefined &&
    windows.every((window, index) => window === known.windows[index])
    ? snapshot
    : { ...known, windows };
}
export const TokenCountersSchema = v.strictObject({
  uncachedInput: v.nullable(count),
  cacheRead: v.nullable(count),
  cacheWrite: v.nullable(count),
  output: v.nullable(count),
  reasoning: v.nullable(count),
  total: v.nullable(count),
});
export const ModelRatesSchema = v.strictObject({
  kind: v.literal("modelRates"),
  models: v.record(
    name,
    v.strictObject({
      currency: name,
      uncachedInput: v.optional(amount),
      cacheRead: v.optional(amount),
      cacheWrite: v.optional(amount),
      output: v.optional(amount),
    }),
  ),
});
export type ModelRates = v.InferOutput<typeof ModelRatesSchema>;
export const UsageBucketSchema = v.strictObject({
  instanceId: ExecutorInstanceIdSchema,
  threadId: ThreadIdSchema,
  nativeSessionId: NativeSessionIdSchema,
  sourceId: name,
  scope: v.variant("kind", [
    v.strictObject({ kind: v.literal("round"), roundId: RoundIdSchema }),
    v.strictObject({ kind: v.literal("session") }),
    v.strictObject({ kind: v.literal("step"), roundId: RoundIdSchema, stepId: name }),
  ]),
  model: name,
  observedAt: count,
  counters: TokenCountersSchema,
  amount: v.nullable(amount),
  currency: v.nullable(name),
  priceSource: v.picklist(["unknown", "custom", "reported", "providerEstimated", "catalog"]),
  priceVersion: v.nullable(ObjectVersionSchema),
  unpricedRecords: count,
});
export type UsageBucket = v.InferOutput<typeof UsageBucketSchema>;
export const RoundUsageSchema = v.pipe(
  v.strictObject({
    roundId: RoundIdSchema,
    basis: v.picklist(["round", "steps"]),
    records: count,
    counters: TokenCountersSchema,
    amount: v.nullable(amount),
    currency: v.nullable(name),
    incomplete: v.boolean(),
  }),
  v.description(
    "One round's total. The basis is round when the executor reported round buckets, which are summed, and steps when it reported only step buckets, which are summed instead. Each counter is the sum of the values the records report and is null when no record reports it; total falls back to the four priced counters of a record that reports no total. The amount is null unless every record is priced in one currency. incomplete is true when the amount is null or a record lacks uncachedInput, cacheRead, cacheWrite or output.",
  ),
);
export type RoundUsage = v.InferOutput<typeof RoundUsageSchema>;
export const UsageReadSchema = v.strictObject({
  kind: v.literal("threadUsage"),
  threadId: ThreadIdSchema,
  buckets: v.array(UsageBucketSchema),
  limits: v.array(
    v.strictObject({
      roundId: RoundIdSchema,
      failure: v.literal("usageLimit"),
      resetAt: v.nullable(count),
      autoResume: v.boolean(),
      recovery: v.literal("waitingForManualRetry"),
    }),
  ),
  version: v.optional(
    v.pipe(
      count,
      v.description(
        "From protocol minor 10. Rises whenever the thread's usage records change. A thread.usageChanged notice carries the same counter.",
      ),
    ),
  ),
  rounds: v.optional(
    v.pipe(
      v.array(RoundUsageSchema),
      v.description("From protocol minor 10. One total for each round that has usage records."),
    ),
  ),
});
export type UsageRead = v.InferOutput<typeof UsageReadSchema>;
export function usageReadForProtocol(read: UsageRead, minor: number): UsageRead {
  if (minor >= USAGE_CONTEXT_MINOR) return read;
  const { version, rounds, ...known } = read;
  return version === undefined && rounds === undefined ? read : known;
}
export const ThreadContextSchema = v.pipe(
  v.strictObject({
    threadId: ThreadIdSchema,
    instanceId: ExecutorInstanceIdSchema,
    model: name,
    usedTokens: v.nullable(count),
    windowTokens: v.nullable(count),
    windowSource: v.picklist(["reported", "catalog", "estimated"]),
    autoCompactAt: v.nullable(count),
    observedAt: count,
    version: ObjectVersionSchema,
  }),
  v.description(
    "How full the context window of a thread's executor session is. usedTokens is what the executor last reported as occupying the window, after the latest model request or compaction, and is null when the size is not known, as right after a compaction that reports no size. windowTokens is reported when the executor named the window of the running session, catalog when it comes from the executor's model catalog, and estimated when neither is known and the environment assumes 128000. autoCompactAt is where the executor compacts on its own and is null when it does not say.",
  ),
);
export type ThreadContext = v.InferOutput<typeof ThreadContextSchema>;
export const ThreadUsageChangedSchema = v.pipe(
  v.strictObject({
    kind: v.literal("thread.usageChanged"),
    threadId: ThreadIdSchema,
    version: count,
  }),
  v.description(
    "Sent from protocol minor 10 on a connection with an open subscription to the thread, after the thread's usage records changed. Read thread.readUsage again when the version is above the one last read.",
  ),
);
export type ThreadUsageChanged = v.InferOutput<typeof ThreadUsageChangedSchema>;

export const USAGE_HISTORY_LIMITS = { hour: 48, day: 92 } as const;
const grain = v.picklist(["hour", "day"]);
export const UsageHistoryQuerySchema = v.pipe(
  v.strictObject({ from: count, to: count, grain, timeZone: name }),
  v.description(
    "From protocol minor 10. Times are epoch milliseconds. from is moved back to the start of its bucket and to is exclusive. Day buckets start at local midnight of the IANA time zone, hour buckets at its local hour. A window of more than 48 hour buckets or 92 day buckets is rejected with usageWindowTooWide; a window that ends at or before its start, or an unknown time zone, with invalidState.",
  ),
);
export type UsageHistoryQuery = v.InferOutput<typeof UsageHistoryQuerySchema>;
export const UsageWindowTooWideSchema = v.strictObject({
  kind: v.literal("usageWindowTooWide"),
  grain,
  maxBuckets: count,
});
export const UsageHistoryCellSchema = v.pipe(
  v.strictObject({
    start: count,
    instanceId: ExecutorInstanceIdSchema,
    model: v.nullable(name),
    counters: TokenCountersSchema,
    amount: v.nullable(amount),
    currency: v.nullable(name),
    amountByKind: v.nullable(
      v.strictObject({ input: amount, cacheRead: amount, cacheWrite: amount, output: amount }),
    ),
    cacheSavings: v.nullable(amount),
    records: count,
    unpricedRecords: count,
    unpricedTokens: count,
  }),
  v.description(
    "The usage of one executor instance and model whose records were last observed in the bucket that begins at start. A round counts once: by its round records when the executor reported any, otherwise by its step records. Session records are running totals and are never counted. Each counter is the sum of the values the records report and is null when none reports it. The amount is the sum of the priced records and is null when none is priced or they are priced in more than one currency. amountByKind is set only when every priced record was priced from model rates, and cacheSavings only for records priced from rates that state both the input and the cache read rate. unpricedTokens is the total of the records without an amount.",
  ),
);
export const UsageHistorySchema = v.pipe(
  v.strictObject({
    kind: v.literal("usageHistory"),
    grain,
    starts: v.array(count),
    buckets: v.array(UsageHistoryCellSchema),
    threads: v.array(v.strictObject({ instanceId: ExecutorInstanceIdSchema, count })),
    threadCount: count,
    observedAt: count,
  }),
  v.description(
    "Usage across the threads the request covers: every thread of the environment, deleted ones included, for a reader with thread.view on the environment, otherwise the existing threads the reader may view. starts lists every bucket of the window in order, also the empty ones; buckets lists only the cells that have records, ordered by start, instance and model. threads counts the distinct threads with usage in the window for each instance, and threadCount counts them once overall.",
  ),
);
export type UsageHistory = v.InferOutput<typeof UsageHistorySchema>;
export const accountUsageSchemas = {
  AccountQuotaSnapshot: AccountQuotaSnapshotSchema,
  UsageBucket: UsageBucketSchema,
  ThreadContext: ThreadContextSchema,
} as const;

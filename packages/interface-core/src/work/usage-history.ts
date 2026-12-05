import type { AdapterFamily, Catalog } from "./work";

export const usagePeriods = ["day", "week", "month", "quarter"] as const;

export type UsagePeriod = (typeof usagePeriods)[number];

export type UsageMetric = "cost" | "tokens";

export interface UsageKinds {
  readonly input: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
  readonly output: number;
}

export interface UsageBucket {
  readonly start: number;
  readonly instanceId: string;
  readonly model: string | null;
  readonly tokens: UsageKinds;
  readonly cost: number | null;
  readonly costByKind: UsageKinds | null;
  readonly saved: number | null;
  readonly unpricedTokens: number;
}

export interface UsageHistory {
  readonly grain: "hour" | "day";
  readonly starts: readonly number[];
  readonly buckets: readonly UsageBucket[];
  readonly threads: Readonly<Record<string, number>>;
  readonly threadCount: number;
}

export interface UsageProvider {
  readonly instanceId: string;
  readonly family: AdapterFamily | null;
  readonly name: string;
  readonly cost: number;
  readonly tokens: number;
  readonly threads: number;
  readonly share: number;
  readonly values: readonly number[];
}

export interface UsageModel {
  readonly key: string;
  readonly instanceId: string;
  readonly family: AdapterFamily | null;
  readonly name: string;
  readonly cost: number | null;
  readonly tokens: number;
  readonly share: number | null;
  readonly weight: number;
}

export interface UsageMoment {
  readonly start: number;
  readonly cost: number;
  readonly tokens: number;
}

export interface UsageSlice<Kind extends string> {
  readonly kind: Kind;
  readonly value: number;
  readonly share: number;
}

export interface UsageReport {
  readonly grain: "hour" | "day";
  readonly starts: readonly number[];
  readonly cost: number;
  readonly tokens: number;
  readonly threads: number;
  readonly unpriced: number;
  readonly providers: readonly UsageProvider[];
  readonly totals: readonly number[];
  readonly cached: number;
  readonly uncached: number;
  readonly output: number;
  readonly saved: number | null;
  readonly tokenKinds: readonly UsageSlice<keyof UsageKinds>[];
  readonly costKinds: readonly UsageSlice<keyof UsageKinds | "other">[];
  readonly models: readonly UsageModel[];
  readonly moments: readonly UsageMoment[];
}

export const emptyHistory: UsageHistory = {
  grain: "day",
  starts: [],
  buckets: [],
  threads: {},
  threadCount: 0,
};

const kinds = ["input", "cacheRead", "cacheWrite", "output"] as const;

function sum(kind: UsageKinds): number {
  return kind.input + kind.cacheRead + kind.cacheWrite + kind.output;
}

function slices<Kind extends string>(
  entries: readonly (readonly [Kind, number])[],
): readonly UsageSlice<Kind>[] {
  const total = entries.reduce((held, [, value]) => held + value, 0);
  return entries
    .filter(([, value]) => value > 0)
    .map(([kind, value]) => ({ kind, value, share: value / total }));
}

export function usageReport(
  history: UsageHistory,
  catalog: Catalog,
  metric: UsageMetric,
): UsageReport {
  const index = new Map(history.starts.map((start, at) => [start, at]));
  const measure = (bucket: UsageBucket): number =>
    metric === "cost" ? (bucket.cost ?? 0) : sum(bucket.tokens);
  const totals = history.starts.map(() => 0);
  const moments = history.starts.map((start) => ({ start, cost: 0, tokens: 0 }));
  const providers = new Map<string, { cost: number; tokens: number; values: number[] }>();
  const models = new Map<
    string,
    { instanceId: string; model: string | null; cost: number | null; tokens: number }
  >();
  const tokens = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
  const costs = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
  let cost = 0;
  let split = 0;
  let unpriced = 0;
  let saved: number | null = null;
  for (const bucket of history.buckets) {
    const at = index.get(bucket.start);
    if (at === undefined) {
      continue;
    }
    const used = sum(bucket.tokens);
    const provider = providers.get(bucket.instanceId) ?? {
      cost: 0,
      tokens: 0,
      values: history.starts.map(() => 0),
    };
    provider.cost += bucket.cost ?? 0;
    provider.tokens += used;
    provider.values[at] = (provider.values[at] ?? 0) + measure(bucket);
    providers.set(bucket.instanceId, provider);
    totals[at] = (totals[at] ?? 0) + measure(bucket);
    const moment = moments[at];
    if (moment !== undefined) {
      moment.cost += bucket.cost ?? 0;
      moment.tokens += used;
    }
    const key = `${bucket.instanceId}\n${bucket.model ?? ""}`;
    const model = models.get(key) ?? {
      instanceId: bucket.instanceId,
      model: bucket.model,
      cost: null,
      tokens: 0,
    };
    model.cost = bucket.cost === null ? model.cost : (model.cost ?? 0) + bucket.cost;
    model.tokens += used;
    models.set(key, model);
    for (const kind of kinds) {
      tokens[kind] += bucket.tokens[kind];
      costs[kind] += bucket.costByKind?.[kind] ?? 0;
    }
    cost += bucket.cost ?? 0;
    split += bucket.costByKind === null ? 0 : sum(bucket.costByKind);
    unpriced += bucket.unpricedTokens;
    saved = bucket.saved === null ? saved : (saved ?? 0) + bucket.saved;
  }
  const all = sum(tokens);
  const whole = metric === "cost" ? cost : all;
  const face = (instanceId: string) => catalog.executors.find((known) => known.id === instanceId);
  const listed = [...providers]
    .map(([instanceId, held]) => ({
      instanceId,
      family: face(instanceId)?.family ?? null,
      name: face(instanceId)?.name ?? instanceId,
      cost: held.cost,
      tokens: held.tokens,
      threads: history.threads[instanceId] ?? 0,
      share: whole === 0 ? 0 : (metric === "cost" ? held.cost : held.tokens) / whole,
      values: held.values,
    }))
    .sort((a, b) => b.share - a.share || b.tokens - a.tokens);
  const ranked = [...models]
    .map(([key, held]) => ({ key, ...held }))
    .sort((a, b) =>
      metric === "cost"
        ? (b.cost ?? -1) - (a.cost ?? -1) || b.tokens - a.tokens
        : b.tokens - a.tokens || (b.cost ?? -1) - (a.cost ?? -1),
    );
  const top = ranked[0];
  const peak = top === undefined ? 0 : metric === "cost" ? (top.cost ?? 0) : top.tokens;
  const other = cost - split;
  return {
    grain: history.grain,
    starts: history.starts,
    cost,
    tokens: all,
    threads: history.threadCount,
    unpriced: all === 0 ? 0 : unpriced / all,
    providers: listed,
    totals,
    cached: tokens.cacheRead,
    uncached: tokens.input,
    output: tokens.output,
    saved,
    tokenKinds: slices(kinds.map((kind) => [kind, tokens[kind]] as const)),
    costKinds:
      split <= 0
        ? []
        : slices([
            ...kinds.map((kind) => [kind, costs[kind]] as const),
            ["other", other >= 0.005 ? other : 0] as const,
          ]),
    models: ranked.map((held) => {
      const instance = face(held.instanceId);
      const value = metric === "cost" ? held.cost : held.tokens;
      return {
        key: held.key,
        instanceId: held.instanceId,
        family: instance?.family ?? null,
        name:
          instance?.models.find((known) => known.id === held.model)?.name ??
          held.model ??
          instance?.name ??
          held.instanceId,
        cost: held.cost,
        tokens: held.tokens,
        share: value === null || whole === 0 ? null : value / whole,
        weight: value === null || peak === 0 ? 0 : value / peak,
      };
    }),
    moments: moments.filter((moment) => moment.tokens > 0 || moment.cost > 0).reverse(),
  };
}

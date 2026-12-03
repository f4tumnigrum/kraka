import type { Database } from "bun:sqlite";
import * as v from "valibot";
import {
  AccountQuotaSnapshotSchema,
  UsageBucketSchema,
  canonicalJson,
  type AccountQuotaSnapshot,
  type QuotaCredits,
  type QuotaWindow,
  type RoundUsage,
  type UsageBucket,
  type ModelRates,
  type ObjectVersion,
  type ThreadId,
} from "@kraka/protocol";

export const accountUsageTables = `
CREATE TABLE IF NOT EXISTS quota_sources(instance TEXT PRIMARY KEY, binding TEXT NOT NULL, refresh INTEGER NOT NULL, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS quota_schedule(singleton INTEGER PRIMARY KEY CHECK(singleton=1), attempted INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS usage_records(thread TEXT NOT NULL, instance TEXT NOT NULL, session TEXT NOT NULL, scope TEXT NOT NULL, source TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(thread,instance,session,scope,source));
CREATE INDEX IF NOT EXISTS usage_records_observed ON usage_records(json_extract(data,'$.observedAt'));
CREATE TABLE IF NOT EXISTS usage_versions(thread TEXT PRIMARY KEY, version INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS thread_contexts(thread TEXT PRIMARY KEY, changed TEXT NOT NULL, data TEXT NOT NULL);
`;
export type QuotaSource = AccountQuotaSnapshot["source"];
type Outcome = NonNullable<AccountQuotaSnapshot["outcome"]>;
export type AccountBinding = {
  source: QuotaSource;
  registrationVersion: ObjectVersion;
  credentialKey: string | null;
};
type Ticket = { source: AccountBinding; refreshId: number; revision: number };
export type QuotaObservation = Ticket & {
  mode: "full" | "partial";
  observedAt: number;
  attemptedAt: number;
  windows: readonly QuotaWindow[];
  planType?: string | null;
  credits?: QuotaCredits | null;
  outcome: Outcome;
};
function empty(source: QuotaSource): AccountQuotaSnapshot {
  return {
    source,
    version: 0,
    windows: [],
    lastSuccessAt: null,
    lastAttemptAt: null,
    outcome: null,
    state: { kind: "neverObserved" },
  };
}
function atTime(snapshot: AccountQuotaSnapshot, now: number): AccountQuotaSnapshot {
  const windows = snapshot.windows.map((w) => ({
    ...w,
    stale: snapshot.state.kind === "stale" || (w.resetAt !== null && now >= w.resetAt),
  }));
  return {
    ...snapshot,
    windows,
    state:
      snapshot.state.kind === "fresh" && windows.some((w) => w.stale)
        ? { kind: "stale", reason: "resetReached" }
        : snapshot.state,
  };
}
export type PriceTable = { models: ModelRates["models"]; version: ObjectVersion };
type Fact = Omit<UsageBucket, "unpricedRecords" | "priceVersion" | "priceSource"> & {
  priceSource: "reported" | "providerEstimated" | "unknown";
};
type Counters = UsageBucket["counters"];
type Stated = Pick<Fact, "model" | "counters" | "amount" | "currency" | "priceSource">;
const priced = ["uncachedInput", "cacheRead", "cacheWrite", "output"] as const;
const counted = [...priced, "reasoning", "total"] as const;
export type UsagePrice = Pick<
  UsageBucket,
  "amount" | "currency" | "priceSource" | "priceVersion"
> & {
  kinds: { input: number; cacheRead: number; cacheWrite: number; output: number } | null;
  savings: number | null;
};
function estimate(
  stated: Stated,
  table: PriceTable | null,
  priceSource: "custom" | "catalog",
): UsagePrice | null {
  const price = table && Object.hasOwn(table.models, stated.model) && table.models[stated.model];
  if (!price || !table) return null;
  const parts = { uncachedInput: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
  for (const key of priced) {
    const n = stated.counters[key],
      rate = price[key];
    if (n === 0) continue;
    if (n === null || rate === undefined) return null;
    parts[key] = (n * rate) / 1_000_000;
  }
  const amount = parts.uncachedInput + parts.cacheRead + parts.cacheWrite + parts.output;
  if (!Number.isFinite(amount)) return null;
  const read = stated.counters.cacheRead;
  const saved =
    read === null || price.uncachedInput === undefined || price.cacheRead === undefined
      ? null
      : Math.max(0, (read * (price.uncachedInput - price.cacheRead)) / 1_000_000);
  return {
    amount,
    currency: price.currency,
    priceSource,
    priceVersion: table.version,
    kinds: {
      input: parts.uncachedInput,
      cacheRead: parts.cacheRead,
      cacheWrite: parts.cacheWrite,
      output: parts.output,
    },
    savings: saved !== null && Number.isFinite(saved) ? saved : null,
  };
}
export function priceUsage(
  stated: Stated,
  custom: PriceTable | null,
  catalog: PriceTable | null,
): UsagePrice {
  const chosen = estimate(stated, custom, "custom");
  if (chosen) return chosen;
  if (stated.priceSource !== "unknown" && stated.amount !== null && stated.currency)
    return {
      amount: stated.amount,
      currency: stated.currency,
      priceSource: stated.priceSource,
      priceVersion: null,
      kinds: null,
      savings: null,
    };
  return (
    estimate(stated, catalog, "catalog") ?? {
      amount: null,
      currency: null,
      priceSource: "unknown",
      priceVersion: null,
      kinds: null,
      savings: null,
    }
  );
}
function priceBucket(
  fact: Fact,
  custom: PriceTable | null,
  catalog: PriceTable | null,
): UsageBucket {
  const { kinds: _kinds, savings: _savings, ...price } = priceUsage(fact, custom, catalog);
  return { ...fact, ...price, unpricedRecords: price.amount === null ? 1 : 0 };
}
export const noCounters = (): Counters => ({
  uncachedInput: null,
  cacheRead: null,
  cacheWrite: null,
  output: null,
  reasoning: null,
  total: null,
});
export function countedTotal(counters: Counters) {
  if (counters.total !== null) return counters.total;
  const parts = priced.map((key) => counters[key]);
  return parts.every((part) => part !== null)
    ? parts.reduce<number>((sum, part) => sum + (part ?? 0), 0)
    : null;
}
export function addCounters(into: Counters, counters: Counters) {
  for (const key of counted) {
    const value = key === "total" ? countedTotal(counters) : counters[key];
    if (value !== null) into[key] = (into[key] ?? 0) + value;
  }
  return priced.every((key) => counters[key] !== null);
}
export const sessionCostSource = (currency: string, priceSource: string) =>
  JSON.stringify(["sessionCost", currency, priceSource]);
const factSchema = v.strictObject({
  ...UsageBucketSchema.entries,
  priceSource: v.picklist(["reported", "providerEstimated", "unknown"]),
});
export function roundUsage(buckets: readonly UsageBucket[]): RoundUsage[] {
  const rounds = new Map<RoundUsage["roundId"], { round: UsageBucket[]; steps: UsageBucket[] }>();
  for (const bucket of buckets) {
    if (bucket.scope.kind === "session") continue;
    const held = rounds.get(bucket.scope.roundId) ?? { round: [], steps: [] };
    rounds.set(bucket.scope.roundId, held);
    (bucket.scope.kind === "round" ? held.round : held.steps).push(bucket);
  }
  return [...rounds].map(([roundId, held]) => {
    const basis = held.round.length ? ("round" as const) : ("steps" as const);
    const records = basis === "round" ? held.round : held.steps;
    const counters = noCounters();
    const currencies = new Set<string>();
    let amount = 0,
      unpriced = false,
      incomplete = false;
    for (const record of records) {
      if (!addCounters(counters, record.counters)) incomplete = true;
      if (record.amount === null || record.currency === null) unpriced = true;
      else {
        amount += record.amount;
        currencies.add(record.currency);
      }
    }
    const [currency] = currencies;
    const summed =
      !unpriced && currencies.size === 1 && currency !== undefined && Number.isFinite(amount);
    return {
      roundId,
      basis,
      records: records.length,
      counters,
      amount: summed ? amount : null,
      currency: summed ? currency : null,
      incomplete: incomplete || !summed,
    };
  });
}
export type ObservedUsage = {
  threadId: ThreadId;
  instanceId: UsageBucket["instanceId"];
  observedAt: number;
  model: string;
  uncachedInput: number | null;
  cacheRead: number | null;
  cacheWrite: number | null;
  output: number | null;
  reasoning: number | null;
  total: number | null;
  amount: number | null;
  currency: string | null;
  priceSource: Fact["priceSource"];
};
export class AccountUsageStore {
  private readonly usageListeners = new Set<(thread: ThreadId, version: number) => void>();
  constructor(private db: Database) {}
  onUsage(listener: (thread: ThreadId, version: number) => void) {
    this.usageListeners.add(listener);
    return () => {
      this.usageListeners.delete(listener);
    };
  }
  usageVersion(thread: ThreadId) {
    return (
      this.db
        .query<{ version: number }, [string]>("SELECT version FROM usage_versions WHERE thread=?")
        .get(thread)?.version ?? 0
    );
  }
  usageChanged(thread: ThreadId) {
    this.db.run(
      "INSERT INTO usage_versions VALUES(?,1) ON CONFLICT(thread) DO UPDATE SET version=version+1",
      [thread],
    );
    const version = this.usageVersion(thread);
    for (const listener of [...this.usageListeners]) listener(thread, version);
  }
  private row(instance: string) {
    return this.db
      .query<{ binding: string; refresh: number; data: string }, [string]>(
        "SELECT binding,refresh,data FROM quota_sources WHERE instance=?",
      )
      .get(instance);
  }
  previousAccount(instance: string, registrationVersion: string, credentialKey: string | null) {
    const row = this.row(instance);
    if (!row) return null;
    const binding = v.parse(
      v.object({ registrationVersion: v.string(), credentialKey: v.nullable(v.string()) }),
      JSON.parse(row.binding),
    );
    return binding.registrationVersion === registrationVersion &&
      binding.credentialKey === credentialKey
      ? v.parse(AccountQuotaSnapshotSchema, JSON.parse(row.data)).source.account
      : null;
  }
  bind(binding: AccountBinding) {
    const id = binding.source.instanceId,
      key = canonicalJson(binding);
    this.db.run(
      `INSERT INTO quota_sources VALUES(?,?,0,?) ON CONFLICT(instance) DO UPDATE SET binding=excluded.binding, refresh=0,data=excluded.data WHERE quota_sources.binding<>excluded.binding`,
      [id, key, JSON.stringify(empty(binding.source))],
    );
  }
  read(binding: AccountBinding, now: number) {
    const row = this.row(binding.source.instanceId);
    return atTime(
      row?.binding === canonicalJson(binding)
        ? v.parse(AccountQuotaSnapshotSchema, JSON.parse(row.data))
        : empty(binding.source),
      now,
    );
  }
  begin(binding: AccountBinding, attemptedAt: number): Ticket {
    return this.db.transaction(() => {
      const row = this.row(binding.source.instanceId);
      if (!row || row.binding !== canonicalJson(binding)) throw Error("Quota binding changed");
      const snapshot = v.parse(AccountQuotaSnapshotSchema, JSON.parse(row.data));
      this.db.run("UPDATE quota_sources SET refresh=refresh+1,data=? WHERE instance=?", [
        JSON.stringify({ ...snapshot, lastAttemptAt: attemptedAt }),
        binding.source.instanceId,
      ]);
      return { source: binding, refreshId: row.refresh + 1, revision: snapshot.version };
    })();
  }
  applyQuotaObservation(observation: QuotaObservation) {
    const { source, refreshId, revision, outcome, attemptedAt, observedAt } = observation;
    return this.db.transaction(() => {
      const row = this.row(source.source.instanceId);
      if (!row || row.binding !== canonicalJson(source) || row.refresh !== refreshId) return false;
      const prior = v.parse(AccountQuotaSnapshotSchema, JSON.parse(row.data));
      if (prior.version !== revision) return false;
      const success = outcome === "success",
        windows = new Map(
          (success && observation.mode === "full" ? [] : prior.windows).map((w) => [w.id, w]),
        );
      if (success)
        for (const w of observation.windows) windows.set(w.id, { ...w, observedAt, stale: false });
      const planType =
          success && observation.planType !== undefined ? observation.planType : prior.planType,
        credits =
          success && observation.credits !== undefined ? observation.credits : prior.credits;
      const snapshot = v.parse(AccountQuotaSnapshotSchema, {
        source: source.source,
        version: revision + 1,
        lastSuccessAt: success ? observedAt : prior.lastSuccessAt,
        lastAttemptAt: attemptedAt,
        outcome,
        state: success
          ? { kind: "fresh" }
          : { kind: prior.lastSuccessAt === null ? "unavailable" : "stale", reason: outcome },
        windows: [...windows.values()],
        ...(planType === undefined ? {} : { planType }),
        ...(credits === undefined ? {} : { credits }),
      });
      this.db.run("UPDATE quota_sources SET data=? WHERE instance=?", [
        JSON.stringify(snapshot),
        source.source.instanceId,
      ]);
      return true;
    })();
  }
  lastAutomaticAttempt() {
    return (
      this.db
        .query<{ attempted: number }, []>("SELECT attempted FROM quota_schedule WHERE singleton=1")
        .get()?.attempted ?? null
    );
  }
  attemptedAutomatically(at: number) {
    this.db.run("INSERT OR REPLACE INTO quota_schedule VALUES(1,?)", [at]);
  }
  recordUsage(fact: Fact) {
    const data = v.parse(factSchema, {
      ...fact,
      priceVersion: null,
      unpricedRecords: fact.amount === null ? 1 : 0,
    });
    const key = [
      fact.threadId,
      fact.instanceId,
      fact.nativeSessionId,
      canonicalJson(fact.scope),
      fact.sourceId,
    ];
    const prior = this.db
      .query<{ data: string }, string[]>(
        "SELECT data FROM usage_records WHERE thread=? AND instance=? AND session=? AND scope=? AND source=?",
      )
      .get(...key);
    const written = this.db.run(
      `INSERT INTO usage_records VALUES(?,?,?,?,?,?) ON CONFLICT(thread,instance,session,scope,source) DO UPDATE SET data=excluded.data WHERE json_extract(excluded.data,'$.observedAt') >= json_extract(usage_records.data,'$.observedAt')`,
      [...key, JSON.stringify(data)],
    ).changes;
    const stated = (record: unknown) =>
      canonicalJson({ ...v.parse(factSchema, record), observedAt: 0 });
    if (written && (!prior || stated(JSON.parse(prior.data)) !== stated(data)))
      this.usageChanged(fact.threadId);
  }
  sessionCost(
    session: Pick<UsageBucket, "threadId" | "instanceId" | "nativeSessionId">,
    currency: string,
    priceSource: "reported" | "providerEstimated",
  ) {
    const row = this.db
      .query<{ amount: number | null }, [string, string, string, string, string]>(
        "SELECT json_extract(data,'$.amount') AS amount FROM usage_records WHERE thread=? AND instance=? AND session=? AND scope=? AND source=?",
      )
      .get(
        session.threadId,
        session.instanceId,
        session.nativeSessionId,
        canonicalJson({ kind: "session" }),
        sessionCostSource(currency, priceSource),
      );
    return row?.amount ?? null;
  }
  observedBetween(from: number, to: number) {
    return this.db
      .query<ObservedUsage, [number, number]>(
        `SELECT u.thread AS threadId, u.instance AS instanceId,
          json_extract(u.data,'$.observedAt') AS observedAt,
          json_extract(u.data,'$.model') AS model,
          json_extract(u.data,'$.counters.uncachedInput') AS uncachedInput,
          json_extract(u.data,'$.counters.cacheRead') AS cacheRead,
          json_extract(u.data,'$.counters.cacheWrite') AS cacheWrite,
          json_extract(u.data,'$.counters.output') AS output,
          json_extract(u.data,'$.counters.reasoning') AS reasoning,
          json_extract(u.data,'$.counters.total') AS total,
          json_extract(u.data,'$.amount') AS amount,
          json_extract(u.data,'$.currency') AS currency,
          json_extract(u.data,'$.priceSource') AS priceSource
        FROM usage_records u
        WHERE json_extract(u.data,'$.observedAt')>=? AND json_extract(u.data,'$.observedAt')<?
          AND json_extract(u.data,'$.scope.kind')<>'session'
          AND NOT (json_extract(u.data,'$.scope.kind')='step' AND EXISTS(
            SELECT 1 FROM usage_records r WHERE r.thread=u.thread
              AND json_extract(r.data,'$.scope.kind')='round'
              AND json_extract(r.data,'$.scope.roundId')=json_extract(u.data,'$.scope.roundId')))
        ORDER BY json_extract(u.data,'$.observedAt'), u.rowid`,
      )
      .all(from, to);
  }
  buckets(threadId: ThreadId, custom: PriceTable | null, catalog: PriceTable | null = null) {
    return this.db
      .query<{ data: string }, [string]>(
        "SELECT data FROM usage_records WHERE thread=? ORDER BY rowid",
      )
      .all(threadId)
      .map((row) => priceBucket(v.parse(factSchema, JSON.parse(row.data)), custom, catalog));
  }
}

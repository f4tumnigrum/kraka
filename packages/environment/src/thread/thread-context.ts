import * as v from "valibot";
import {
  ObjectVersionSchema,
  ThreadContextSchema,
  comparePositions,
  type ExecutorInstanceId,
  type ObjectChange,
  type SyncPosition,
  type ThreadContext,
  type ThreadId,
} from "@kraka/protocol";
import type { EnvironmentStore } from "../store/store";

export const ASSUMED_WINDOW_TOKENS = 128000;

export type ContextObservation = {
  threadId: ThreadId;
  instanceId: ExecutorInstanceId;
  model: string;
  usedTokens?: number | null | undefined;
  windowTokens?: number | null | undefined;
  catalogWindowTokens?: number | null | undefined;
  autoCompactAt?: number | null | undefined;
  observedAt: number;
};

const count = (value: number | null | undefined) =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;

function saved(store: EnvironmentStore, threadId: ThreadId) {
  const row = store.db
    .query<{ changed: string; data: string }, [string]>(
      "SELECT changed,data FROM thread_contexts WHERE thread=?",
    )
    .get(threadId);
  return row
    ? { changed: row.changed, context: v.parse(ThreadContextSchema, JSON.parse(row.data)) }
    : null;
}

function save(store: EnvironmentStore, prior: ThreadContext | null, next: ThreadContext) {
  const { observedAt: _then, version: _old, ...before } = prior ?? next;
  const { observedAt: _now, version: _new, ...after } = next;
  if (prior && Bun.deepEquals(before, after)) return false;
  store.db.transaction(() => {
    store.db.run(
      "INSERT INTO thread_contexts VALUES(?,?,?) ON CONFLICT(thread) DO UPDATE SET changed=excluded.changed,data=excluded.data",
      [next.threadId, store.sync.advanceClock(), JSON.stringify(next)],
    );
  })();
  store.sync.notify();
  return true;
}

const following = (prior: ThreadContext | null) =>
  v.parse(ObjectVersionSchema, String(prior ? BigInt(prior.version) + 1n : 1n));

export function readThreadContext(store: EnvironmentStore, threadId: ThreadId) {
  return saved(store, threadId)?.context ?? null;
}

export function observeThreadContext(store: EnvironmentStore, observed: ContextObservation) {
  const held = saved(store, observed.threadId)?.context ?? null;
  const prior =
    held && held.instanceId === observed.instanceId && held.model === observed.model ? held : null;
  const reported = count(observed.windowTokens),
    catalog = count(observed.catalogWindowTokens);
  const window =
    reported !== null && reported > 0
      ? { windowTokens: reported, windowSource: "reported" as const }
      : prior?.windowSource === "reported"
        ? { windowTokens: prior.windowTokens, windowSource: prior.windowSource }
        : catalog !== null && catalog > 0
          ? { windowTokens: catalog, windowSource: "catalog" as const }
          : { windowTokens: ASSUMED_WINDOW_TOKENS, windowSource: "estimated" as const };
  return save(
    store,
    held,
    v.parse(ThreadContextSchema, {
      threadId: observed.threadId,
      instanceId: observed.instanceId,
      model: observed.model,
      usedTokens:
        observed.usedTokens === undefined
          ? (prior?.usedTokens ?? null)
          : count(observed.usedTokens),
      ...window,
      autoCompactAt:
        observed.autoCompactAt === undefined
          ? (prior?.autoCompactAt ?? null)
          : count(observed.autoCompactAt),
      observedAt: observed.observedAt,
      version: following(held),
    }),
  );
}

export function resetThreadContext(
  store: EnvironmentStore,
  threadId: ThreadId,
  usedTokens: number | null,
  observedAt: number,
) {
  const held = saved(store, threadId)?.context ?? null;
  if (!held) return false;
  return save(
    store,
    held,
    v.parse(ThreadContextSchema, {
      ...held,
      usedTokens: count(usedTokens),
      observedAt: Math.max(observedAt, held.observedAt),
      version: following(held),
    }),
  );
}

export function contextChanges(
  store: EnvironmentStore,
  threadId: ThreadId,
  after: SyncPosition | null,
  through: SyncPosition,
): ObjectChange[] {
  const held = saved(store, threadId);
  if (
    !held ||
    comparePositions(held.changed, through) > 0 ||
    (after !== null && comparePositions(held.changed, after) <= 0)
  )
    return [];
  return [{ kind: "thread.context", context: held.context }];
}

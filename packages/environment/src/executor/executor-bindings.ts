import * as v from "valibot";
import {
  canonicalJson,
  AdapterFamilySchema,
  DeliveryIdSchema,
  NativeSessionIdSchema,
  AttemptIdSchema,
  ExecutorInstanceIdSchema,
  ObjectVersionSchema,
  ThreadIdSchema,
  comparePositions,
  type ObjectChange,
  type SyncPosition,
  type ThreadId,
  type Round,
} from "@kraka/protocol";
import type { EnvironmentStore } from "../store/store";
import { frozenInput } from "../thread/input-store";
const schema = v.object({
  family: AdapterFamilySchema,
  instanceId: ExecutorInstanceIdSchema,
  nativeSessionId: NativeSessionIdSchema,
  attemptId: AttemptIdSchema,
  threadId: ThreadIdSchema,
  epoch: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
  context: v.string(),
});
export type ExecutorBinding = v.InferOutput<typeof schema>;
export { schema as ExecutorBindingSchema };
export function savedBinding(store: EnvironmentStore, thread: ThreadId) {
  const row = store.db
    .query<{ data: string }, [string]>(
      "SELECT data FROM codex_bindings WHERE thread=? ORDER BY epoch DESC LIMIT 1",
    )
    .get(thread);
  return row ? v.parse(schema, JSON.parse(row.data)) : null;
}
export function replaceBinding(
  store: EnvironmentStore,
  expected: ExecutorBinding | null,
  next: ExecutorBinding,
  legacyEpoch = 0,
) {
  if (
    next.epoch !== (expected?.epoch ?? legacyEpoch) + 1 ||
    !Bun.deepEquals(savedBinding(store, next.threadId), expected)
  )
    return false;
  if (
    store.db.run("INSERT INTO codex_bindings VALUES(?,?,?)", [
      next.threadId,
      next.epoch,
      canonicalJson(next),
    ]).changes !== 1
  )
    return false;
  store.db.run(
    "INSERT INTO thread_session_changes VALUES(?,?) ON CONFLICT(thread) DO UPDATE SET changed=excluded.changed",
    [next.threadId, store.sync.advanceClock()],
  );
  store.sync.notify();
  return true;
}
export function sessionChanges(
  store: EnvironmentStore,
  threadId: ThreadId,
  after: SyncPosition | null,
  through: SyncPosition,
): ObjectChange[] {
  const saved = savedBinding(store, threadId);
  if (!saved) return [];
  const changed =
    store.db
      .query<{ changed: string }, [string]>(
        "SELECT changed FROM thread_session_changes WHERE thread=?",
      )
      .get(threadId)?.changed ?? null;
  if (
    changed !== null &&
    (comparePositions(changed, through) > 0 ||
      (after !== null && comparePositions(changed, after) <= 0))
  )
    return [];
  const { context: _context, ...binding } = saved;
  return [
    {
      kind: "thread.session",
      session: { threadId, binding, version: v.parse(ObjectVersionSchema, changed ?? "0") },
    },
  ];
}
export function latestFrozenSession(store: EnvironmentStore, round: Round) {
  const row = store.db
    .query<{ delivery: string }, [string]>(
      "SELECT d.id delivery FROM deliveries d JOIN rounds r ON d.round=r.id WHERE json_extract(r.data,'$.threadId')=? AND d.frozen IS NOT NULL ORDER BY r.rowid DESC,d.rowid DESC LIMIT 1",
    )
    .get(round.threadId);
  return row ? frozenInput(store, v.parse(DeliveryIdSchema, row.delivery))?.target : null;
}

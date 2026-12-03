import { mkdtempSync, realpathSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AttemptIdSchema,
  ContextOperationSchema,
  DeliveryIdSchema,
  ExecutorInstanceIdSchema,
  HostInstanceIdSchema,
  NativeSessionIdSchema,
  RoundSchema,
  SyncPositionSchema,
  ThreadIdSchema,
  type ContextOperationObservation,
} from "@kraka/protocol";
import { expect, test } from "bun:test";
import * as v from "valibot";
import type { AdapterEventEnvelope, AdapterEventPayload } from "../executor/adapter-events";
import type { ThreadSessionBinding } from "../executor/executor-records";
import { openStore } from "../store-features/composition";
import { openWriter } from "../store/writer";
import {
  contextChanges,
  observeThreadContext,
  readThreadContext,
  resetThreadContext,
} from "./thread-context";
import { readThreadUsage, recordUsageEvent } from "./thread-usage";

const limit = 30_000;
const threadId = v.parse(ThreadIdSchema, "thread");
const instanceId = v.parse(ExecutorInstanceIdSchema, "instance");
const position = (value: string) => v.parse(SyncPositionSchema, value);

async function scene(run: (store: ReturnType<typeof openStore>) => void | Promise<void>) {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "kraka-context-")));
  const lock = await openWriter(
    dir,
    v.parse(HostInstanceIdSchema, crypto.randomUUID()),
    performance.now() + 3000,
  );
  if (lock.kind !== "writer") throw Error(lock.kind);
  const store = openStore(lock.lease);
  try {
    await run(store);
  } finally {
    store.db.close(true);
    await lock.close();
    await rm(dir, { recursive: true, force: true });
  }
}
const head = (store: ReturnType<typeof openStore>) =>
  position(
    store.db.query<{ head: string }, []>("SELECT head FROM sync_meta WHERE id=1").get()?.head ??
      "0",
  );

test(
  "the context state keeps the latest size and prefers a reported window to the catalog and to the assumed one",
  () =>
    scene((store) => {
      let wakes = 0;
      store.sync.subscribe(() => wakes++);
      const observe = (more: Partial<Parameters<typeof observeThreadContext>[1]>) =>
        observeThreadContext(store, {
          threadId,
          instanceId,
          model: "model-a",
          observedAt: 10,
          ...more,
        });
      expect(readThreadContext(store, threadId)).toBeNull();
      expect(resetThreadContext(store, threadId, 5, 10)).toBe(false);
      expect(contextChanges(store, threadId, null, head(store))).toEqual([]);

      const before = head(store);
      expect(observe({ usedTokens: 1200 })).toBe(true);
      expect(wakes).toBe(1);
      expect<unknown>(readThreadContext(store, threadId)).toEqual({
        threadId,
        instanceId,
        model: "model-a",
        usedTokens: 1200,
        windowTokens: 128000,
        windowSource: "estimated",
        autoCompactAt: null,
        observedAt: 10,
        version: "1",
      });
      expect(contextChanges(store, threadId, null, head(store))).toHaveLength(1);
      expect(contextChanges(store, threadId, before, head(store))).toHaveLength(1);
      expect(contextChanges(store, threadId, head(store), head(store))).toEqual([]);
      expect(contextChanges(store, threadId, null, before)).toEqual([]);

      expect(observe({ usedTokens: 1200, observedAt: 99 })).toBe(false);
      expect(wakes).toBe(1);
      expect(readThreadContext(store, threadId)).toMatchObject({ observedAt: 10, version: "1" });

      expect(observe({ usedTokens: 1500, catalogWindowTokens: 64000, observedAt: 20 })).toBe(true);
      expect(readThreadContext(store, threadId)).toMatchObject({
        usedTokens: 1500,
        windowTokens: 64000,
        windowSource: "catalog",
        version: "2",
      });
      expect(
        observe({ windowTokens: 200000, catalogWindowTokens: 64000, autoCompactAt: 160000 }),
      ).toBe(true);
      expect(readThreadContext(store, threadId)).toMatchObject({
        usedTokens: 1500,
        windowTokens: 200000,
        windowSource: "reported",
        autoCompactAt: 160000,
        version: "3",
      });
      expect(observe({ usedTokens: 9000, catalogWindowTokens: 64000 })).toBe(true);
      expect(readThreadContext(store, threadId)).toMatchObject({
        usedTokens: 9000,
        windowTokens: 200000,
        windowSource: "reported",
        autoCompactAt: 160000,
        version: "4",
      });
      expect(observe({ usedTokens: null })).toBe(true);
      expect(readThreadContext(store, threadId)).toMatchObject({ usedTokens: null, version: "5" });

      expect(observe({ model: "model-b", usedTokens: 300 })).toBe(true);
      expect(readThreadContext(store, threadId)).toMatchObject({
        model: "model-b",
        usedTokens: 300,
        windowTokens: 128000,
        windowSource: "estimated",
        autoCompactAt: null,
        version: "6",
      });
      expect(resetThreadContext(store, threadId, 120, 5)).toBe(true);
      expect(readThreadContext(store, threadId)).toMatchObject({
        usedTokens: 120,
        observedAt: 10,
        version: "7",
      });
    }),
  limit,
);

test(
  "a finished compact resets the context size to what the executor reports after it, and a clear to unknown",
  () =>
    scene((store) => {
      const { context } = store.services;
      const accept = (action: "compact" | "clear", id: string) => {
        const operation = v.parse(ContextOperationSchema, {
          action,
          threadId,
          deliveryId: id,
          version: "1",
          state: { kind: "accepted", acceptedAt: 100 },
        });
        store.db.transaction(() => store.sync.record([], { context: operation }))();
        return operation.deliveryId;
      };
      const finish = (
        state: Extract<ContextOperationObservation, { action: "compact" }>["state"],
      ) =>
        context.observe({
          action: "compact",
          threadId,
          deliveryId: accept("compact", crypto.randomUUID()),
          state,
        });
      const completed = {
        kind: "completed",
        completedAt: 120,
        summary: null,
        firstKeptEntryId: null,
      } as const;
      observeThreadContext(store, {
        threadId,
        instanceId,
        model: "m",
        usedTokens: 9600,
        observedAt: 110,
      });

      finish({ ...completed, beforeTokens: 9600, afterTokens: 3850 });
      expect(readThreadContext(store, threadId)).toMatchObject({
        usedTokens: 3850,
        observedAt: 120,
        version: "2",
      });
      const stored = store.db
        .query<{ data: string }, []>("SELECT data FROM sync_context_operations")
        .all()
        .map((row) => v.parse(ContextOperationSchema, JSON.parse(row.data)).state);
      expect(stored).toMatchObject([{ kind: "completed", beforeTokens: 9600, afterTokens: 3850 }]);

      finish({ ...completed, beforeTokens: 4200 });
      expect(readThreadContext(store, threadId)).toMatchObject({ usedTokens: null, version: "3" });
      observeThreadContext(store, {
        threadId,
        instanceId,
        model: "m",
        usedTokens: 700,
        observedAt: 130,
      });
      finish({ kind: "failed", failedAt: 140, reason: "refused" });
      expect(readThreadContext(store, threadId)).toMatchObject({ usedTokens: 700, version: "4" });

      context.observe({
        action: "clear",
        threadId,
        deliveryId: accept("clear", crypto.randomUUID()),
        state: {
          kind: "completed",
          completedAt: 150,
          nativeSessionId: v.parse(NativeSessionIdSchema, "next"),
        },
      });
      expect(readThreadContext(store, threadId)).toMatchObject({
        usedTokens: null,
        observedAt: 150,
        version: "5",
      });
    }),
  limit,
);

test(
  "a round priced from the session total costs what the total rose by, and each usage change raises the version",
  () =>
    scene((store) => {
      const attemptId = v.parse(AttemptIdSchema, "attempt");
      const session = v.parse(NativeSessionIdSchema, "native");
      const binding: ThreadSessionBinding = {
        family: "claude-code",
        instanceId,
        nativeSessionId: session,
        epoch: 1,
        threadId,
        attemptId,
      };
      const round = (id: string) =>
        v.parse(RoundSchema, {
          id,
          threadId,
          messageId: "message-" + id,
          place: "1",
          version: "1",
          attempt: {
            attemptId,
            deliveryId: v.parse(DeliveryIdSchema, "delivery-" + id),
            phase: { kind: "filed", gate: "eligible" },
          },
        });
      const heard: number[] = [];
      store.services.accountUsage.onUsage((thread, version) => {
        if (thread === threadId) heard.push(version);
      });
      const report = (
        id: string,
        total: number,
        fresh: boolean,
        more: Partial<Extract<AdapterEventPayload, { kind: "usageUpdated" }>> = {},
      ) => {
        const event: AdapterEventEnvelope = {
          family: "claude-code",
          instanceId,
          sessionId: session,
          epoch: 1,
          eventId: id,
          payload: {
            kind: "usageUpdated",
            sourceId: "result-" + id,
            attemptId,
            scope: "round",
            counters: {
              uncachedInput: 100,
              cacheRead: 20,
              cacheWrite: 0,
              output: 30,
              reasoning: 5,
            },
            cost: null,
            currency: "USD",
            priceSource: "estimated",
            sessionCost: { total, fresh },
            ...more,
          },
        };
        return recordUsageEvent(store, binding, round(id), "model-a", event, 1000);
      };
      const settle = (amount: number) =>
        store.services.accountUsage.recordUsage({
          instanceId,
          threadId,
          nativeSessionId: session,
          scope: { kind: "session" },
          sourceId: JSON.stringify(["sessionCost", "USD", "providerEstimated"]),
          model: "model-a",
          observedAt: 1000,
          counters: {
            uncachedInput: null,
            cacheRead: null,
            cacheWrite: null,
            output: null,
            reasoning: null,
            total: null,
          },
          amount,
          currency: "USD",
          priceSource: "providerEstimated",
        });
      const rounds = () =>
        Object.fromEntries(
          (readThreadUsage(store, threadId).rounds ?? []).map((entry) => [entry.roundId, entry]),
        );

      expect(readThreadUsage(store, threadId)).toMatchObject({
        version: 0,
        rounds: [],
        buckets: [],
      });
      expect(report("one", 0.25, true)).toBe(true);
      settle(0.25);
      expect(report("two", 0.4, false)).toBe(true);
      settle(0.4);
      expect(report("three", 0.1, false)).toBe(true);
      expect(report("three", 0.1, false)).toBe(true);
      expect(heard).toEqual([1, 2, 3, 4, 5]);
      expect(rounds()).toMatchObject({
        one: {
          basis: "round",
          records: 1,
          counters: {
            uncachedInput: 100,
            cacheRead: 20,
            cacheWrite: 0,
            output: 30,
            reasoning: 5,
            total: 150,
          },
          amount: 0.25,
          currency: "USD",
          incomplete: false,
        },
        two: { amount: 0.15, currency: "USD", incomplete: false },
        three: { amount: 0.1, currency: "USD", incomplete: false },
      });
      expect(
        readThreadUsage(store, threadId).buckets.find(
          (bucket) => bucket.scope.kind === "round" && bucket.scope.roundId === "two",
        ),
      ).toMatchObject({ amount: 0.15, priceSource: "providerEstimated", unpricedRecords: 0 });
      expect(readThreadUsage(store, threadId).version).toBe(5);

      store.db.run("DELETE FROM usage_records WHERE scope=?", ['{"kind":"session"}']);
      expect(report("four", 0.9, false)).toBe(true);
      expect(rounds().four).toMatchObject({ amount: null, currency: null, incomplete: true });
      expect(
        report("five", 0, true, {
          scope: "step",
          sourceId: "step-a",
          counters: { uncachedInput: 7, output: 3 },
          cost: 0.5,
          priceSource: "reported",
        }),
      ).toBe(true);
      expect(
        report("five", 0, true, {
          scope: "step",
          sourceId: "step-b",
          counters: { uncachedInput: 1, cacheRead: 0, cacheWrite: 0, output: 1, total: 2 },
          cost: 0.25,
          priceSource: "reported",
        }),
      ).toBe(true);
      expect<unknown>(rounds().five).toEqual({
        roundId: "five",
        basis: "steps",
        records: 2,
        counters: {
          uncachedInput: 8,
          cacheRead: 0,
          cacheWrite: 0,
          output: 4,
          reasoning: null,
          total: 2,
        },
        amount: 0.75,
        currency: "USD",
        incomplete: true,
      });
    }),
  limit,
);

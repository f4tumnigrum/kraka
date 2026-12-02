import { createHash } from "node:crypto";
import * as v from "valibot";
import {
  ReasoningHistoryItemSchema,
  TimelineItemIdSchema,
  type NativeItemId,
  type NativeRootTurnId,
  type ReasoningHistoryItem,
  type RoundId,
  type SyncPosition,
} from "@kraka/protocol";
import type { ThreadSessionBinding } from "../executor/executor-records";
import type { EnvironmentStore } from "../store/store";

export const REASONING_TEXT_LIMIT = 65_536;
const streamedWriteIntervalMs = 200;

type Entry = {
  text: string;
  truncated: boolean;
  final: boolean;
  createdAt: number;
  createdPosition: SyncPosition;
  eventId: string;
  root: NativeRootTurnId | null;
  stored: ReasoningHistoryItem | null;
  storedAt: number;
};

function head(text: string) {
  if (text.length <= REASONING_TEXT_LIMIT) return { text, truncated: false };
  const last = text.charCodeAt(REASONING_TEXT_LIMIT - 1);
  const end = last >= 0xd800 && last <= 0xdbff ? REASONING_TEXT_LIMIT - 1 : REASONING_TEXT_LIMIT;
  return { text: text.slice(0, end), truncated: true };
}

export function turnReasoning(
  store: Pick<EnvironmentStore, "db" | "sync">,
  binding: Pick<
    ThreadSessionBinding,
    "threadId" | "attemptId" | "instanceId" | "nativeSessionId" | "epoch"
  >,
  roundId: RoundId,
  options: { streamed: boolean; now?: () => number },
) {
  const now = options.now ?? Date.now;
  const items = new Map<NativeItemId, Entry>();
  const identity = (itemId: NativeItemId) =>
    v.parse(
      TimelineItemIdSchema,
      `reasoning-${createHash("sha256")
        .update(
          JSON.stringify([
            binding.instanceId,
            binding.nativeSessionId,
            binding.epoch,
            binding.attemptId,
            itemId,
          ]),
        )
        .digest("hex")
        .slice(0, 40)}`,
    );
  const save = (itemId: NativeItemId, entry: Entry) => {
    const prior = entry.stored;
    const state = entry.final ? "final" : "streaming";
    if (
      prior &&
      prior.text === entry.text &&
      prior.state === state &&
      prior.truncated === entry.truncated
    )
      return;
    const item = v.parse(ReasoningHistoryItemSchema, {
      kind: "reasoning",
      id: prior?.id ?? identity(itemId),
      threadId: binding.threadId,
      source: prior?.source ?? {
        instanceId: binding.instanceId,
        nativeSessionId: binding.nativeSessionId,
        epoch: binding.epoch,
        eventId: entry.eventId,
        sourceId: itemId,
        itemId,
      },
      assignment: prior?.assignment ?? {
        kind: "attempt",
        attemptId: binding.attemptId,
        relationship: entry.root
          ? { kind: "root", nativeRootTurnId: entry.root }
          : { kind: "item", nativeItemId: itemId },
      },
      text: entry.text,
      state,
      truncated: entry.truncated,
      createdAt: prior?.createdAt ?? entry.createdAt,
      createdPosition: prior?.createdPosition ?? entry.createdPosition,
      version: String(BigInt(prior?.version ?? 0) + 1n),
    });
    store.db.transaction(() => {
      store.sync.record([{ objectType: "timelineItem", value: item }], { round: roundId });
    })();
    entry.stored = item;
    entry.storedAt = now();
    store.sync.notify();
  };
  const open = (
    itemId: NativeItemId,
    origin: { eventId: string; root: NativeRootTurnId | null },
  ) => {
    const known = items.get(itemId);
    if (known) return known;
    const saved = store.sync.timelineItem(binding.threadId, identity(itemId));
    const stored = saved?.kind === "reasoning" ? saved : null;
    const entry: Entry = {
      text: stored?.text ?? "",
      truncated: stored?.truncated ?? false,
      final: stored?.state === "final",
      createdAt: now(),
      createdPosition: store.sync.nextPosition(),
      ...origin,
      stored,
      storedAt: 0,
    };
    items.set(itemId, entry);
    return entry;
  };
  const append = (
    itemId: NativeItemId,
    text: string,
    final: string | null,
    origin: { eventId: string; root: NativeRootTurnId | null },
  ) => {
    const entry = open(itemId, origin);
    if (entry.final && final === null) return;
    const next = head(final ?? entry.text + text);
    entry.text = next.text;
    entry.truncated = final === null ? entry.truncated || next.truncated : next.truncated;
    if (final !== null) entry.final = true;
    if (!entry.text && !entry.stored) return;
    if (
      entry.final ||
      (options.streamed && (!entry.stored || now() - entry.storedAt >= streamedWriteIntervalMs))
    )
      save(itemId, entry);
  };
  return Object.assign(append, {
    finish() {
      for (const [itemId, entry] of items) {
        if (entry.final) continue;
        entry.final = true;
        if (entry.text || entry.stored) save(itemId, entry);
      }
    },
  });
}

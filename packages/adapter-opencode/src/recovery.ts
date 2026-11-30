import type {
  HistoryPage,
  InstalledCursor,
  OpenCodeBinding,
  OpenCodeEvent,
  OpenCodeHistoryRow,
  RecoveredHistory,
  RecoveredItem,
  RecoveryGap,
  RecoveryLease,
} from "./native";
import { historyRow } from "./wire";

/** A recovery read pages at most this far before it reports the rest as a gap. */
export const recoveryPageLimit = 256;
/** Events buffered past this count overflow. The dropped tail is a gap that history must cover. */
export const recoveryBufferLimit = 2048;
export const contentKey = (assistant: string, ordinal: number, role: "assistant" | "reasoning") =>
  JSON.stringify([assistant, ordinal, role === "assistant" ? "text" : "reasoning"]);

function eventKey(e: OpenCodeEvent) {
  const role = e.type.startsWith("session.reasoning.") ? "reasoning" : "assistant";
  return e.data.assistantMessageID !== undefined &&
    e.data.ordinal !== undefined &&
    /^session\.(text|reasoning)\./.test(e.type)
    ? contentKey(e.data.assistantMessageID, e.data.ordinal, role)
    : null;
}

/**
 * Merges the persisted pages of one native session with the events buffered since its stream was
 * resubscribed. The caller subscribes and starts buffering before it calls this. Facts merge by
 * native message, ordinal and kind, and a higher row version replaces a lower one. A final body is
 * returned once. Deltas that were never received are reported as a gap, never reconstructed.
 */
export async function recoverHistory(input: {
  lease: RecoveryLease;
  binding: OpenCodeBinding;
  installedCursor: InstalledCursor;
  readPages: (cursor: string | null) => Promise<HistoryPage>;
  /** Read after the last page returns, so events that arrive during a held page are included. */
  bufferedEvents: () => readonly OpenCodeEvent[];
  /** True when buffered events were dropped. History is then the only source for that stretch. */
  overflowed?: boolean;
}): Promise<RecoveredHistory> {
  const { lease, binding, installedCursor: cursor } = input;
  const gaps: RecoveryGap[] = [];
  const rows = new Map<string, OpenCodeHistoryRow>();
  let complete = true,
    position: string | null = null;
  const seen = new Set<string>();
  for (let pages = 0; ; pages++) {
    let page: HistoryPage;
    try {
      page = await input.readPages(position);
    } catch (error) {
      complete = false;
      gaps.push({
        kind: "page",
        subject: position ?? "start",
        reason: error instanceof Error ? error.message : "History page unavailable",
      });
      break;
    }
    for (const raw of page.rows) {
      const row = historyRow(raw);
      if (!row) continue;
      const prior = rows.get(row.id);
      if (!prior || (row.version ?? 0) >= (prior.version ?? 0)) rows.set(row.id, row);
    }
    if (page.next === null) break;
    if (seen.has(page.next) || pages + 1 >= recoveryPageLimit) {
      complete = false;
      gaps.push({ kind: "page", subject: page.next, reason: "History paging did not end" });
      break;
    }
    seen.add(page.next);
    position = page.next;
  }
  if (input.overflowed)
    gaps.push({
      kind: "overflow",
      subject: binding.nativeSessionId,
      reason: "Live events overflowed while history was read",
    });

  // History first: a persisted final body is authoritative for its message.
  const finals = new Map<string, RecoveredItem>();
  for (const row of rows.values()) {
    if (row.type !== "assistant" || !row.parts) continue;
    for (const part of row.parts) {
      const role =
        part.type === "text" ? "assistant" : part.type === "reasoning" ? "reasoning" : null;
      if (!role || (part.final === false && row.time?.completed === undefined)) continue;
      const key = contentKey(row.id, part.ordinal, role);
      finals.set(key, {
        key,
        assistantMessageId: row.id,
        parentId: row.parentID ?? null,
        ordinal: part.ordinal,
        role,
        text: part.text,
        publish: cursor.finals.get(key) !== part.text,
      });
    }
  }
  // Then the buffer. Each native event is kept once, and a final that history settled is dropped.
  const events: OpenCodeEvent[] = [];
  const kept = new Set<string>();
  const received = new Map(cursor.partials);
  for (const event of input.bufferedEvents()) {
    if (cursor.events.has(event.id) || kept.has(event.id)) continue;
    kept.add(event.id);
    const key = eventKey(event);
    if (key && event.type.endsWith(".delta") && event.data.delta !== undefined)
      received.set(key, (received.get(key) ?? "") + event.data.delta);
    if (key && event.type.endsWith(".ended") && event.data.text !== undefined) {
      const settled = finals.get(key);
      if (settled) {
        // The same final on both paths is one body. History wins a disagreement.
        continue;
      }
      if (cursor.finals.get(key) === event.data.text) continue;
    }
    if (key && finals.has(key) && event.type.endsWith(".delta")) continue;
    events.push(event);
  }
  const finalText = new Map<string, string>();
  for (const [key, item] of finals) finalText.set(key, item.text);
  for (const event of events) {
    const key = eventKey(event);
    if (key && event.type.endsWith(".ended") && event.data.text !== undefined)
      finalText.set(key, event.data.text);
  }
  for (const [key, text] of finalText) {
    if (cursor.finals.get(key) === text) continue;
    // Every byte of the body must have arrived as a delta for the stream to be whole.
    if ((received.get(key) ?? "") !== text)
      gaps.push({ kind: "delta", subject: key, reason: "Streamed progress was not received" });
  }
  return {
    lease,
    binding,
    rows: [...rows.values()],
    items: [...finals.values()],
    events,
    gaps,
    complete,
  };
}

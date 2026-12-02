import type { Database } from "bun:sqlite";
import * as v from "valibot";
import {
  keyString,
  ObjectVersionSchema,
  rowKey,
  ThreadSchema,
  type HistoryRow,
  type Thread,
  type ThreadId,
} from "@kraka/protocol";
import { decodeJournalRow } from "./journal-row";

function recorded(db: Database, source: ThreadId, row: HistoryRow): HistoryRow | null {
  const found = db
    .query<{ payload: string | null }, [string, string]>(
      "SELECT payload FROM sync_rows WHERE source=? AND key=?",
    )
    .get(source, keyString(rowKey(row)));
  return typeof found?.payload === "string" ? decodeJournalRow(JSON.parse(found.payload)) : null;
}

export function wakingThread(db: Database, row: HistoryRow): ThreadId | null {
  switch (row.objectType) {
    case "todoRequest": {
      const before = recorded(db, row.value.threadId, row);
      const was = before?.objectType === "todoRequest" ? before.value.state.kind : null;
      const now = row.value.state.kind;
      return (now === "open" && was !== "open") || (now === "answered" && was === "open")
        ? row.value.threadId
        : null;
    }
    case "round": {
      const phase = row.value.attempt.phase;
      if (phase.kind !== "endedEarly" || (phase.reason !== "failed" && phase.reason !== "lost"))
        return null;
      const before = recorded(db, row.value.threadId, row);
      const ended =
        before?.objectType === "round" &&
        before.value.attempt.attemptId === row.value.attempt.attemptId &&
        before.value.attempt.phase.kind === "endedEarly";
      return ended ? null : row.value.threadId;
    }
    case "message":
      return row.value.author.kind === "person" && !recorded(db, row.value.threadId, row)
        ? row.value.threadId
        : null;
    default:
      return null;
  }
}

function awake(thread: Thread): Thread | null {
  const lifecycle = thread.lifecycle;
  const state = lifecycle?.state;
  if (!lifecycle || state?.kind !== "active" || state.snoozedUntil === null) return null;
  return { ...thread, lifecycle: { ...lifecycle, state: { ...state, snoozedUntil: null } } };
}

export function wakeSnoozedThreads(db: Database, rows: readonly HistoryRow[]): HistoryRow[] {
  const waking = new Set(rows.flatMap((row) => wakingThread(db, row) ?? []));
  if (waking.size === 0) return [...rows];
  const write = db.query("UPDATE threads SET data=? WHERE id=?");
  const next = rows.map((row) => {
    if (row.objectType !== "thread" || !waking.has(row.value.id)) return row;
    waking.delete(row.value.id);
    const woken = awake(row.value);
    if (!woken) return row;
    write.run(JSON.stringify(woken), woken.id);
    return { objectType: "thread" as const, value: woken };
  });
  for (const id of waking) {
    const found = db
      .query<{ data: string }, [string]>("SELECT data FROM threads WHERE id=?")
      .get(id);
    if (!found) continue;
    const thread = v.parse(ThreadSchema, JSON.parse(found.data));
    const woken = awake(thread);
    if (!woken) continue;
    const bumped = {
      ...woken,
      version: v.parse(ObjectVersionSchema, String(BigInt(thread.version) + 1n)),
    };
    write.run(JSON.stringify(bumped), id);
    next.push({ objectType: "thread", value: bumped });
  }
  return next;
}

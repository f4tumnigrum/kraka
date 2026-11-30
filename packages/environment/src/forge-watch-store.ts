import type { Database } from "bun:sqlite";
import * as v from "valibot";
import {
  ForgeHistorySchema,
  ForgeWatchNoticeSchema,
  ForgeWatchWakeSchema,
  ThreadPullLinkSchema,
  type CommandId,
  type ForgeHistory,
  type ForgeHistorySource,
  type ForgePull,
  type ForgeUnavailableReason,
  type ForgeWatchEnd,
  type ForgeWatchNotice,
  type ForgeWatchView,
  type ForgeWatchWake,
  type GitObjectId,
  type MessageId,
  type QueuePosition,
  type RoundId,
  type ThreadId,
  type ThreadPullLink,
} from "@kraka/protocol";
import {
  applyForgeHistory,
  finishHistoryRead,
  type ForgeObservation,
  type HistoryEvidence,
} from "./forge-history";
import {
  historyEvidence,
  type EventDetail,
  type HeadChecks,
  type SourceRead,
  type WatchEvent,
  type WatchSample,
} from "./forge-watch-github";
import {
  WATCH_COMMENT_WAKES,
  WATCH_MISSING_CHECKS_MS,
  WATCH_READ_FAILURES,
  WATCH_SCAN_MS,
  WatchRecordSchema,
  commentOnlyWake,
  substantiveWake,
  wakeText,
  wakesThread,
  type WakeNotice,
  type WatchRecord,
} from "./forge-watch";

/** Observation is stored beside the link rows and keyed like them, one row per generation. */
export const forgeWatchTables = `
CREATE TABLE IF NOT EXISTS forge_watches (id INTEGER PRIMARY KEY AUTOINCREMENT, thread TEXT NOT NULL, host TEXT NOT NULL, repository TEXT NOT NULL, number INTEGER NOT NULL, generation TEXT NOT NULL, active INTEGER NOT NULL, account TEXT, data TEXT NOT NULL, UNIQUE(thread,host,repository,number,generation));
CREATE INDEX IF NOT EXISTS forge_watch_active ON forge_watches(active,host,repository,number);
CREATE TABLE IF NOT EXISTS forge_watch_seen (watch INTEGER NOT NULL, key TEXT NOT NULL, kind TEXT NOT NULL, source TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(watch,key)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS forge_watch_notices (watch INTEGER NOT NULL, key TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(watch,key));
CREATE TABLE IF NOT EXISTS forge_watch_wakes (watch INTEGER NOT NULL, message TEXT PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS forge_watch_batches (id INTEGER PRIMARY KEY AUTOINCREMENT, watch INTEGER NOT NULL, source TEXT NOT NULL, start INTEGER NOT NULL, through INTEGER NOT NULL, complete INTEGER NOT NULL, data TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS forge_watch_batch_source ON forge_watch_batches(watch,source,through);
`;

export type WatchRow = { id: number; accountId: string | null; record: WatchRecord };
type Raw = { id: number; account: string | null; data: string };
const row = (raw: Raw | null): WatchRow | null =>
  raw
    ? {
        id: raw.id,
        accountId: raw.account,
        record: v.parse(WatchRecordSchema, JSON.parse(raw.data)),
      }
    : null;
const pullKey = (pull: ForgePull) =>
  [pull.repository.host, pull.repository.id, pull.number] as const;
export function readWatch(db: Database, id: number) {
  return row(
    db.query<Raw, [number]>("SELECT id,account,data FROM forge_watches WHERE id=?").get(id),
  );
}
/** The newest generation for this thread and pull request, whether it still runs or not. */
export function readLatestWatch(db: Database, threadId: ThreadId, pull: ForgePull) {
  return row(
    db
      .query<Raw, [string, string, string, number]>(
        "SELECT id,account,data FROM forge_watches WHERE thread=? AND host=? AND repository=? AND number=? ORDER BY id DESC LIMIT 1",
      )
      .get(threadId, ...pullKey(pull)),
  );
}
export function readWatchGeneration(
  db: Database,
  threadId: ThreadId,
  pull: ForgePull,
  generation: CommandId,
) {
  return row(
    db
      .query<Raw, [string, string, string, number, string]>(
        "SELECT id,account,data FROM forge_watches WHERE thread=? AND host=? AND repository=? AND number=? AND generation=?",
      )
      .get(threadId, ...pullKey(pull), generation),
  );
}
export function activeWatches(db: Database) {
  return db
    .query<Raw, []>("SELECT id,account,data FROM forge_watches WHERE active=1 ORDER BY id")
    .all()
    .flatMap((raw) => row(raw) ?? []);
}
function saveWatch(db: Database, id: number, record: WatchRecord) {
  db.run("UPDATE forge_watches SET active=?,data=? WHERE id=?", [
    Number(record.state.kind === "active"),
    JSON.stringify(v.parse(WatchRecordSchema, record)),
    id,
  ]);
}
export function saveWatchAccount(db: Database, id: number, accountId: string) {
  db.run("UPDATE forge_watches SET account=? WHERE id=?", [accountId, id]);
}
/** The account a host's reads last ran under for this project, from any watch or publication. */
export function knownForgeAccount(
  db: Database,
  host: string,
  projectId: string,
  threadId?: ThreadId,
) {
  // A thread's own watch knows best which account its reads ran under.
  const own = threadId
    ? db
        .query<{ account: string }, [string, string]>(
          "SELECT account FROM forge_watches WHERE thread=? AND host=? AND account IS NOT NULL ORDER BY id DESC LIMIT 1",
        )
        .get(threadId, host)
    : null;
  if (own) return own.account;
  const watched = db
    .query<{ account: string }, [string, string]>(
      "SELECT account FROM forge_watches WHERE host=? AND account IS NOT NULL AND json_extract(data,'$.projectId')=? ORDER BY id DESC LIMIT 1",
    )
    .get(host, projectId);
  if (watched) return watched.account;
  const published = db
    .query<{ account: string }, [string, string]>(
      "SELECT account FROM publication_state WHERE project=? AND account IS NOT NULL AND json_extract(repository,'$.host')=? ORDER BY rowid DESC LIMIT 1",
    )
    .get(projectId, host);
  return published?.account ?? null;
}

function ended(record: WatchRecord, reason: ForgeWatchEnd, at: number): WatchRecord {
  return {
    ...record,
    state: {
      kind: "ended",
      reason,
      at,
      ...(reason === "readFailures" && record.lastFailure ? { failure: record.lastFailure } : {}),
    },
  };
}
/** Retires one generation. Its links, receipts and any publication schedule stay as they are. */
export function endWatch(db: Database, id: number, reason: ForgeWatchEnd, at: number) {
  const found = readWatch(db, id);
  if (!found || found.record.state.kind !== "active") return found;
  const record = ended(found.record, reason, at);
  saveWatch(db, id, record);
  return { ...found, record };
}
/** The start command is the generation. An older generation of the same link ends first. */
export function insertWatch(db: Database, record: WatchRecord) {
  const { threadId, pull, generation } = record.watch;
  const previous = readLatestWatch(db, threadId, pull);
  if (previous?.record.state.kind === "active")
    endWatch(db, previous.id, "restarted", record.startedAt);
  const inserted = db
    .query<{ id: number }, [string, string, string, number, string, string | null, string]>(
      "INSERT INTO forge_watches(thread,host,repository,number,generation,active,account,data) VALUES(?,?,?,?,?,1,?,?) RETURNING id",
    )
    .get(
      threadId,
      ...pullKey(pull),
      generation,
      previous?.accountId ?? null,
      JSON.stringify(v.parse(WatchRecordSchema, record)),
    );
  if (!inserted) throw Error("The watch was not stored");
  return inserted.id;
}

const notices = (db: Database, id: number) =>
  db
    .query<{ data: string }, [number]>(
      "SELECT data FROM forge_watch_notices WHERE watch=? ORDER BY rowid",
    )
    .all(id)
    .map((raw) => v.parse(ForgeWatchNoticeSchema, JSON.parse(raw.data)));
export const watchWakes = (db: Database, id: number) =>
  db
    .query<{ data: string }, [number]>(
      "SELECT data FROM forge_watch_wakes WHERE watch=? ORDER BY rowid",
    )
    .all(id)
    .map((raw) => v.parse(ForgeWatchWakeSchema, JSON.parse(raw.data)));
export function watchView(
  db: Database,
  found: WatchRow,
  pausedUntil: number | null,
): ForgeWatchView {
  const { record } = found;
  return {
    watch: record.watch,
    startedAt: record.startedAt,
    state: record.state.kind === "active" ? { kind: "active", pausedUntil } : { ...record.state },
    streams: record.streams,
    gaps: record.gaps,
    notices: notices(db, found.id),
    wakes: watchWakes(db, found.id),
    commentOnlyWakes: record.commentOnlyWakes,
    readFailures: record.readFailures,
  };
}
/**
 * Stored batches of one generation that touch the interval. A session that cannot decode
 * conflict events gets those batches without them, marked as a gap.
 */
export function watchHistory(
  db: Database,
  id: number,
  from: number,
  through: number,
  conflicts: boolean,
): ForgeHistory[] {
  return db
    .query<{ data: string }, [number, number, number]>(
      "SELECT data FROM forge_watch_batches WHERE watch=? AND through>=? AND start<=? ORDER BY id",
    )
    .all(id, from, through)
    .map((raw) => {
      const batch = v.parse(ForgeHistorySchema, JSON.parse(raw.data));
      if (conflicts || !batch.events.some((event) => event.kind === "conflict")) return batch;
      return {
        ...batch,
        events: batch.events.filter((event) => event.kind !== "conflict"),
        coverage: { kind: "gap", reason: "unrepresentable" } as const,
      };
    });
}
/** Adjacent complete batches without events extend one row. An open gap keeps one row per start. */
function saveBatch(db: Database, id: number, batch: ForgeHistory) {
  const complete = batch.coverage.kind === "complete";
  const last = db
    .query<{ id: number; complete: number; data: string }, [number, string]>(
      "SELECT id,complete,data FROM forge_watch_batches WHERE watch=? AND source=? ORDER BY id DESC LIMIT 1",
    )
    .get(id, batch.source);
  const previous = last ? v.parse(ForgeHistorySchema, JSON.parse(last.data)) : null;
  let merged: ForgeHistory | null = null;
  if (last && previous) {
    // A reading from the same proved boundary replaces the open gap's row and keeps its events.
    if (!last.complete && previous.from === batch.from)
      merged = {
        ...batch,
        events: [...previous.events, ...batch.events].sort((a, b) => a.at - b.at),
      };
    else if (complete && last.complete && !batch.events.length && previous.through === batch.from)
      merged = { ...previous, through: batch.through };
  }
  if (last && merged)
    db.run("UPDATE forge_watch_batches SET through=?,complete=?,data=? WHERE id=?", [
      merged.through,
      Number(merged.coverage.kind === "complete"),
      JSON.stringify(merged),
      last.id,
    ]);
  else
    db.run(
      "INSERT INTO forge_watch_batches(watch,source,start,through,complete,data) VALUES(?,?,?,?,?,?)",
      [id, batch.source, batch.from, batch.through, Number(complete), JSON.stringify(batch)],
    );
}

function updateLink(
  db: Database,
  threadId: ThreadId,
  pull: ForgePull,
  change: Partial<ThreadPullLink>,
) {
  const key = [threadId, ...pullKey(pull)] as const;
  const found = db
    .query<{ link: string }, [string, string, string, number]>(
      "SELECT link FROM thread_pull_links WHERE thread=? AND host=? AND repository=? AND number=?",
    )
    .get(...key);
  if (!found) return false;
  const link = v.parse(ThreadPullLinkSchema, { ...JSON.parse(found.link), ...change });
  db.run(
    "UPDATE thread_pull_links SET link=? WHERE thread=? AND host=? AND repository=? AND number=?",
    [JSON.stringify(link), ...key],
  );
  return true;
}
/** Refreshes the summary a link shows. The key and stack position never change here. */
export function refreshThreadPullLink(
  db: Database,
  threadId: ThreadId,
  pull: ForgePull,
  change: Pick<ThreadPullLink, "lastState" | "checkedAt"> &
    Partial<Pick<ThreadPullLink, "title" | "url">>,
) {
  return updateLink(db, threadId, pull, change);
}
/** Removes this thread's row only. Another thread's link to the same pull request stays. */
export function unlinkThreadPull(db: Database, threadId: ThreadId, pull: ForgePull, at: number) {
  const removed = db
    .query("DELETE FROM thread_pull_links WHERE thread=? AND host=? AND repository=? AND number=?")
    .run(threadId, ...pullKey(pull));
  const watch = readLatestWatch(db, threadId, pull);
  if (watch?.record.state.kind === "active") endWatch(db, watch.id, "unlinked", at);
  return removed.changes === 1;
}
export function hasThreadPullLink(db: Database, threadId: ThreadId, pull: ForgePull) {
  return !!db
    .query(
      "SELECT 1 FROM thread_pull_links WHERE thread=? AND host=? AND repository=? AND number=?",
    )
    .get(threadId, ...pullKey(pull));
}

/** What one scan read. A source that was not due is null. */
export type WatchReads = {
  through: number;
  sample: WatchSample;
  checks: ReadonlyMap<GitObjectId, HeadChecks>;
  timeline: SourceRead | null;
  discussion: SourceRead | null;
  fingerprint: string | null;
};
export type FiledWake = { messageId: MessageId; roundId: RoundId; place: QueuePosition };
export type WatchCommit =
  /** The generation was stopped or replaced before this read could be used. */
  | { kind: "discarded"; generation: CommandId }
  | { kind: "postponed" }
  | {
      kind: "committed";
      generation: CommandId;
      wake: ForgeWatchWake | null;
      notices: WakeNotice[];
      ended: ForgeWatchEnd | null;
    };
const copy = (boundary: ForgeObservation["streams"]["checks"]) => ({
  through: boundary.through,
  idsAtBoundary: [...boundary.idsAtBoundary],
});
function mergeChecks(reads: WatchReads, heads: readonly GitObjectId[]): SourceRead {
  const events: WatchEvent[] = [];
  let evidence: SourceRead["evidence"] = { kind: "history", retainedFrom: 0, nextPage: null };
  for (const head of heads) {
    const read = reads.checks.get(head)?.read;
    if (!read) {
      evidence = { kind: "interrupted", reason: "headNotRead" };
      continue;
    }
    events.push(...read.events);
    if (evidence.kind === "interrupted") continue;
    if (read.evidence.kind === "interrupted") evidence = read.evidence;
    else
      evidence = {
        kind: "history",
        retainedFrom: Math.max(evidence.retainedFrom, read.evidence.retainedFrom),
        nextPage: evidence.nextPage ?? read.evidence.nextPage,
      };
  }
  return { source: "checks", events, evidence };
}
/**
 * Applies one scan to one generation. The seen keys, the boundaries and gaps, the notices and
 * the queued wake with its receipt are written by the caller's single transaction.
 */
export function commitWatchRead(
  db: Database,
  input: {
    id: number;
    generation: CommandId;
    reads: WatchReads;
    /** Why the watch may no longer act, checked again inside the transaction. */
    invalid?: () => ForgeWatchEnd | "postpone" | null;
    /** Queues the message on the thread and returns where it landed. */
    file: (text: string, record: WatchRecord) => FiledWake;
  },
): WatchCommit {
  const { id, generation, reads } = input;
  const { through, sample } = reads;
  const found = readWatch(db, id);
  if (
    !found ||
    found.record.state.kind !== "active" ||
    found.record.watch.generation !== generation
  )
    return { kind: "discarded", generation };
  let record = found.record;
  const { watch } = record;
  const invalid = input.invalid?.() ?? null;
  if (invalid === "postpone") return { kind: "postponed" };
  if (invalid) {
    saveWatch(db, id, ended(record, invalid, through));
    return { kind: "committed", generation, wake: null, notices: [], ended: invalid };
  }
  const seenRows = db
    .query<{ key: string }, [number]>("SELECT key FROM forge_watch_seen WHERE watch=?")
    .all(id);
  let observation: ForgeObservation = {
    watch,
    streams: record.streams,
    seen: new Set(seenRows.map((raw) => raw.key)),
    gaps: Object.fromEntries(record.gaps.map(({ source, ...interval }) => [source, interval])),
  };
  const headChanged = record.headOid !== null && record.headOid !== sample.headOid;
  const heads = [...new Set([...(record.headOid ? [record.headOid] : []), sample.headOid])];
  const sources: SourceRead[] = [mergeChecks(reads, heads)];
  if (reads.timeline) sources.push(reads.timeline);
  if (reads.discussion) sources.push(reads.discussion);
  const noticed: WakeNotice[] = [];
  let conflict = record.conflict;
  for (const read of sources) {
    const from = observation.streams[read.source].through;
    if (through < from) continue;
    const inWindow = read.events.filter(({ event }) => event.at >= from && event.at <= through);
    let evidence: HistoryEvidence = historyEvidence(read.evidence, through);
    if (read.source === "timeline") {
      // A moved conflict state needs the platform's own dated record of the move.
      const last = inWindow
        .filter(({ event }) => event.kind === "conflict")
        .sort((a, b) => a.event.at - b.event.at)
        .at(-1)?.event;
      const explained = last?.kind === "conflict" ? last.state : conflict;
      if (conflict === "unknown" && !last) conflict = sample.conflict;
      else if (sample.conflict !== "unknown" && sample.conflict !== explained) {
        if (evidence.kind === "history")
          evidence = { kind: "interrupted", reason: "conflictHistoryMissing" };
      } else if (evidence.kind === "history" && evidence.nextPage === null) conflict = explained;
    }
    const details = new Map<string, EventDetail>();
    for (const { event, detail } of inWindow)
      details.set(JSON.stringify([event.id, event.version]), detail);
    const batch = finishHistoryRead(
      { watch, source: read.source, from, through, events: inWindow.map(({ event }) => event) },
      evidence,
    );
    const update = applyForgeHistory(observation, batch);
    if (update.kind !== "ok") continue;
    observation = update.observation;
    const fresh: ForgeHistory["events"] = [];
    for (const notice of update.notices) {
      if (notice.kind === "event") {
        const { event } = notice;
        fresh.push(event);
        db.run(
          "INSERT OR IGNORE INTO forge_watch_seen(watch,key,kind,source,at) VALUES(?,?,?,?,?)",
          [id, notice.key, "event", read.source, event.at],
        );
        noticed.push({
          kind: "event",
          key: notice.key,
          event,
          detail: details.get(JSON.stringify([event.id, event.version])) ?? {},
        });
        continue;
      }
      // One open gap per source and start. Its later readings extend it without a second notice.
      db.run("DELETE FROM forge_watch_seen WHERE watch=? AND kind='gap' AND source=?", [
        id,
        read.source,
      ]);
      db.run("INSERT INTO forge_watch_seen(watch,key,kind,source,at) VALUES(?,?,?,?,?)", [
        id,
        notice.key,
        "gap",
        read.source,
        notice.through,
      ]);
      const opened = notices(db, id).some(
        (old) => old.kind === "gap" && old.source === read.source && old.from === notice.from,
      );
      if (opened) continue;
      const stored: ForgeWatchNotice = {
        kind: "gap",
        key: notice.key,
        source: read.source,
        from: notice.from,
        through: notice.through,
        reason: notice.reason,
        at: through,
      };
      db.run("INSERT INTO forge_watch_notices(watch,key,data) VALUES(?,?,?)", [
        id,
        notice.key,
        JSON.stringify(stored),
      ]);
      noticed.push({
        kind: "gap",
        key: notice.key,
        source: read.source,
        from: notice.from,
        through: notice.through,
        reason: notice.reason,
      });
    }
    if (!observation.gaps[read.source])
      db.run("DELETE FROM forge_watch_seen WHERE watch=? AND kind='gap' AND source=?", [
        id,
        read.source,
      ]);
    // Keys older than the proved boundary can never be offered again.
    db.run("DELETE FROM forge_watch_seen WHERE watch=? AND kind='event' AND source=? AND at<?", [
      id,
      read.source,
      observation.streams[read.source].through,
    ]);
    if (batch.through > from || fresh.length) saveBatch(db, id, { ...batch, events: fresh });
  }
  const headSeenAt = record.headOid === sample.headOid ? record.headSeenAt : through;
  const missingKey = JSON.stringify(["missingChecks", sample.headOid]);
  if (
    reads.checks.get(sample.headOid)?.promised &&
    headSeenAt !== null &&
    through - headSeenAt >= WATCH_MISSING_CHECKS_MS &&
    !db.query("SELECT 1 FROM forge_watch_notices WHERE watch=? AND key=?").get(id, missingKey)
  ) {
    const stored: ForgeWatchNotice = {
      kind: "missingChecks",
      key: missingKey,
      headOid: sample.headOid,
      at: through,
    };
    db.run("INSERT INTO forge_watch_notices(watch,key,data) VALUES(?,?,?)", [
      id,
      missingKey,
      JSON.stringify(stored),
    ]);
    noticed.push({ kind: "missingChecks", key: missingKey, headOid: sample.headOid });
  }
  const waking = noticed.filter(wakesThread);
  let commentOnlyWakes = record.commentOnlyWakes;
  if (substantiveWake(waking) || headChanged) commentOnlyWakes = 0;
  else if (commentOnlyWake(waking)) commentOnlyWakes++;
  record = {
    ...record,
    streams: {
      checks: copy(observation.streams.checks),
      timeline: copy(observation.streams.timeline),
      discussion: copy(observation.streams.discussion),
    },
    gaps: Object.entries(observation.gaps).map(([source, interval]) => ({
      source: source as ForgeHistorySource,
      ...interval,
    })),
    headOid: sample.headOid,
    headSeenAt,
    conflict,
    fingerprint: reads.fingerprint,
    nextScanAt: through + WATCH_SCAN_MS,
    fullReadAt: reads.timeline && reads.discussion ? through : record.fullReadAt,
    discussionReadAt: reads.discussion ? through : record.discussionReadAt,
    quiet: noticed.length === 0,
    commentOnlyWakes,
    readFailures: 0,
  };
  delete record.lastFailure;
  let wake: ForgeWatchWake | null = null;
  if (waking.length) {
    const filed = input.file(wakeText(watch.pull, waking), record);
    wake = {
      source: "monitor",
      generation,
      threadId: watch.threadId,
      ...filed,
      at: through,
      keys: waking.map((notice) => notice.key),
    };
    db.run("INSERT INTO forge_watch_wakes(watch,message,data) VALUES(?,?,?)", [
      id,
      wake.messageId,
      JSON.stringify(wake),
    ]);
  }
  const end: ForgeWatchEnd | null =
    sample.state !== "open"
      ? sample.state
      : commentOnlyWakes >= WATCH_COMMENT_WAKES
        ? "commentLimit"
        : null;
  if (end) record = ended(record, end, through);
  saveWatch(db, id, record);
  refreshThreadPullLink(db, watch.threadId, watch.pull, {
    lastState: sample.state,
    checkedAt: through,
  });
  return { kind: "committed", generation, wake, notices: noticed, ended: end };
}
/** One ordinary failure. The eighth in a row ends the generation and keeps the reason. */
export function recordWatchFailure(
  db: Database,
  id: number,
  generation: CommandId,
  reason: ForgeUnavailableReason,
  now: number,
): ForgeWatchEnd | null {
  const found = readWatch(db, id);
  if (
    !found ||
    found.record.state.kind !== "active" ||
    found.record.watch.generation !== generation
  )
    return null;
  let record: WatchRecord = {
    ...found.record,
    readFailures: found.record.readFailures + 1,
    lastFailure: reason,
    nextScanAt: now + WATCH_SCAN_MS,
  };
  const over = record.readFailures >= WATCH_READ_FAILURES;
  if (over) record = ended(record, "readFailures", now);
  saveWatch(db, id, record);
  return over ? "readFailures" : null;
}
/** A read that could not be applied yet is tried again from the same boundaries. */
export function postponeWatch(db: Database, id: number, generation: CommandId, next: number) {
  const found = readWatch(db, id);
  if (found?.record.state.kind === "active" && found.record.watch.generation === generation)
    saveWatch(db, id, { ...found.record, nextScanAt: next });
}

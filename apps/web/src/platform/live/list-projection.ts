import type { ListReading } from "@kraka/client-runtime";
import type { ListCounts, ListRow, ListThread } from "@kraka/interface-core";
import { type EarlierSettledPage, type ThreadSummary, comparePositions } from "@kraka/protocol";
import type { ThreadList } from "../contract";

export interface Overlay {
  readonly summary: ListThread;
  readonly seen: string | null;
}

export interface ListPart {
  readonly reading: ListReading | null;
  readonly pages: readonly EarlierSettledPage[];
}

export interface ListSources {
  readonly link: ThreadList["link"];
  readonly parts: readonly ListPart[];
  readonly overlays: ReadonlyMap<string, Overlay>;
  readonly removed: ReadonlySet<string>;
}

export const noCounts: ListCounts = { active: 0, pinned: 0, snoozed: 0, settled: 0, archived: 0 };

export function threadOf(summary: ThreadSummary): ListThread {
  const { threadVersion, lineage, branch, executor, ...base } = summary;
  return {
    ...base,
    ...(threadVersion === undefined ? {} : { threadVersion }),
    ...(lineage === undefined ? {} : { lineage }),
    ...(branch === undefined ? {} : { branch }),
    ...(executor === undefined ? {} : { executor }),
  };
}

function position(value: string | null, other: string | null, pinned: boolean): number {
  if (value === other) return 0;
  if (value === null) return pinned ? 1 : -1;
  if (other === null) return pinned ? -1 : 1;
  return comparePositions(value, other);
}

export function compareThreads(a: ListThread, b: ListThread): number {
  const x = a.lifecycle.state;
  const y = b.lifecycle.state;
  if (x.kind !== y.kind) return x.kind === "active" ? -1 : 1;
  if (x.kind === "settled" && y.kind === "settled" && x.at !== y.at) return y.at - x.at;
  if (x.kind === "active" && y.kind === "active") {
    if ((x.pinnedAt === null) !== (y.pinnedAt === null)) return x.pinnedAt === null ? 1 : -1;
    const pinned = x.pinnedAt !== null;
    const placed = position(
      pinned ? x.pinPosition : x.manualPosition,
      pinned ? y.pinPosition : y.manualPosition,
      pinned,
    );
    if (placed !== 0) return placed;
    const time = pinned ? b.createdAt - a.createdAt : b.lastActivityAt - a.lastActivityAt;
    if (time !== 0) return time;
  }
  return a.threadId < b.threadId ? -1 : a.threadId > b.threadId ? 1 : 0;
}

function earlierOf(pages: readonly EarlierSettledPage[]): ListThread[] {
  const seen = new Set<string>();
  return pages.flatMap((page) =>
    page.threads
      .filter((thread) => {
        if (seen.has(thread.threadId)) return false;
        seen.add(thread.threadId);
        return true;
      })
      .map(threadOf),
  );
}

function settledShown(thread: ListThread): boolean {
  return thread.lifecycle.archivedAt === null && thread.lifecycle.state.kind === "settled";
}

export function versionsOf(readings: readonly (ListReading | null)[]): ReadonlyMap<string, string> {
  return new Map(
    readings.flatMap((reading) =>
      (reading?.rows ?? []).map((row) => [row.summary.threadId, row.summary.version] as const),
    ),
  );
}

export function liveOverlays(
  overlays: ReadonlyMap<string, Overlay>,
  readings: readonly (ListReading | null)[],
): Map<string, Overlay> {
  const versions = versionsOf(readings);
  const kept = new Map<string, Overlay>();
  for (const [id, overlay] of overlays) {
    const now = versions.get(id) ?? null;
    if (now === overlay.seen) kept.set(id, overlay);
  }
  return kept;
}

function sumCounts(parts: readonly ListPart[]): ListCounts {
  let total = noCounts;
  for (const part of parts) {
    const counts = part.reading?.counts;
    if (counts === undefined) continue;
    total = {
      active: total.active + counts.active,
      pinned: total.pinned + counts.pinned,
      snoozed: total.snoozed + counts.snoozed,
      settled: total.settled + counts.settled,
      archived: total.archived + counts.archived,
    };
  }
  return total;
}

function moreOf(part: ListPart): boolean {
  const last = part.pages.at(-1);
  if (last !== undefined) return last.next !== null;
  const reading = part.reading;
  if (reading === null) return false;
  const settledRows = reading.rows.filter(
    (row) =>
      row.summary.lifecycle.archivedAt === null && row.summary.lifecycle.state.kind === "settled",
  ).length;
  return reading.counts.settled > settledRows;
}

export function projectList(sources: ListSources): ThreadList {
  const { parts, overlays, removed } = sources;
  const rows = new Map<string, ListRow>();
  for (const part of parts)
    for (const row of part.reading?.rows ?? [])
      rows.set(row.summary.threadId, {
        summary: threadOf(row.summary),
        state: row.state,
        needsHuman: row.needsHuman,
      });
  const earlier = new Map<string, ListThread>();
  for (const thread of earlierOf(parts.flatMap((part) => part.pages)))
    if (!rows.has(thread.threadId)) earlier.set(thread.threadId, thread);
  for (const [id, { summary }] of overlays) {
    const row = rows.get(id);
    if (row !== undefined) {
      rows.set(id, { ...row, summary });
      continue;
    }
    if (earlier.has(id) && settledShown(summary)) {
      earlier.set(id, summary);
      continue;
    }
    earlier.delete(id);
    if (summary.lifecycle.archivedAt === null)
      rows.set(id, { summary, state: "ready", needsHuman: false });
  }
  const listed = [...rows.values()]
    .filter(
      (row) => row.summary.lifecycle.archivedAt === null && !removed.has(row.summary.threadId),
    )
    .sort((a, b) => compareThreads(a.summary, b.summary));
  return {
    link: sources.link,
    rows: listed,
    counts: sumCounts(parts),
    earlier: [...earlier.values()].filter((thread) => !removed.has(thread.threadId)),
    moreEarlier: parts.some(moreOf),
  };
}

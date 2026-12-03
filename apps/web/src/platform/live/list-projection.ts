import type { ListReading } from "@kraka/client-runtime";
import type { ListCounts, ListRow, ListThread } from "@kraka/interface-core";
import { type EarlierSettledPage, type ThreadSummary, comparePositions } from "@kraka/protocol";
import type { ThreadList } from "../contract";

export interface Overlay {
  readonly summary: ListThread;
  readonly seen: string | null;
}

export interface ListSources {
  readonly link: ThreadList["link"];
  readonly reading: ListReading | null;
  readonly pages: readonly EarlierSettledPage[];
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

export function versionsOf(reading: ListReading | null): ReadonlyMap<string, string> {
  return new Map((reading?.rows ?? []).map((row) => [row.summary.threadId, row.summary.version]));
}

export function liveOverlays(
  overlays: ReadonlyMap<string, Overlay>,
  reading: ListReading | null,
): Map<string, Overlay> {
  const versions = versionsOf(reading);
  const kept = new Map<string, Overlay>();
  for (const [id, overlay] of overlays) {
    const now = versions.get(id) ?? null;
    if (now === overlay.seen) kept.set(id, overlay);
  }
  return kept;
}

export function projectList(sources: ListSources): ThreadList {
  const { reading, overlays, removed } = sources;
  const rows = new Map<string, ListRow>();
  for (const row of reading?.rows ?? [])
    rows.set(row.summary.threadId, {
      summary: threadOf(row.summary),
      state: row.state,
      needsHuman: row.needsHuman,
    });
  const earlier = new Map<string, ListThread>();
  for (const thread of earlierOf(sources.pages))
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
  const counts = reading?.counts ?? noCounts;
  const last = sources.pages.at(-1);
  const settledRows = listed.filter((row) => settledShown(row.summary)).length;
  return {
    link: sources.link,
    rows: listed,
    counts,
    earlier: [...earlier.values()].filter((thread) => !removed.has(thread.threadId)),
    moreEarlier:
      last === undefined ? reading !== null && counts.settled > settledRows : last.next !== null,
  };
}

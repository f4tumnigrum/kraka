import {
  ThreadPageSchema,
  base64url,
  canonicalJson,
  type PrincipalId,
  type ThreadPage,
  type ThreadPageQuery,
  type ThreadPageRow,
  type SyncCursor,
  type ThreadId,
} from "@kraka/protocol";
import * as v from "valibot";
import type { ListSource, ListView } from "./list-pass";

const pageSize = 25;
const maximumOpenPageViews = 256;
const continuationSchema = v.strictObject({
  actor: v.string(),
  lastKey: v.string(),
  offset: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
  query: v.string(),
  viewId: v.pipe(v.string(), v.minLength(1)),
});
type Continuation = v.InferOutput<typeof continuationSchema>;
export type ThreadPageReadView = {
  actor: PrincipalId;
  query: ThreadPageQuery;
  head: SyncCursor;
  rows: ThreadPageRow[];
  viewId: string;
  offset: number;
};

function encodeContinuation(value: Continuation) {
  return base64url(new TextEncoder().encode(canonicalJson(value)));
}

export function decodeThreadPageContinuation(value: string): Continuation | null {
  try {
    const decoded = Buffer.from(value, "base64url").toString("utf8");
    const parsed = v.parse(continuationSchema, JSON.parse(decoded));
    return encodeContinuation(parsed) === value ? parsed : null;
  } catch {
    return null;
  }
}

function compareText(a: string, b: string) {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function pageKey(query: ThreadPageQuery, row: ThreadPageRow) {
  const { summary } = row;
  switch (query.kind) {
    case "recent": {
      const active = summary.lifecycle.state.kind === "active";
      const time = active
        ? summary.lastActivityAt
        : summary.lifecycle.state.kind === "settled"
          ? summary.lifecycle.state.at
          : 0;
      return canonicalJson([active ? 0 : 1, -time, summary.threadId]);
    }
    case "settled":
      return canonicalJson([
        summary.lifecycle.state.kind === "settled" ? summary.lifecycle.state.at : 0,
        summary.threadId,
      ]);
    case "archived":
      return canonicalJson([summary.lifecycle.archivedAt ?? 0, summary.threadId]);
    case "related":
      return canonicalJson([row.createdPosition, summary.threadId]);
  }
}

function row(source: ListSource, view: ListView): ThreadPageRow {
  const parentThreadId = source.summary.parentThreadId;
  return {
    summary: source.summary,
    createdPosition: source.createdPosition,
    lineage:
      parentThreadId !== null && !view.sources.has(parentThreadId) ? null : source.lineage,
  };
}

function ordered(view: ListView) {
  return [...view.sources.values()].map((source) => row(source, view));
}

function recentMembers(view: ListView) {
  const all = ordered(view);
  const settled = all
    .filter(
      ({ summary }) =>
        summary.lifecycle.archivedAt === null &&
        summary.lifecycle.state.kind === "settled" &&
        summary.parentThreadId === null,
    )
    .sort((a, b) => {
      const atA = a.summary.lifecycle.state.kind === "settled" ? a.summary.lifecycle.state.at : 0;
      const atB = b.summary.lifecycle.state.kind === "settled" ? b.summary.lifecycle.state.at : 0;
      return atB - atA || compareText(a.summary.threadId, b.summary.threadId);
    });
  const cutoff = settled[24]?.summary.lifecycle.state;
  const cutoffAt = cutoff?.kind === "settled" ? cutoff.at : 0;
  const members = new Set<ThreadId>();
  for (const source of all) {
    const { summary } = source;
    if (summary.lifecycle.archivedAt !== null) continue;
    if (
      summary.lifecycle.state.kind === "active" ||
      (summary.parentThreadId === null &&
        summary.lifecycle.state.kind === "settled" &&
        summary.lifecycle.state.at >= cutoffAt)
    )
      members.add(summary.threadId);
  }
  const byId = new Map(all.map((item) => [item.summary.threadId, item]));
  for (const id of [...members]) {
    let parent = byId.get(id)?.summary.parentThreadId ?? null;
    while (parent !== null) {
      const ancestor = byId.get(parent);
      if (!ancestor || ancestor.summary.lifecycle.archivedAt !== null) break;
      members.add(parent);
      parent = ancestor.summary.parentThreadId;
    }
  }
  return all.filter(({ summary }) => members.has(summary.threadId));
}

export function selectThreadPageRows(
  query: ThreadPageQuery,
  view: ListView,
): ThreadPageRow[] | null {
  const all = ordered(view);
  switch (query.kind) {
    case "recent":
      return recentMembers(view).sort((a, b) => {
        const activeA = a.summary.lifecycle.state.kind === "active";
        const activeB = b.summary.lifecycle.state.kind === "active";
        if (activeA !== activeB) return activeA ? -1 : 1;
        const timeA = activeA
          ? a.summary.lastActivityAt
          : a.summary.lifecycle.state.kind === "settled"
            ? a.summary.lifecycle.state.at
            : 0;
        const timeB = activeB
          ? b.summary.lastActivityAt
          : b.summary.lifecycle.state.kind === "settled"
            ? b.summary.lifecycle.state.at
            : 0;
        return timeB - timeA || compareText(a.summary.threadId, b.summary.threadId);
      });
    case "settled": {
      const recent = new Set(recentMembers(view).map(({ summary }) => summary.threadId));
      return all
        .filter(
          ({ summary }) =>
            summary.lifecycle.archivedAt === null &&
            summary.lifecycle.state.kind === "settled" &&
            summary.parentThreadId === null &&
            !recent.has(summary.threadId),
        )
        .sort((a, b) => {
          const atA =
            a.summary.lifecycle.state.kind === "settled" ? a.summary.lifecycle.state.at : 0;
          const atB =
            b.summary.lifecycle.state.kind === "settled" ? b.summary.lifecycle.state.at : 0;
          return atB - atA || compareText(a.summary.threadId, b.summary.threadId);
        });
    }
    case "archived":
      return all
        .filter(({ summary }) => summary.lifecycle.archivedAt !== null)
        .sort(
          (a, b) =>
            (b.summary.lifecycle.archivedAt ?? 0) - (a.summary.lifecycle.archivedAt ?? 0) ||
            compareText(a.summary.threadId, b.summary.threadId),
        );
    case "related": {
      const target = view.sources.get(query.threadId);
      if (!target) return null;
      const parentId = target.summary.parentThreadId;
      const parent = parentId ? view.sources.get(parentId) : undefined;
      const related = new Set<ThreadId>();
      if (parent) {
        related.add(parent.summary.threadId);
        for (const candidate of view.sources.values())
          if (
            candidate.summary.parentThreadId === parent.summary.threadId &&
            candidate.summary.threadId !== query.threadId
          )
            related.add(candidate.summary.threadId);
      }
      for (const candidate of view.sources.values())
        if (candidate.summary.parentThreadId === query.threadId)
          related.add(candidate.summary.threadId);
      return all
        .filter(({ summary }) => related.has(summary.threadId))
        .sort(
          (a, b) =>
            (BigInt(a.createdPosition) < BigInt(b.createdPosition)
              ? -1
              : BigInt(a.createdPosition) > BigInt(b.createdPosition)
                ? 1
                : 0) || compareText(a.summary.threadId, b.summary.threadId),
        );
    }
  }
}

export function readThreadPage({
  actor,
  query,
  continuation,
  readView,
}: {
  actor: PrincipalId;
  query: ThreadPageQuery;
  continuation: string | null;
  readView: ThreadPageReadView;
}): { kind: "page"; page: ThreadPage } | { kind: "cursorExpired" } {
  if (
    readView.actor !== actor ||
    canonicalJson(readView.query) !== canonicalJson(query) ||
    readView.offset < 0 ||
    readView.offset >= readView.rows.length ||
    readView.offset % pageSize !== 0
  )
    return { kind: "cursorExpired" };
  if (continuation) {
    const parsed = decodeThreadPageContinuation(continuation);
    if (
      !parsed ||
      parsed.actor !== actor ||
      parsed.viewId !== readView.viewId ||
      parsed.offset !== readView.offset ||
      parsed.query !== canonicalJson(query)
    )
      return { kind: "cursorExpired" };
    const previous = readView.rows[readView.offset - 1];
    if (!previous || parsed.lastKey !== pageKey(query, previous)) return { kind: "cursorExpired" };
  } else if (readView.offset !== 0) return { kind: "cursorExpired" };
  const rows = readView.rows.slice(readView.offset, readView.offset + pageSize);
  const offset = readView.offset + rows.length;
  const last = rows.at(-1);
  const next =
    offset < readView.rows.length && last
      ? encodeContinuation({
          actor,
          lastKey: pageKey(query, last),
          query: canonicalJson(query),
          viewId: readView.viewId,
          offset,
        })
      : null;
  return {
    kind: "page",
    page: v.parse(ThreadPageSchema, { verifiedAt: readView.head, rows, next }),
  };
}

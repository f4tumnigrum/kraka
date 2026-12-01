import {
  SearchLocatorSchema,
  SearchPageSchema,
  base64url,
  canonicalJson,
  comparePositions,
  type EnvironmentId,
  type HistoryRow,
  type PrincipalId,
  type SearchHit,
  type SearchLocator,
  type SearchPage,
  type SearchQuality,
  type SearchQuery,
  type SearchSnapshot,
  type SyncPosition,
  type ThreadId,
  type ThreadPlan,
  type ThreadPullLink,
} from "@kraka/protocol";
import * as v from "valibot";

/** At most this many results leave one cross-thread page. */
export const searchPageSize = 50;
/** Within one thread, each call examines this many timeline candidates in order. */
export const timelineBatchSize = 128;
/** A query snapshot and its continuations stop being served after this long. */
export const searchSnapshotMs = 5 * 60_000;
/** The text index hands one call at most this many candidates to verify. */
export const indexCandidateWindow = 10_000;
/** A term the text index cannot serve scans at most this many messages per call. */
export const scanMessageLimit = 20_000;

export type SearchScope = {
  environmentId: EnvironmentId;
  canRead: (threadId: ThreadId) => boolean;
};
/** The searchable facts of one thread, read with its confirmed pull links in one transaction. */
export type ThreadTerms = {
  threadId: ThreadId;
  createdPosition: SyncPosition;
  title: string;
  projectName: string;
  /** The branch of every checkout the thread has claimed. A thread that moved holds several. */
  branches: readonly string[];
  links: readonly ThreadPullLink[];
};
/** A message whose current authoritative text already holds the folded term. */
export type BodyCandidate = {
  threadId: ThreadId;
  messageId: string;
  version: string;
  created: SyncPosition;
  person: boolean;
  text: string;
};
export type TimelineCandidate = {
  sourceThreadId: ThreadId;
  kind: "message" | "plan";
  itemId: string;
  version: string;
  created: SyncPosition;
  text: string;
};
const boundSchema = v.strictObject({
  created: v.string(),
  source: v.string(),
  type: v.string(),
  id: v.string(),
});
type TimelineBound = v.InferOutput<typeof boundSchema>;
/** What one continuation resumes from. It is stored by the environment, never trusted from the client. */
export type SavedSearchView = {
  actor: string;
  query: string;
  snapshot: SearchSnapshot;
  /** Verified results a full page had no room for. */
  pending: SearchHit[];
  /** Threads whose best message hit already left in an earlier page. */
  returned: string[];
  metadata: boolean;
  /** Index changes at or below this position were examined. */
  scan: string;
  /** The last timeline candidate examined. */
  after: TimelineBound | null;
};
export interface SearchReadView {
  /** The committed head a first page would read at. */
  snapshot: SearchSnapshot;
  now: number;
  saved: { id: string; view: SavedSearchView } | null;
  nextViewId: string;
  threads(): readonly ThreadTerms[];
  /**
   * Authorized index candidates changed in `(after, through]`, oldest change first. `examined`
   * counts the authorized rows checked, and `examinedThrough` is where this bounded call stopped.
   */
  messages(range: {
    term: string;
    after: SyncPosition;
    through: SyncPosition;
    canRead: (threadId: ThreadId) => boolean;
  }): { candidates: readonly BodyCandidate[]; examined: number; examinedThrough: SyncPosition };
  /** The authorized timeline of one thread in creation order, or null when it cannot be read. */
  timeline(threadId: ThreadId): readonly TimelineCandidate[] | null;
}
/** The text index reflects every committed change at or below this position. */
export type IndexCoverage = { covered: SyncPosition };

const continuationSchema = v.strictObject({
  actor: v.string(),
  position: v.string(),
  query: v.string(),
  through: v.string(),
  viewId: v.pipe(v.string(), v.minLength(1)),
});
type Continuation = v.InferOutput<typeof continuationSchema>;
function encode(value: unknown) {
  return base64url(new TextEncoder().encode(canonicalJson(value)));
}
function decode<S extends v.GenericSchema>(schema: S, value: string): v.InferOutput<S> | null {
  try {
    const parsed = v.parse(schema, JSON.parse(Buffer.from(value, "base64url").toString("utf8")));
    return encode(parsed) === value ? parsed : null;
  } catch {
    return null;
  }
}
export const decodeSearchContinuation = (value: string): Continuation | null =>
  decode(continuationSchema, value);

export const foldSearchText = (text: string) => text.toLowerCase();
function utf8Order(a: string, b: string) {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}
const rank: Record<SearchQuality, number> = { exact: 0, prefix: 1, substring: 2 };
function quality(value: string, term: string): SearchQuality | null {
  const folded = foldSearchText(value);
  if (folded === term) return "exact";
  if (folded.startsWith(term)) return "prefix";
  return folded.includes(term) ? "substring" : null;
}
function snippet(text: string, term: string) {
  const at = Math.max(foldSearchText(text).indexOf(term), 0);
  const start = Math.max(at - 40, 0);
  return text.slice(start, start + 160);
}
/** A full pull request address names a canonical host, a readable repository and a number. */
function pullAddress(text: string) {
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    return null;
  }
  const path = /^\/([^/]+\/[^/]+)\/pull\/([1-9][0-9]*)\/?$/.exec(url.pathname);
  if (!["http:", "https:"].includes(url.protocol) || !path?.[1] || !path[2]) return null;
  return { host: url.host.toLowerCase(), name: path[1].toLowerCase(), number: Number(path[2]) };
}
function pullHit(
  link: ThreadPullLink,
  term: string,
  environmentId: EnvironmentId,
): SearchHit | null {
  const base = { kind: "pull" as const, environmentId, threadId: link.threadId, link };
  const digits = /^#?([0-9]+)$/.exec(term)?.[1];
  if (digits) {
    const found = quality(String(link.pull.number), digits);
    return found && { ...base, field: "number", quality: found, matched: String(link.pull.number) };
  }
  const address = pullAddress(term);
  if (address) {
    const saved = pullAddress(link.url);
    const same =
      address.host === link.pull.repository.host &&
      address.number === link.pull.number &&
      (address.name === link.repositoryName.toLowerCase() || address.name === saved?.name);
    return same ? { ...base, field: "url", quality: "exact", matched: link.url } : null;
  }
  const found = quality(link.url, term);
  return found && { ...base, field: "url", quality: found, matched: link.url };
}
function threadHits(row: ThreadTerms, term: string, environmentId: EnvironmentId) {
  const hits: SearchHit[] = [];
  const base = { kind: "thread" as const, environmentId, threadId: row.threadId };
  // Whichever branches match, the thread gets one branch hit: the best match, then the name.
  const branches = [...new Set([...row.branches, ...row.links.map((link) => link.source.name)])];
  const branch = branches
    .flatMap((name) => {
      const found = quality(name, term);
      return found ? [{ name, found }] : [];
    })
    .sort((a, b) => rank[a.found] - rank[b.found] || utf8Order(a.name, b.name))[0];
  for (const [field, value] of [
    ["title", row.title],
    ["project", row.projectName],
  ] as const) {
    const found = quality(value, term);
    if (found) hits.push({ ...base, field, quality: found, matched: value });
  }
  if (branch) hits.push({ ...base, field: "branch", quality: branch.found, matched: branch.name });
  for (const link of row.links) {
    const hit = pullHit(link, term, environmentId);
    if (hit) hits.push(hit);
  }
  return hits;
}
const hitThread = (hit: SearchHit) =>
  hit.kind === "timeline" ? hit.locator.viewingThreadId : hit.threadId;
const fieldOrder = ["title", "project", "branch", "number", "url", "message", "plan"];
function hitOrder(a: SearchHit, b: SearchHit) {
  const pull = (hit: SearchHit) =>
    hit.kind === "pull"
      ? canonicalJson([hit.link.pull.repository.host, hit.link.pull.repository.id])
      : "";
  return (
    rank[a.quality] - rank[b.quality] ||
    utf8Order(hitThread(a), hitThread(b)) ||
    fieldOrder.indexOf(a.field) - fieldOrder.indexOf(b.field) ||
    utf8Order(pull(a), pull(b)) ||
    (a.kind === "pull" && b.kind === "pull" ? a.link.pull.number - b.link.pull.number : 0)
  );
}
/** A person's message wins, then the newer creation position, then the stable ID. */
function betterBody(a: BodyCandidate & { found: SearchQuality }, b: typeof a) {
  return (
    rank[a.found] - rank[b.found] ||
    Number(b.person) - Number(a.person) ||
    comparePositions(b.created, a.created) ||
    utf8Order(a.messageId, b.messageId)
  );
}
function timelineOrder(a: TimelineBound, b: TimelineBound) {
  return (
    comparePositions(a.created, b.created) ||
    utf8Order(a.source, b.source) ||
    utf8Order(a.type, b.type) ||
    utf8Order(a.id, b.id)
  );
}
const timelineBound = (item: TimelineCandidate): TimelineBound => ({
  created: item.created,
  source: item.sourceThreadId,
  type: item.kind,
  id: item.itemId,
});
export const orderTimelineCandidates = (items: TimelineCandidate[]) =>
  items.sort((a, b) => timelineOrder(timelineBound(a), timelineBound(b)));
const minPosition = (a: string, b: string) => (comparePositions(a, b) <= 0 ? a : b);
const positionKey = (view: Pick<SavedSearchView, "scan" | "after" | "pending">) =>
  canonicalJson([view.scan, view.after, view.pending.length]);

export type SearchPageResult =
  | { kind: "page"; page: SearchPage; save: SavedSearchView | null }
  | { kind: "cursorExpired" | "notFound" };
/**
 * Reads one page at the query's snapshot. The caller supplies committed rows and the index
 * coverage from one transaction. Only authorized rows are counted or returned.
 */
export function searchPage({
  actor,
  scope,
  query,
  continuation,
  readView,
  indexCoverage,
}: {
  actor: PrincipalId;
  scope: SearchScope;
  query: SearchQuery;
  continuation: string | null;
  readView: SearchReadView;
  indexCoverage: IndexCoverage;
}): SearchPageResult {
  const term = foldSearchText(query.text);
  const queryKey = canonicalJson(query);
  let view: SavedSearchView;
  if (continuation === null)
    view = {
      actor,
      query: queryKey,
      snapshot: readView.snapshot,
      pending: [],
      returned: [],
      metadata: false,
      scan: "0",
      after: null,
    };
  else {
    const parsed = decodeSearchContinuation(continuation);
    const saved = readView.saved;
    const now = readView.snapshot;
    if (
      !parsed ||
      !saved ||
      parsed.viewId !== saved.id ||
      parsed.actor !== actor ||
      saved.view.actor !== actor ||
      parsed.query !== queryKey ||
      saved.view.query !== queryKey ||
      parsed.through !== saved.view.snapshot.through ||
      parsed.position !== positionKey(saved.view) ||
      saved.view.snapshot.environmentId !== scope.environmentId ||
      saved.view.snapshot.environmentId !== now.environmentId ||
      saved.view.snapshot.databaseGeneration !== now.databaseGeneration ||
      saved.view.snapshot.visibilityGeneration !== now.visibilityGeneration ||
      readView.now - saved.view.snapshot.startedAt > searchSnapshotMs
    )
      return { kind: "cursorExpired" };
    view = saved.view;
  }
  const snapshot = view.snapshot;
  const inSnapshot = (position: string) => comparePositions(position, snapshot.through) <= 0;
  let checked = 0;
  let hits: SearchHit[];
  let remaining: boolean;
  const next: SavedSearchView = { ...view, pending: [] };
  if (query.kind === "timeline") {
    if (!scope.canRead(query.threadId)) return { kind: "notFound" };
    const timeline = readView.timeline(query.threadId);
    if (!timeline) return { kind: "notFound" };
    const candidates = timeline.filter(
      (item) => scope.canRead(item.sourceThreadId) && inSnapshot(item.created),
    );
    const after = view.after;
    const start = after
      ? candidates.findIndex((item) => timelineOrder(timelineBound(item), after) > 0)
      : 0;
    const batch = start < 0 ? [] : candidates.slice(start, start + timelineBatchSize);
    checked = batch.length;
    hits = batch.flatMap((item): SearchHit[] => {
      const found = quality(item.text, term);
      return found
        ? [
            {
              kind: "timeline",
              field: item.kind,
              quality: found,
              snippet: snippet(item.text, term),
              locator: {
                environmentId: scope.environmentId,
                viewingThreadId: query.threadId,
                sourceThreadId: item.sourceThreadId,
                kind: item.kind,
                itemId: item.itemId,
                createdPosition: item.created,
                observedVersion: v.parse(SearchLocatorSchema.entries.observedVersion, item.version),
                anchor: null,
              },
            },
          ]
        : [];
    });
    const last = batch.at(-1);
    if (last) next.after = timelineBound(last);
    remaining = start >= 0 && start + batch.length < candidates.length;
  } else {
    hits = [...view.pending];
    if (!view.metadata) {
      for (const row of readView.threads()) {
        if (!scope.canRead(row.threadId) || !inSnapshot(row.createdPosition)) continue;
        checked++;
        hits.push(...threadHits(row, term, scope.environmentId));
      }
      next.metadata = true;
    }
    // The index may trail the snapshot, or a rebuild may have moved it back. That range stays open.
    const through = minPosition(indexCoverage.covered, snapshot.through);
    if (comparePositions(through, view.scan) > 0) {
      const read = readView.messages({
        term,
        after: v.parse(SearchLocatorSchema.entries.createdPosition, view.scan),
        through: v.parse(SearchLocatorSchema.entries.createdPosition, through),
        canRead: scope.canRead,
      });
      checked += read.examined;
      const returned = new Set(view.returned);
      const best = new Map<string, BodyCandidate & { found: SearchQuality }>();
      for (const candidate of read.candidates) {
        const found = quality(candidate.text, term);
        if (!found || returned.has(candidate.threadId) || !scope.canRead(candidate.threadId))
          continue;
        const scored = { ...candidate, found };
        const prior = best.get(candidate.threadId);
        if (!prior || betterBody(scored, prior) < 0) best.set(candidate.threadId, scored);
      }
      for (const item of best.values()) {
        returned.add(item.threadId);
        hits.push({
          kind: "timeline",
          field: "message",
          quality: item.found,
          snippet: snippet(item.text, term),
          locator: {
            environmentId: scope.environmentId,
            viewingThreadId: item.threadId,
            sourceThreadId: item.threadId,
            kind: "message",
            itemId: item.messageId,
            createdPosition: item.created,
            observedVersion: v.parse(SearchLocatorSchema.entries.observedVersion, item.version),
            anchor: null,
          },
        });
      }
      next.returned = [...returned];
      next.scan = read.examinedThrough;
    }
    hits.sort(hitOrder);
    next.pending = hits.slice(searchPageSize);
    hits = hits.slice(0, searchPageSize);
    remaining = next.pending.length > 0 || comparePositions(next.scan, snapshot.through) < 0;
  }
  const token: Continuation | null = remaining
    ? {
        actor,
        position: positionKey(next),
        query: queryKey,
        through: snapshot.through,
        viewId: readView.nextViewId,
      }
    : null;
  return {
    kind: "page",
    page: v.parse(SearchPageSchema, {
      snapshot,
      hits,
      coverage: remaining ? "partial" : "complete",
      checked,
      next: token && encode(token),
    }),
    save: remaining ? next : null,
  };
}

export type LocateReadView = {
  /** Authorized rows of the viewing thread and its ancestors, cut at each fork. */
  rows: readonly { row: HistoryRow; source: ThreadId; created: SyncPosition }[];
  /** True when the source sits inside the viewing thread's authorized timeline at that position. */
  visible(item: { source: ThreadId; created: SyncPosition }): boolean;
  removed(source: ThreadId, objectType: "message" | "timelineItem", id: string): boolean;
  /** A stored plan, a null plan for a removed one, or undefined when the source never held it. */
  plan(
    source: ThreadId,
    id: string,
  ): { plan: ThreadPlan | null; created: SyncPosition } | undefined;
};
export type LocatedSource =
  | {
      kind: "located";
      version: string;
      created: SyncPosition;
      item:
        | { kind: "message"; message: Extract<HistoryRow, { objectType: "message" }>["value"] }
        | { kind: "plan"; plan: ThreadPlan }
        | {
            kind: "timelineItem";
            item: Extract<HistoryRow, { objectType: "timelineItem" }>["value"];
          };
    }
  | { kind: "removed" | "unavailable" | "stale" };
/**
 * Resolves a saved hit to its source item. The stable source identity and creation position must
 * still agree. A newer version of the same item is the expected result of a reread.
 */
export function locateHit({
  viewingThread,
  sourceThread,
  kind,
  itemId,
  position,
  observedVersion,
  scope,
  readView,
}: {
  actor: PrincipalId;
  viewingThread: ThreadId;
  sourceThread: ThreadId;
  kind: SearchLocator["kind"];
  itemId: string;
  position: SyncPosition;
  observedVersion: string;
  scope: SearchScope;
  readView: LocateReadView;
}): LocatedSource {
  if (!scope.canRead(viewingThread) || !scope.canRead(sourceThread)) return { kind: "unavailable" };
  const settle = (created: SyncPosition, version: string) =>
    created !== position || BigInt(observedVersion) > BigInt(version) ? "stale" : null;
  if (kind === "plan") {
    const stored = readView.plan(sourceThread, itemId);
    if (!stored || !readView.visible({ source: sourceThread, created: stored.created }))
      return { kind: "unavailable" };
    if (!stored.plan) return { kind: "removed" };
    const stale = settle(stored.created, stored.plan.version);
    if (stale) return { kind: stale };
    return {
      kind: "located",
      version: stored.plan.version,
      created: stored.created,
      item: { kind: "plan", plan: stored.plan },
    };
  }
  const found = readView.rows.find(
    (item) =>
      item.source === sourceThread && item.row.objectType === kind && item.row.value.id === itemId,
  );
  if (!found)
    return { kind: readView.removed(sourceThread, kind, itemId) ? "removed" : "unavailable" };
  const stale = settle(found.created, found.row.value.version);
  if (stale) return { kind: stale };
  const base = {
    kind: "located" as const,
    version: found.row.value.version,
    created: found.created,
  };
  if (found.row.objectType === "message")
    return { ...base, item: { kind: "message", message: found.row.value } };
  if (found.row.objectType === "timelineItem")
    return { ...base, item: { kind: "timelineItem", item: found.row.value } };
  return { kind: "unavailable" };
}

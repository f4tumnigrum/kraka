import type { Database } from "bun:sqlite";
import { basename } from "node:path";
import {
  SearchLocationSchema,
  SearchSnapshotSchema,
  SyncPositionSchema,
  ThreadPlanSchema,
  ThreadPullLinkSchema,
  canonicalJson,
  comparePositions,
  keyString,
  type PrincipalId,
  type RoundId,
  type SearchLocation,
  type SearchLocator,
  type SearchPage,
  type SearchQuery,
  type SyncPosition,
  type ThreadId,
  type ThreadPlan,
  type ThreadPullKey,
  type ThreadPullLink,
} from "@kraka/protocol";
import * as v from "valibot";
import type { FirstSendStore } from "../store/first-send-store";
import { decodeJournalRow } from "./journal-row";
import { visibleThreadRows, type AuthorizedScope } from "./thread-pass";
import {
  decodeSearchContinuation,
  foldSearchText,
  indexCandidateWindow,
  locateHit,
  orderTimelineCandidates,
  scanMessageLimit,
  searchPage,
  searchSnapshotMs,
  type BodyCandidate,
  type SavedSearchView,
  type SearchPageResult,
  type ThreadTerms,
  type TimelineCandidate,
} from "./thread-search";

/** Raising this number discards the derived text index. The next reads rebuild it from the journal. */
const indexFormat = 1;
const maximumOpenSearchViews = 256;
/** The text index holds folded message text only. Bodies stay in the authoritative rows. */
export const threadSearchTables = `
CREATE TABLE IF NOT EXISTS thread_plans(thread TEXT NOT NULL, id TEXT NOT NULL, version TEXT NOT NULL, created TEXT NOT NULL, changed TEXT NOT NULL, data TEXT, PRIMARY KEY(thread,id));
CREATE TABLE IF NOT EXISTS search_state(id INTEGER PRIMARY KEY CHECK(id=1), format INTEGER NOT NULL, covered INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS search_documents(id INTEGER PRIMARY KEY AUTOINCREMENT, thread TEXT NOT NULL, item TEXT NOT NULL, version TEXT NOT NULL, created TEXT NOT NULL, changed INTEGER NOT NULL, person INTEGER NOT NULL, UNIQUE(thread,item));
CREATE INDEX IF NOT EXISTS search_documents_changed ON search_documents(changed);
CREATE VIRTUAL TABLE IF NOT EXISTS search_text USING fts5(text, content='', tokenize='trigram case_sensitive 1');
CREATE TABLE IF NOT EXISTS search_views(id TEXT PRIMARY KEY, actor TEXT NOT NULL, started INTEGER NOT NULL, data TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS search_sync_changed ON sync_rows(CAST(changed AS INTEGER));
`;
const messagePayload = v.object({
  value: v.object({
    text: v.string(),
    version: v.string(),
    author: v.object({ kind: v.string() }),
  }),
});
type Document = {
  id: number;
  thread: ThreadId;
  item: string;
  version: string;
  created: string;
  changed: number;
  person: number;
};
type Access = {
  actor: PrincipalId;
  visibility: string;
  canRead: (threadId: ThreadId) => boolean;
};
/** The committed store a search reads: its database, its journal and the environment it serves. */
export type SearchStore = Pick<FirstSendStore, "db" | "sync"> & {
  writer: Pick<FirstSendStore["writer"], "environmentId">;
};
/** The negotiated read shape. A history anchor is bound to it, so it must match the subscription's. */
export type ReadShape = { timelineItems: boolean; directoryDiff: boolean; protocolMinor: number };
export type SearchObservation =
  | { kind: "coverage"; covered: SyncPosition; head: SyncPosition }
  | { kind: "page"; actor: PrincipalId; query: SearchQuery; page: SearchPage };

/** One request asks about the same thread many times. Its rights are read once per thread. */
function remembered<T extends Access>(access: T): T {
  const known = new Map<ThreadId, boolean>();
  return {
    ...access,
    canRead(threadId: ThreadId) {
      let allowed = known.get(threadId);
      if (allowed === undefined) {
        allowed = access.canRead(threadId);
        known.set(threadId, allowed);
      }
      return allowed;
    },
  };
}

/** Refreshes the readable attributes of a confirmed link. Its durable key and origin stay. */
export function refreshThreadPullLink(
  db: Database,
  key: ThreadPullKey,
  attributes: Partial<
    Pick<ThreadPullLink, "url" | "title" | "repositoryName" | "source" | "target" | "lastState">
  > & { checkedAt: number },
) {
  const where = [
    key.threadId,
    key.pull.repository.host,
    key.pull.repository.id,
    key.pull.number,
  ] as const;
  const row = db
    .query<{ link: string }, [string, string, string, number]>(
      "SELECT link FROM thread_pull_links WHERE thread=? AND host=? AND repository=? AND number=?",
    )
    .get(...where);
  if (!row) return null;
  const link = v.parse(ThreadPullLinkSchema, { ...JSON.parse(row.link), ...attributes });
  db.run(
    "UPDATE thread_pull_links SET link=? WHERE thread=? AND host=? AND repository=? AND number=?",
    [JSON.stringify(link), ...where],
  );
  return link;
}

export class ThreadSearch {
  /** A fixture holds the index reader here. It cannot prove coverage past this position. */
  hold: SyncPosition | null = null;
  observer: ((event: SearchObservation) => void) | undefined;
  clock = () => Date.now();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopFollowing: (() => void) | null = null;
  constructor(private readonly store: SearchStore) {}
  private get db() {
    return this.store.db;
  }
  private meta() {
    const meta = this.db
      .query<{ generation: string; head: string }, []>(
        "SELECT generation,head FROM sync_meta WHERE id=1",
      )
      .get();
    if (!meta) throw Error("Missing sync clock");
    return { generation: meta.generation, head: v.parse(SyncPositionSchema, meta.head) };
  }
  covered(): SyncPosition {
    const state = this.db
      .query<{ format: number; covered: number }, []>(
        "SELECT format,covered FROM search_state WHERE id=1",
      )
      .get();
    if (state?.format === indexFormat) return v.parse(SyncPositionSchema, String(state.covered));
    this.rebuild();
    return v.parse(SyncPositionSchema, "0");
  }
  /** Drops the derived index. Coverage restarts at zero, so open scans stay partial until it returns. */
  rebuild() {
    this.db.transaction(() => {
      this.db.exec(
        "DELETE FROM search_documents; DROP TABLE IF EXISTS search_text; CREATE VIRTUAL TABLE search_text USING fts5(text, content='', tokenize='trigram case_sensitive 1');",
      );
      this.db.run(
        "INSERT INTO search_state VALUES(1,?,0) ON CONFLICT(id) DO UPDATE SET format=excluded.format,covered=0",
        [indexFormat],
      );
    })();
  }
  /** Indexes committed message changes up to the target and returns the proven coverage. */
  advance(target: SyncPosition = this.meta().head, limit = scanMessageLimit): SyncPosition {
    const publish = (covered: SyncPosition) => {
      this.observer?.({ kind: "coverage", covered, head: this.meta().head });
      return covered;
    };
    return this.db.transaction(() => {
      const covered = this.covered();
      const bound =
        this.hold !== null && comparePositions(this.hold, target) < 0 ? this.hold : target;
      if (comparePositions(bound, covered) <= 0) return publish(covered);
      const read = (low: number, high: number, cap: number) =>
        this.db
          .query<
            { source: ThreadId; key: string; changed: number; created: string; payload: string },
            [number, number, number]
          >(
            `SELECT source,key,CAST(changed AS INTEGER) changed,created,payload FROM sync_rows
             WHERE CAST(changed AS INTEGER)>? AND CAST(changed AS INTEGER)<=? AND key LIKE '["message",%'
             ORDER BY CAST(changed AS INTEGER) LIMIT ?`,
          )
          .all(low, high, cap);
      let rows = read(Number(covered), Number(bound), limit + 1);
      let through = Number(bound);
      const overflow = rows[limit];
      if (overflow) {
        // One commit position is indexed whole. Stop before the position the limit would split.
        const kept = rows.filter((row) => row.changed < overflow.changed);
        through = kept.length ? overflow.changed - 1 : overflow.changed;
        rows = kept.length ? kept : read(overflow.changed - 1, overflow.changed, -1);
      }
      const find = this.db.query<{ id: number }, [string, string]>(
        "SELECT id FROM search_documents WHERE thread=? AND item=?",
      );
      const drop = this.db.query("DELETE FROM search_documents WHERE id=?");
      const add = this.db.query(
        "INSERT INTO search_documents(thread,item,version,created,changed,person) VALUES(?,?,?,?,?,?)",
      );
      const text = this.db.query("INSERT INTO search_text(rowid,text) VALUES(?,?)");
      for (const row of rows) {
        const item = v.parse(v.tuple([v.string(), v.string()]), JSON.parse(row.key))[1];
        const prior = find.get(row.source, item);
        // The old text row stays behind without a document. Readers join through documents only.
        if (prior) drop.run(prior.id);
        if (row.payload === null) continue;
        const decoded = decodeJournalRow(JSON.parse(row.payload));
        if (decoded.objectType !== "message") continue;
        const message = decoded.value;
        const id = add.run(
          row.source,
          item,
          message.version,
          row.created,
          row.changed,
          Number(message.author.kind === "person"),
        ).lastInsertRowid;
        text.run(Number(id), foldSearchText(message.text));
      }
      this.db.run("UPDATE search_state SET covered=? WHERE id=1", [through]);
      return publish(v.parse(SyncPositionSchema, String(through)));
    })();
  }
  /** Keeps the index near the committed head between queries. */
  follow() {
    if (this.stopFollowing) return;
    const schedule = () => {
      if (this.timer || !this.stopFollowing) return;
      this.timer = setTimeout(() => {
        this.timer = null;
        if (!this.stopFollowing) return;
        if (this.db.inTransaction) return schedule();
        const head = this.meta().head;
        const covered = this.advance(head, 512);
        const bound =
          this.hold !== null && comparePositions(this.hold, head) < 0 ? this.hold : head;
        if (comparePositions(covered, bound) < 0) schedule();
      }, 0);
      this.timer.unref?.();
    };
    this.stopFollowing = this.store.sync.subscribe(schedule);
    schedule();
  }
  stop() {
    this.stopFollowing?.();
    this.stopFollowing = null;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** Commits the whole plan an attempt reported. The first commit fixes its creation position. */
  commitPlan(input: {
    threadId: ThreadId;
    planId: string;
    roundId: RoundId | null;
    items: readonly { id: string; text: string; state: "pending" | "active" | "complete" }[];
  }): ThreadPlan {
    let changed = false;
    const plan = this.db
      .transaction(() => {
        const prior = this.db
          .query<{ version: string; created: string; data: string | null }, [string, string]>(
            "SELECT version,created,data FROM thread_plans WHERE thread=? AND id=?",
          )
          .get(input.threadId, input.planId);
        if (prior?.data) {
          const stored = v.parse(ThreadPlanSchema, JSON.parse(prior.data));
          if (canonicalJson(stored.items) === canonicalJson(input.items)) return stored;
        }
        if (!this.db.query("SELECT 1 FROM threads WHERE id=?").get(input.threadId))
          throw Error("Unknown plan thread");
        const position = this.store.sync.advanceClock();
        const next = v.parse(ThreadPlanSchema, {
          id: input.planId,
          threadId: input.threadId,
          roundId: input.roundId,
          items: input.items,
          createdPosition: prior?.created ?? position,
          version: String(BigInt(prior?.version ?? "0") + 1n),
        });
        this.db.run(
          "INSERT INTO thread_plans VALUES(?,?,?,?,?,?) ON CONFLICT(thread,id) DO UPDATE SET version=excluded.version,changed=excluded.changed,data=excluded.data",
          [
            next.threadId,
            next.id,
            next.version,
            next.createdPosition,
            position,
            JSON.stringify(next),
          ],
        );
        changed = true;
        return next;
      })
      .immediate();
    if (changed) this.store.sync.notify();
    return plan;
  }
  /** Keeps the key and creation position so a saved hit reports the removal. */
  removePlan(threadId: ThreadId, planId: string) {
    const removed = this.db
      .transaction(() => {
        const prior = this.db
          .query<{ version: string; data: string | null }, [string, string]>(
            "SELECT version,data FROM thread_plans WHERE thread=? AND id=?",
          )
          .get(threadId, planId);
        if (!prior?.data) return false;
        this.db.run(
          "UPDATE thread_plans SET data=NULL,version=?,changed=? WHERE thread=? AND id=?",
          [String(BigInt(prior.version) + 1n), this.store.sync.advanceClock(), threadId, planId],
        );
        return true;
      })
      .immediate();
    if (removed) this.store.sync.notify();
    return removed;
  }
  private plan(threadId: ThreadId, planId: string) {
    const row = this.db
      .query<{ created: string; data: string | null }, [string, string]>(
        "SELECT created,data FROM thread_plans WHERE thread=? AND id=?",
      )
      .get(threadId, planId);
    return row
      ? {
          created: v.parse(SyncPositionSchema, row.created),
          plan: row.data ? v.parse(ThreadPlanSchema, JSON.parse(row.data)) : null,
        }
      : undefined;
  }

  private threads(): ThreadTerms[] {
    const projects = new Map(
      this.db
        .query<{ id: string; path: string }, []>("SELECT id,path FROM projects")
        .all()
        .map((row) => [row.id, basename(row.path)]),
    );
    // One thread can hold several claims, each with its own branch.
    const branches = new Map<string, string[]>();
    for (const row of this.db
      .query<{ thread: string; branch: string | null }, []>(
        "SELECT thread,json_extract(data,'$.claim.branch') branch FROM managed_worktrees",
      )
      .all()) {
      if (row.branch === null) continue;
      const list = branches.get(row.thread) ?? [];
      list.push(row.branch);
      branches.set(row.thread, list);
    }
    const links = new Map<string, ThreadPullLink[]>();
    for (const row of this.db
      .query<{ thread: string; link: string }, []>(
        "SELECT thread,link FROM thread_pull_links ORDER BY thread,position",
      )
      .all()) {
      const list = links.get(row.thread) ?? [];
      list.push(v.parse(ThreadPullLinkSchema, JSON.parse(row.link)));
      links.set(row.thread, list);
    }
    const created = this.db.query<{ created: string }, [string, string]>(
      "SELECT created FROM sync_rows WHERE source=? AND key=?",
    );
    return this.db
      .query<{ id: ThreadId; title: string; project: string }, []>(
        "SELECT id,json_extract(data,'$.title') title,json_extract(data,'$.projectId') project FROM threads",
      )
      .all()
      .map((row) => ({
        threadId: row.id,
        createdPosition: v.parse(
          SyncPositionSchema,
          created.get(row.id, keyString({ objectType: "thread", id: row.id }))?.created ?? "0",
        ),
        title: row.title,
        projectName: projects.get(row.project) ?? "",
        branches: branches.get(row.id) ?? [],
        links: links.get(row.id) ?? [],
      }));
  }
  private messages(range: {
    term: string;
    after: SyncPosition;
    through: SyncPosition;
    canRead: (threadId: ThreadId) => boolean;
  }) {
    const indexed = [...range.term].length >= 3;
    const limit = indexed ? indexCandidateWindow : scanMessageLimit;
    const columns = "d.id,d.thread,d.item,d.version,d.created,d.changed,d.person";
    const bounds = [Number(range.after), Number(range.through), limit + 1] as const;
    let rows = indexed
      ? this.db
          .query<Document, [string, number, number, number]>(
            `SELECT ${columns} FROM search_text JOIN search_documents d ON d.id=search_text.rowid
             WHERE search_text MATCH ? AND d.changed>? AND d.changed<=? ORDER BY d.changed,d.id LIMIT ?`,
          )
          .all(`"${range.term.replaceAll('"', '""')}"`, ...bounds)
      : this.db
          .query<Document, [number, number, number]>(
            `SELECT ${columns} FROM search_documents d WHERE d.changed>? AND d.changed<=? ORDER BY d.changed,d.id LIMIT ?`,
          )
          .all(...bounds);
    let examinedThrough = range.through;
    const overflow = rows[limit];
    if (overflow) {
      const kept = rows.filter((row) => row.changed < overflow.changed);
      rows = kept.length ? kept : rows.filter((row) => row.changed === overflow.changed);
      examinedThrough = v.parse(
        SyncPositionSchema,
        String(kept.length ? overflow.changed - 1 : overflow.changed),
      );
    }
    const current = this.db.query<{ payload: string | null }, [string, string]>(
      "SELECT payload FROM sync_rows WHERE source=? AND key=?",
    );
    const candidates: BodyCandidate[] = [];
    let examined = 0;
    for (const row of rows) {
      if (!range.canRead(row.thread)) continue;
      examined++;
      const stored = current.get(row.thread, JSON.stringify(["message", row.item]))?.payload;
      if (!stored) continue;
      const message = v.parse(messagePayload, JSON.parse(stored)).value;
      // A superseded version is examined again at the position that replaced it.
      if (message.version !== row.version || !foldSearchText(message.text).includes(range.term))
        continue;
      candidates.push({
        threadId: row.thread,
        messageId: row.item,
        version: row.version,
        created: v.parse(SyncPositionSchema, row.created),
        person: row.person === 1,
        text: message.text,
      });
    }
    return { candidates, examined, examinedThrough };
  }
  private scope(threadId: ThreadId, access: Access, shape: ReadShape): AuthorizedScope {
    return {
      threadId,
      environmentId: this.store.writer.environmentId,
      canRead: access.canRead,
      ...shape,
    };
  }
  private timeline(threadId: ThreadId, access: Access): TimelineCandidate[] | null {
    const scope = this.scope(threadId, access, {
      timelineItems: false,
      directoryDiff: false,
      protocolMinor: 1,
    });
    const view = this.store.sync.read(scope, access.visibility);
    const { rows, visible } = visibleThreadRows(scope, view);
    if (!rows.some((item) => item.row.objectType === "thread" && item.source === threadId))
      return null;
    const candidates: TimelineCandidate[] = [];
    const sources = new Set<ThreadId>();
    for (const item of rows) {
      sources.add(item.source);
      if (item.row.objectType === "message")
        candidates.push({
          sourceThreadId: item.source,
          kind: "message",
          itemId: item.row.value.id,
          version: item.row.value.version,
          created: item.created,
          text: item.row.value.text,
        });
    }
    const plans = this.db.query<{ created: string; data: string }, [string]>(
      "SELECT created,data FROM thread_plans WHERE thread=? AND data IS NOT NULL",
    );
    for (const source of sources)
      for (const row of plans.all(source)) {
        const created = v.parse(SyncPositionSchema, row.created);
        if (!visible({ source, created })) continue;
        const plan = v.parse(ThreadPlanSchema, JSON.parse(row.data));
        candidates.push({
          sourceThreadId: source,
          kind: "plan",
          itemId: plan.id,
          version: plan.version,
          created,
          text: plan.items.map((item) => item.text).join("\n"),
        });
      }
    return orderTimelineCandidates(candidates);
  }

  search(request: Access & { query: SearchQuery; continuation: string | null }): SearchPageResult {
    const access = remembered(request);
    const { actor, query, continuation } = request;
    const result = this.db
      .transaction((): SearchPageResult => {
        const meta = this.meta();
        const now = this.clock();
        const snapshot = v.parse(SearchSnapshotSchema, {
          environmentId: this.store.writer.environmentId,
          databaseGeneration: meta.generation,
          visibilityGeneration: access.visibility,
          through: meta.head,
          startedAt: now,
        });
        let saved: { id: string; view: SavedSearchView } | null = null;
        if (continuation !== null) {
          const parsed = decodeSearchContinuation(continuation);
          const row =
            parsed &&
            this.db
              .query<{ data: string }, [string, string]>(
                "SELECT data FROM search_views WHERE id=? AND actor=?",
              )
              .get(parsed.viewId, actor);
          if (!parsed || !row) return { kind: "cursorExpired" };
          saved = { id: parsed.viewId, view: JSON.parse(row.data) };
        }
        if (query.kind === "threads")
          this.advance(v.parse(SyncPositionSchema, (saved?.view.snapshot ?? snapshot).through));
        const nextViewId = crypto.randomUUID();
        const page = searchPage({
          actor,
          scope: { environmentId: this.store.writer.environmentId, canRead: access.canRead },
          query,
          continuation,
          indexCoverage: { covered: this.covered() },
          readView: {
            snapshot,
            now,
            saved,
            nextViewId,
            threads: () => this.threads(),
            messages: (range) => this.messages(range),
            timeline: (threadId) => this.timeline(threadId, access),
          },
        });
        if (page.kind === "page" && page.save) {
          this.db.run("DELETE FROM search_views WHERE started<?", [now - searchSnapshotMs]);
          this.db
            .query(
              "DELETE FROM search_views WHERE rowid NOT IN (SELECT rowid FROM search_views ORDER BY rowid DESC LIMIT ?)",
            )
            .run(maximumOpenSearchViews - 1);
          this.db.run("INSERT INTO search_views VALUES(?,?,?,?)", [
            nextViewId,
            actor,
            page.save.snapshot.startedAt,
            JSON.stringify(page.save),
          ]);
        }
        return page;
      })
      .immediate();
    if (result.kind === "page") this.observer?.({ kind: "page", actor, query, page: result.page });
    return result;
  }
  /** Finds the source again and opens a fresh history page around its original position. */
  locate(request: Access & { locator: SearchLocator; shape: ReadShape }): SearchLocation {
    const access = remembered(request);
    const { locator } = request;
    return this.db
      .transaction((): SearchLocation => {
        if (locator.environmentId !== this.store.writer.environmentId)
          return { kind: "unavailable" };
        if (locator.kind === "timelineItem" && !access.shape.timelineItems)
          return { kind: "unavailable" };
        const scope = this.scope(locator.viewingThreadId, access, access.shape);
        const view = this.store.sync.read(scope, access.visibility);
        const { rows, visible } = visibleThreadRows(scope, view);
        const source = locateHit({
          actor: access.actor,
          viewingThread: locator.viewingThreadId,
          sourceThread: locator.sourceThreadId,
          kind: locator.kind,
          itemId: locator.itemId,
          position: locator.createdPosition,
          observedVersion: locator.observedVersion,
          scope: { environmentId: scope.environmentId, canRead: access.canRead },
          readView: {
            rows,
            visible,
            removed: (thread, objectType, id) =>
              view.deletions.some(
                (item) =>
                  item.source === thread &&
                  item.key.objectType === objectType &&
                  item.key.id === id &&
                  visible(item),
              ),
            plan: (thread, id) => this.plan(thread, id),
          },
        });
        if (source.kind !== "located") return source;
        const page = this.store.sync.history(scope, access.visibility, access.actor, null, {
          created: source.created,
          source: locator.sourceThreadId,
          type: locator.kind,
          id: locator.itemId,
        });
        if (!page) return { kind: "unavailable" };
        return v.parse(SearchLocationSchema, {
          kind: "located",
          locator: { ...locator, observedVersion: source.version, anchor: page.anchor },
          verifiedAt: page.verifiedAt,
          position: source.created,
          item: source.item,
        });
      })
      .immediate();
  }
}

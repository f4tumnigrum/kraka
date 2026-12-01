import * as v from "valibot";
import {
  SyncPositionSchema,
  ThreadIdSchema,
  ThreadPullKeySchema,
  ThreadPullLinkSchema,
  type SearchPage,
  type SearchQuery,
} from "@kraka/protocol";
import { linkThreadPull, refreshThreadPullLink, type EnvironmentStore } from "@kraka/environment";

/** Controls the coordinator sends over the writer's private channel. None is a signed request. */
export const searchControl = v.variant("kind", [
  v.strictObject({
    kind: v.literal("plan"),
    threadId: ThreadIdSchema,
    planId: v.string(),
    items: v.array(
      v.strictObject({
        id: v.string(),
        text: v.string(),
        state: v.picklist(["pending", "active", "complete"]),
      }),
    ),
  }),
  // Holds the index reader at this committed position, or at the current head.
  v.strictObject({ kind: v.literal("hold"), position: v.optional(SyncPositionSchema) }),
  // Releases the reader and answers with the coverage it then published.
  v.strictObject({ kind: v.literal("release") }),
  v.strictObject({ kind: v.literal("head") }),
  // The pages completed since the last read of this list.
  v.strictObject({ kind: v.literal("pages") }),
  v.strictObject({
    kind: v.literal("link"),
    link: v.omit(ThreadPullLinkSchema, ["stackPosition"]),
  }),
  v.strictObject({
    kind: v.literal("refreshLink"),
    key: ThreadPullKeySchema,
    attributes: v.strictObject({
      url: ThreadPullLinkSchema.entries.url,
      title: v.string(),
      repositoryName: ThreadPullLinkSchema.entries.repositoryName,
      checkedAt: v.number(),
    }),
  }),
]);
export type SearchControl = v.InferInput<typeof searchControl>;
export type CompletedSearchPage = {
  query: SearchQuery;
  snapshot: SearchPage["snapshot"];
  next: string | null;
  checked: number;
  coverage: SearchPage["coverage"];
  hits: number;
};
export type IndexCoverage = { covered: string; head: string; hold: string | null };

/** Registers the page listener when the store opens, before any seeded mutation. */
export function serveSearchControls(store: EnvironmentStore) {
  const search = store.services.search;
  let pages: CompletedSearchPage[] = [];
  search.observer = (event) => {
    if (event.kind !== "page") return;
    const { snapshot, next, checked, coverage, hits } = event.page;
    pages.push({ query: event.query, snapshot, next, checked, coverage, hits: hits.length });
  };
  const head = () =>
    v.parse(
      SyncPositionSchema,
      store.db.query<{ head: string }, []>("SELECT head FROM sync_meta WHERE id=1").get()?.head,
    );
  const coverage = (): IndexCoverage => ({
    covered: search.covered(),
    head: head(),
    hold: search.hold,
  });
  const committed = <T>(write: () => T) => {
    const result = store.db.transaction(() => {
      const value = write();
      store.sync.advanceClock();
      return value;
    })();
    store.sync.notify();
    return result;
  };
  return (raw: unknown): unknown => {
    const command = v.parse(searchControl, raw);
    switch (command.kind) {
      case "plan":
        return search.commitPlan({ ...command, roundId: null });
      case "hold":
        search.hold = command.position ?? head();
        return coverage();
      case "release":
        search.hold = null;
        search.advance();
        return coverage();
      case "head":
        return coverage();
      case "pages": {
        const completed = pages;
        pages = [];
        return completed;
      }
      case "link":
        return committed(() => linkThreadPull(store.db, command.link));
      case "refreshLink":
        return committed(() => refreshThreadPullLink(store.db, command.key, command.attributes));
    }
  };
}

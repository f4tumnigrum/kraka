import {
  ObjectKeySchema,
  SearchLocatorSchema,
  canonicalJson,
  keyString,
  sameHead,
  type CommandReceipt,
  type EnvironmentId,
  type HistoryPage,
  type HistoryRow,
  type SearchHit,
  type SearchLocation,
  type SearchLocator,
  type SearchPage,
  type SearchSnapshot,
  type SyncCursor,
} from "@kraka/protocol";
import * as v from "valibot";
import { scopeKey, type ThreadCache } from "./thread-pass";

const prefix = "kraka-hit:";
export function formatSearchLocator(locator: SearchLocator) {
  return prefix + encodeURIComponent(canonicalJson(v.parse(SearchLocatorSchema, locator)));
}
export function parseSearchLocator(token: string): SearchLocator {
  try {
    if (!token.startsWith(prefix)) throw Error("Missing prefix");
    const locator = v.parse(
      SearchLocatorSchema,
      JSON.parse(decodeURIComponent(token.slice(prefix.length))),
    );
    if (formatSearchLocator(locator) !== token) throw Error("Decorated token");
    return locator;
  } catch {
    throw Error("Invalid search hit");
  }
}

export type EnvironmentSearch =
  | { status: "pending"; checked: number }
  | { status: "partial"; snapshot: SearchSnapshot; next: string; checked: number }
  | { status: "complete"; snapshot: SearchSnapshot; checked: number }
  | {
      status: "disconnected";
      snapshot: SearchSnapshot | null;
      next: string | null;
      checked: number;
    }
  | { status: "expired"; checked: number };
const quality = { exact: 0, prefix: 1, substring: 2 };
const hitThread = (hit: SearchHit) =>
  hit.kind === "timeline" ? hit.locator.viewingThreadId : hit.threadId;
const hitEnvironment = (hit: SearchHit) =>
  hit.kind === "timeline" ? hit.locator.environmentId : hit.environmentId;
function hitKey(hit: SearchHit) {
  return canonicalJson(
    hit.kind === "timeline"
      ? [
          hit.locator.environmentId,
          hit.locator.sourceThreadId,
          hit.locator.kind,
          hit.locator.itemId,
        ]
      : hit.kind === "pull"
        ? [hit.environmentId, hit.threadId, hit.link.pull]
        : [hit.environmentId, hit.threadId, hit.field],
  );
}
export class SearchProgress {
  private readonly states = new Map<EnvironmentId, EnvironmentSearch>();
  private readonly found = new Map<EnvironmentId, Map<string, SearchHit>>();
  constructor(environments: readonly EnvironmentId[]) {
    for (const id of environments) this.restart(id);
  }
  private state(environmentId: EnvironmentId) {
    const state = this.states.get(environmentId);
    if (!state) throw Error("Search was not requested from this environment");
    return state;
  }
  restart(environmentId: EnvironmentId) {
    this.states.set(environmentId, { status: "pending", checked: 0 });
    this.found.set(environmentId, new Map());
  }
  page(environmentId: EnvironmentId, page: SearchPage) {
    const state = this.state(environmentId);
    const snapshot = "snapshot" in state ? state.snapshot : null;
    if (
      page.snapshot.environmentId !== environmentId ||
      (snapshot && canonicalJson(snapshot) !== canonicalJson(page.snapshot)) ||
      state.status === "complete" ||
      state.status === "expired" ||
      (page.coverage === "partial") !== (page.next !== null)
    )
      throw Error("Search page does not continue this query");
    const hits = this.found.get(environmentId) ?? new Map<string, SearchHit>();
    for (const hit of page.hits) {
      if (hitEnvironment(hit) !== environmentId)
        throw Error("Search hit names another environment");
      hits.set(hitKey(hit), hit);
    }
    this.found.set(environmentId, hits);
    const checked = state.checked + page.checked;
    this.states.set(
      environmentId,
      page.next === null
        ? { status: "complete", snapshot: page.snapshot, checked }
        : { status: "partial", snapshot: page.snapshot, next: page.next, checked },
    );
  }
  disconnected(environmentId: EnvironmentId) {
    const state = this.state(environmentId);
    if (state.status === "complete" || state.status === "expired") return;
    this.states.set(environmentId, {
      status: "disconnected",
      snapshot: "snapshot" in state ? state.snapshot : null,
      next: "next" in state ? state.next : null,
      checked: state.checked,
    });
  }
  expired(environmentId: EnvironmentId) {
    this.states.set(environmentId, {
      status: "expired",
      checked: this.state(environmentId).checked,
    });
  }
  continuation(environmentId: EnvironmentId): { continuation: string | null } | null {
    const state = this.state(environmentId);
    if (state.status === "complete" || state.status === "expired") return null;
    return { continuation: "next" in state ? state.next : null };
  }
  reconnected(environmentId: EnvironmentId) {
    const state = this.state(environmentId);
    if (state.status !== "disconnected") return;
    this.states.set(
      environmentId,
      state.snapshot && state.next
        ? { status: "partial", snapshot: state.snapshot, next: state.next, checked: state.checked }
        : { status: "pending", checked: state.checked },
    );
  }
  get coverage(): "complete" | "partial" {
    return [...this.states.values()].every((state) => state.status === "complete")
      ? "complete"
      : "partial";
  }
  environments() {
    return [...this.states].map(([environmentId, state]) => ({ environmentId, ...state }));
  }
  hits(): SearchHit[] {
    const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
    return [...this.found.values()]
      .flatMap((hits) => [...hits.values()])
      .sort(
        (a, b) =>
          quality[a.quality] - quality[b.quality] ||
          order(hitEnvironment(a), hitEnvironment(b)) ||
          order(hitThread(a), hitThread(b)) ||
          order(hitKey(a), hitKey(b)),
      );
  }
}

export function cachedSearchItem(
  cache: ThreadCache,
  locator: SearchLocator,
  current: SyncCursor | null,
): { row: HistoryRow; verified: boolean } | null {
  if (locator.kind === "plan") return null;
  const key = keyString(
    v.parse(
      ObjectKeySchema,
      locator.kind === "timelineItem"
        ? { objectType: "timelineItem", threadId: locator.sourceThreadId, id: locator.itemId }
        : { objectType: "message", id: locator.itemId },
    ),
  );
  const row = cache.rows[key]?.row;
  if (!row) return null;
  const window = current && cache.scopes[scopeKey(current)];
  const verified =
    (!!window && key in window.members && sameHead(window.cursor, current)) ||
    Object.values(cache.history).some(
      (page) => page.keys.includes(key) && sameHead(page.verifiedAt, current),
    );
  return { row, verified };
}

export async function reopenSearchHit(
  client: {
    rpc(method: "thread.locateHit", payload: { locator: SearchLocator }): Promise<CommandReceipt>;
    history(anchor: HistoryPage["anchor"]): Promise<HistoryPage>;
  },
  locator: SearchLocator,
): Promise<{ location: SearchLocation; page: HistoryPage | null }> {
  const receipt = await client.rpc("thread.locateHit", { locator });
  if (receipt.kind !== "accepted" || receipt.result.kind !== "threadHitLocated")
    throw Error(receipt.kind === "rejected" ? receipt.failure.kind : "Search hit unavailable");
  const location = receipt.result.location;
  if (location.kind !== "located") return { location, page: null };
  return { location, page: await client.history(location.locator.anchor) };
}

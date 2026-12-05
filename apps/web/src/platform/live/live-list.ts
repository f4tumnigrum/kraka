import { type ListReading, SearchProgress } from "@kraka/client-runtime";
import { type ListThread, Refusal, maxTitle } from "@kraka/interface-core";
import {
  ObjectVersionSchema,
  type ProjectId,
  ProjectIdSchema,
  type SearchHit,
  ThreadChangeSchema,
  ThreadIdSchema,
  type ThreadPageQuery,
} from "@kraka/protocol";
import { Store } from "../../lib/store";
import * as v from "valibot";
import type { Readable, ThreadList, ThreadListClient, ThreadSearch } from "../contract";
import { type AccessScope, linkScope } from "./access-scope";
import type { EnvironmentLink, ListFeed } from "./link";
import { type Overlay, liveOverlays, projectList, threadOf, versionsOf } from "./list-projection";
import { type ResultOf, parsed, refusal, requestResult, sendableOf } from "./work-request";

const searchPages = 4;
const archivePages = 20;
const settledPages = 8;
const searchLength = 512;

function hitThread(hit: SearchHit): string {
  return hit.kind === "timeline" ? hit.locator.viewingThreadId : hit.threadId;
}

const noProjects: Readable<readonly string[]> = { get: () => [], subscribe: () => () => undefined };

interface Opened {
  readonly projectId: ProjectId | null;
  readonly feed: ListFeed;
  more: boolean;
  last?: ListReading;
}

export function threadList(
  link: EnvironmentLink,
  projects: Readable<readonly string[]> = noProjects,
  scope: AccessScope = linkScope(link),
): ThreadListClient {
  let feeds = new Map<string, Opened>();
  let overlays = new Map<string, Overlay>();
  const removed = new Set<string>();
  let archived: readonly ListThread[] = [];
  let readings: readonly (ListReading | null)[] = [];
  let unfollow: () => void = () => undefined;

  const scopes = (): readonly (ProjectId | null)[] => {
    const own = link.state.get().project;
    if (scope.get() === "environment") return [null];
    const granted = projects
      .get()
      .flatMap((id) => {
        const parsedId = v.safeParse(ProjectIdSchema, id);
        return parsedId.success ? [parsedId.output] : [];
      })
      .filter((id) => id !== own);
    return own === null ? [...new Set(granted)] : [own, ...new Set(granted)];
  };
  const opened = (): Opened[] => [...feeds.values()];
  const scopeIds = (): (ProjectId | null)[] => opened().map((held) => held.projectId);

  const linkOf = (): ThreadList["link"] => {
    const live = opened().filter((held) => held.feed.scope.get().phase !== "refused");
    if (
      live.length > 0 &&
      live.every(
        (held) => held.feed.reading.get() !== null && held.feed.scope.get().phase === "current",
      )
    )
      return "current";
    const phase = link.state.get().session.phase;
    if (phase === "closed" || phase === "failed" || phase === "unpaired") return "offline";
    return live.length === 0 && feeds.size > 0 ? "offline" : "connecting";
  };

  const readingOf = (held: Opened): ListReading | null => {
    const reading = held.feed.reading.get();
    if (reading !== null) {
      held.last = reading;
      return reading;
    }
    if (held.feed.scope.get().phase === "refused") delete held.last;
    return held.last ?? null;
  };

  const build = (): ThreadList => {
    const next = opened().map(readingOf);
    if (next.length !== readings.length || next.some((reading, at) => reading !== readings[at])) {
      readings = next;
      overlays = liveOverlays(overlays, next);
      const present = versionsOf(next);
      for (const id of [...removed]) if (!present.has(id)) removed.delete(id);
    }
    return projectList({
      link: linkOf(),
      parts: opened().map((held) => ({
        reading: readingOf(held),
        pages: held.feed.earlier.get(),
      })),
      overlays,
      removed,
    });
  };

  let state: Store<ThreadList> | null = null;
  const publish = (): void => {
    state?.set(build());
  };
  const follow = (): (() => void) => {
    const stops = opened().flatMap((held) => [
      held.feed.reading.subscribe(publish),
      held.feed.scope.subscribe(publish),
      held.feed.earlier.subscribe(publish),
    ]);
    return () => {
      for (const stop of stops) stop();
    };
  };
  const reopen = (): void => {
    const wanted = scopes();
    const keys = wanted.map((id) => String(id));
    const same = keys.length === feeds.size && keys.every((key) => feeds.has(key));
    if (same) return;
    unfollow();
    const next = new Map<string, Opened>();
    for (const projectId of wanted) {
      const key = String(projectId);
      next.set(key, feeds.get(key) ?? { projectId, feed: link.openList(projectId), more: true });
    }
    const dropped = [...feeds.entries()].filter(([key]) => !next.has(key));
    for (const [, held] of dropped) held.feed.close();
    const lostOwn = feeds.size > 0 && !feeds.has(keys[0] ?? "");
    feeds = next;
    if (lostOwn) {
      overlays = new Map();
      removed.clear();
      archived = [];
    }
    unfollow = follow();
  };
  reopen();
  state = new Store<ThreadList>(build());
  const list = state;
  link.state.subscribe(() => {
    reopen();
    publish();
  });
  scope.subscribe(() => {
    reopen();
  });
  projects.subscribe(() => {
    reopen();
    publish();
  });

  const known = (threadId: string): ListThread | undefined => {
    const shown = list.get();
    return (
      shown.rows.find((row) => row.summary.threadId === threadId)?.summary ??
      shown.earlier.find((thread) => thread.threadId === threadId) ??
      archived.find((thread) => thread.threadId === threadId)
    );
  };

  const overlay = (summary: ListThread, fresh: boolean): void => {
    const seen = versionsOf(readings).get(summary.threadId) ?? null;
    if (fresh && seen === summary.version) return;
    overlays = new Map(overlays).set(summary.threadId, { summary, seen });
    publish();
  };

  const baseOf = (thread: ListThread) => {
    if (thread.threadVersion === undefined) throw refusal("local.client.daemon_too_old");
    return parsed(ObjectVersionSchema, thread.threadVersion, "baseVersion");
  };

  const pages = async (
    query: ThreadPageQuery,
    limit: number,
    enough: (rows: readonly ListThread[]) => boolean,
  ): Promise<ListThread[]> => {
    const found: ListThread[] = [];
    let continuation: string | null = null;
    for (let page = 0; page < limit; page++) {
      const result: ResultOf<"threadPage"> = await requestResult(
        link,
        "thread.readPage",
        { query, continuation },
        "threadPage",
      );
      found.push(...result.page.rows.map((row) => threadOf(row.summary)));
      continuation = result.page.next;
      if (continuation === null || enough(found)) break;
    }
    return found;
  };

  const readArchived = async (): Promise<readonly ListThread[]> => {
    const rows: ListThread[] = [];
    for (const projectId of scopeIds())
      rows.push(...(await pages({ kind: "archived", projectId }, archivePages, () => false)));
    archived = rows
      .filter((thread) => thread.lifecycle.archivedAt !== null)
      .sort(
        (a, b) =>
          (b.lifecycle.archivedAt ?? 0) - (a.lifecycle.archivedAt ?? 0) ||
          (a.threadId < b.threadId ? -1 : 1),
      );
    return archived;
  };

  const search = async (text: string): Promise<ThreadSearch> => {
    const wanted = text.trim().slice(0, searchLength);
    if (wanted === "") return { threads: [], complete: true };
    const session = sendableOf(link);
    if (session === null) throw refusal("local.client.offline");
    const environmentId = session.authorization.environmentId;
    const progress = new SearchProgress([environmentId]);
    for (let page = 0; page < searchPages; page++) {
      const next = progress.continuation(environmentId);
      if (next === null) break;
      const result = await requestResult(
        link,
        "thread.search",
        { query: { kind: "threads", text: wanted }, continuation: next.continuation },
        "threadSearch",
      );
      try {
        progress.page(environmentId, result.page);
      } catch {
        throw refusal("err.generic.retryable");
      }
    }
    const ids = [...new Set(progress.hits().map(hitThread))];
    const missing = () => ids.filter((id) => known(id) === undefined);
    const extra: ListThread[] = [];
    for (const projectId of scopeIds()) {
      if (missing().every((id) => extra.some((thread) => thread.threadId === id))) break;
      extra.push(
        ...(await pages({ kind: "settled", projectId }, settledPages, (rows) =>
          missing().every((id) => [...extra, ...rows].some((thread) => thread.threadId === id)),
        )),
      );
    }
    const threads = ids
      .flatMap((id) => {
        const thread = known(id) ?? extra.find((held) => held.threadId === id);
        return thread === undefined || thread.lifecycle.archivedAt !== null ? [] : [thread];
      })
      .sort((a, b) => b.lastActivityAt - a.lastActivityAt);
    return { threads, complete: progress.coverage === "complete" };
  };

  return {
    state: list,
    change: async (thread, change) => {
      const baseVersion = baseOf(thread);
      const result = await requestResult(
        link,
        "thread.changeLifecycle",
        {
          threadId: parsed(ThreadIdSchema, thread.threadId, "threadId"),
          baseVersion,
          change: parsed(ThreadChangeSchema, change, "change"),
        },
        "threadChanged",
      );
      overlay(threadOf(result.summary), true);
    },
    rename: async (thread, title) => {
      const next = title.trim();
      if (next === "" || next.length > maxTitle)
        throw refusal("err.proto.invalid_params", { path: "title" });
      const result = await requestResult(
        link,
        "thread.rename",
        { threadId: parsed(ThreadIdSchema, thread.threadId, "threadId"), title: next },
        "threadRenamed",
      );
      const held = known(thread.threadId) ?? thread;
      overlay({ ...held, title: next, threadVersion: result.version }, false);
    },
    remove: async (thread) => {
      const baseVersion = baseOf(thread);
      await requestResult(
        link,
        "thread.delete",
        { threadId: parsed(ThreadIdSchema, thread.threadId, "threadId"), baseVersion },
        "threadDeleted",
      );
      removed.add(thread.threadId);
      archived = archived.filter((held) => held.threadId !== thread.threadId);
      publish();
    },
    readEarlier: async () => {
      const ready = opened().filter((held) => held.feed.reading.get() !== null);
      if (sendableOf(link) === null || ready.length === 0) throw refusal("local.client.offline");
      try {
        for (const held of ready)
          if (held.more && list.get().moreEarlier) held.more = await held.feed.readEarlier();
      } catch (error) {
        throw error instanceof Refusal ? error : refusal("err.generic.retryable");
      }
      publish();
    },
    readArchived,
    search,
  };
}

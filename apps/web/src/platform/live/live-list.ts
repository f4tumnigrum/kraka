import { SearchProgress } from "@kraka/client-runtime";
import { type ListThread, Refusal, maxTitle } from "@kraka/interface-core";
import {
  ObjectVersionSchema,
  type SearchHit,
  ThreadChangeSchema,
  ThreadIdSchema,
  type ThreadPageQuery,
} from "@kraka/protocol";
import { Store } from "../../lib/store";
import type { ThreadList, ThreadListClient, ThreadSearch } from "../contract";
import type { EnvironmentLink } from "./link";
import { type Overlay, liveOverlays, projectList, threadOf, versionsOf } from "./list-projection";
import { type ResultOf, parsed, refusal, requestResult, sendableOf } from "./work-request";

const searchPages = 4;
const archivePages = 20;
const settledPages = 8;
const searchLength = 512;

function hitThread(hit: SearchHit): string {
  return hit.kind === "timeline" ? hit.locator.viewingThreadId : hit.threadId;
}

export function threadList(link: EnvironmentLink): ThreadListClient {
  let project = link.state.get().project;
  let feed = link.openList(project);
  let overlays = new Map<string, Overlay>();
  const removed = new Set<string>();
  let archived: readonly ListThread[] = [];
  let reading = feed.reading.get();

  const linkOf = (): ThreadList["link"] => {
    const scope = feed.scope.get();
    if (feed.reading.get() !== null && scope.phase === "current") return "current";
    const phase = link.state.get().session.phase;
    if (phase === "closed" || phase === "failed" || phase === "unpaired") return "offline";
    return scope.phase === "refused" ? "offline" : "connecting";
  };

  const build = (): ThreadList => {
    const next = feed.reading.get();
    if (next !== reading) {
      reading = next;
      overlays = liveOverlays(overlays, next);
      const present = versionsOf(next);
      for (const id of [...removed]) if (!present.has(id)) removed.delete(id);
    }
    return projectList({
      link: linkOf(),
      reading: next,
      pages: feed.earlier.get(),
      overlays,
      removed,
    });
  };

  const state = new Store<ThreadList>(build());
  const publish = (): void => {
    state.set(build());
  };
  const follow = (): (() => void) => {
    const stops = [
      feed.reading.subscribe(publish),
      feed.scope.subscribe(publish),
      feed.earlier.subscribe(publish),
    ];
    return () => {
      for (const stop of stops) stop();
    };
  };
  let unfollow = follow();
  link.state.subscribe(() => {
    const next = link.state.get().project;
    if (next !== project) {
      unfollow();
      feed.close();
      project = next;
      feed = link.openList(project);
      overlays = new Map();
      removed.clear();
      archived = [];
      unfollow = follow();
    }
    publish();
  });

  const known = (threadId: string): ListThread | undefined => {
    const list = state.get();
    return (
      list.rows.find((row) => row.summary.threadId === threadId)?.summary ??
      list.earlier.find((thread) => thread.threadId === threadId) ??
      archived.find((thread) => thread.threadId === threadId)
    );
  };

  const overlay = (summary: ListThread, fresh: boolean): void => {
    const seen = versionsOf(feed.reading.get()).get(summary.threadId) ?? null;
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
    const rows = await pages({ kind: "archived", projectId: project }, archivePages, () => false);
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
    const extra =
      missing().length === 0
        ? []
        : await pages({ kind: "settled", projectId: project }, settledPages, (rows) =>
            missing().every((id) => rows.some((thread) => thread.threadId === id)),
          );
    const threads = ids
      .flatMap((id) => {
        const thread = known(id) ?? extra.find((held) => held.threadId === id);
        return thread === undefined || thread.lifecycle.archivedAt !== null ? [] : [thread];
      })
      .sort((a, b) => b.lastActivityAt - a.lastActivityAt);
    return { threads, complete: progress.coverage === "complete" };
  };

  return {
    state,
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
      if (sendableOf(link) === null || feed.reading.get() === null)
        throw refusal("local.client.offline");
      try {
        await feed.readEarlier();
      } catch (error) {
        throw error instanceof Refusal ? error : refusal("err.generic.retryable");
      }
      publish();
    },
    readArchived,
    search,
  };
}

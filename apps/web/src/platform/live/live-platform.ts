import type { Platform } from "../contract";
import { Store } from "../../lib/store";
import { accessScope } from "./access-scope";
import { fileReads } from "./file-reads";
import type { EnvironmentLink } from "./link";
import { threadList } from "./live-list";
import { openThread } from "./live-thread";
import { workClient } from "./live-work";
import { pairingClient } from "./pairing-client";
import { repoSession } from "./repo-feed";

export function liveWork(link: EnvironmentLink): Pick<Platform, "work" | "threads"> {
  const projects = new Store<readonly string[]>([]);
  const work = workClient(link);
  const threads = threadList(link, projects, accessScope(work.projects.access));
  work.catalog.subscribe(() => {
    projects.set(work.catalog.get().projects.map((project) => project.id));
  });
  return {
    work: {
      ...work,
      ...fileReads(link),
      pairing: pairingClient(link),
      openThread: (threadId) => {
        const thread = openThread(link, threadId, work.catalog);
        const repo = repoSession(link, threadId, {
          get: () => thread.state.get().facts,
          subscribe: thread.state.subscribe,
        });
        return {
          ...thread,
          ...repo,
          close: () => {
            repo.close();
            thread.close();
          },
        };
      },
    },
    threads,
  };
}

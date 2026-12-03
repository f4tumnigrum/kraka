import type { Platform } from "../contract";
import { fileReads } from "./file-reads";
import type { EnvironmentLink } from "./link";
import { threadList } from "./live-list";
import { openThread } from "./live-thread";
import { workClient } from "./live-work";
import { pairingClient } from "./pairing-client";
import { repoSession } from "./repo-feed";

export function liveWork(link: EnvironmentLink): Pick<Platform, "work" | "threads"> {
  return {
    work: {
      ...workClient(link),
      ...fileReads(link),
      pairing: pairingClient(link),
      openThread: (threadId) => {
        const thread = openThread(link, threadId);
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
    threads: threadList(link),
  };
}

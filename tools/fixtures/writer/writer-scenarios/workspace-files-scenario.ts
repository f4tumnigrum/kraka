import type { Scenario } from "./writer-scenario";
import { readRound, type EnvironmentStore } from "@kraka/environment";
import { join } from "node:path";
/** Report each write boundary and editor spawn to the test, in the order the environment reached them. */
export const workspaceFiles: Scenario = ({ state }) => {
  let openedStore: EnvironmentStore | undefined;
  return {
    setup: {
      probe: {
        opened(store) {
          openedStore = store;
          store.services.workspaceFiles.observe = (event) =>
            process.send?.({ event: "workspaceFile", record: event });
        },
        update(event) {
          if (event.kind === "round.ended")
            process.send?.({
              event: "completed",
              roundId: event.roundId,
              threadId: openedStore && readRound(openedStore.db, event.roundId)?.threadId,
            });
        },
        browserFixture(path: string) {
          if (path === "/s58")
            return new Response('<!doctype html><script src="/s58-client.js"></script>', {
              headers: { "Content-Type": "text/html" },
            });
          if (path === "/s58-client.js")
            return new Response(Bun.file(join(state, "s58-client.js")), {
              headers: { "Content-Type": "application/javascript" },
            });
          return null;
        },
      },
    },
  };
};

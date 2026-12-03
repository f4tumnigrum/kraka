import { Store } from "../../lib/store";
import type { ThreadList, ThreadListClient } from "../contract";
import type { EnvironmentLink } from "./link";
import { notConnected } from "./refusals";

export function threadList(_link: EnvironmentLink): ThreadListClient {
  return {
    state: new Store<ThreadList>({
      link: "offline",
      rows: [],
      counts: { active: 0, pinned: 0, snoozed: 0, settled: 0, archived: 0 },
      earlier: [],
      moreEarlier: false,
    }),
    change: notConnected,
    rename: notConnected,
    remove: notConnected,
    readEarlier: notConnected,
    readArchived: notConnected,
    search: notConnected,
  };
}

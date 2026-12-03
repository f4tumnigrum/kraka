import { useEffect, useLayoutEffect, useState } from "react";
import type { Layout } from "@kraka/interface-core";
import type { Readable, ThreadList } from "../platform/contract";
import { currentRoute, replace, subscribeRoute } from "./route";
import { WindowNavigation } from "./window-state";

export function useWindowNavigation(
  layout: Layout,
  threads: Readable<ThreadList>,
): WindowNavigation {
  const [navigation] = useState(() => new WindowNavigation(layout, currentRoute(), replace));

  useLayoutEffect(() => {
    const sync = (): void => {
      navigation.arrive(currentRoute());
    };
    const unsubscribe = subscribeRoute(sync);
    sync();
    return unsubscribe;
  }, [navigation]);

  useEffect(() => {
    let known: Set<string> | undefined;
    const inspect = (): void => {
      const next = threads.get();
      if (next.link !== "current") return;
      const present = new Set([
        ...next.rows.map((row) => row.summary.threadId),
        ...next.earlier.map((thread) => thread.threadId),
      ]);
      const gone = known && new Set([...known].filter((id) => !present.has(id)));
      known = known === undefined ? present : new Set([...known, ...present]);
      if (gone !== undefined && gone.size > 0 && !next.moreEarlier) {
        navigation.removeConversations(gone);
        for (const id of gone) known.delete(id);
      }
    };
    inspect();
    return threads.subscribe(inspect);
  }, [threads, navigation]);

  return navigation;
}

import { useEffect, useLayoutEffect, useState } from "react";
import type { Environment, Layout } from "@kraka/interface-core";
import type { Readable } from "../platform/contract";
import { currentRoute, replace, subscribeRoute } from "./route";
import { WindowNavigation } from "./window-state";

export function useWindowNavigation(
  layout: Layout,
  environment: Readable<Environment>,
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
      const next = environment.get();
      if (next.link !== "connected") return;
      const present = new Set(next.conversations.map((conversation) => conversation.conv_id));
      const gone = known && new Set([...known].filter((id) => !present.has(id)));
      known = present;
      if (gone !== undefined && gone.size > 0) navigation.removeConversations(gone);
    };
    inspect();
    return environment.subscribe(inspect);
  }, [environment, navigation]);

  return navigation;
}

import { useEffect, useLayoutEffect, useState } from "react";
import { type Layout, machineKey } from "@kraka/interface-core";
import type { MachineWorld } from "../features/machines/machine-world";
import { joined } from "../lib/joined";
import { currentRoute, replace, subscribeRoute } from "./route";
import { WindowNavigation } from "./window-state";

export function useWindowNavigation(layout: Layout, world: MachineWorld): WindowNavigation {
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
    const lists = joined(
      world.list,
      (machine) => machine.threads.state,
      (entries) => entries.map(([machine, list]) => [machine.id, list] as const),
    );
    const known = new Map<string, Set<string>>();
    const inspect = (): void => {
      const gone = new Set<string>();
      for (const [machine, next] of lists.get()) {
        if (next.link !== "current") continue;
        const present = new Set([
          ...next.rows.map((row) => machineKey(machine, row.summary.threadId)),
          ...next.earlier.map((thread) => machineKey(machine, thread.threadId)),
        ]);
        const held = known.get(machine);
        const missing = held === undefined ? [] : [...held].filter((key) => !present.has(key));
        const kept = new Set([...(held ?? []), ...present]);
        if (missing.length > 0 && !next.moreEarlier) {
          for (const key of missing) {
            gone.add(key);
            kept.delete(key);
          }
        }
        known.set(machine, kept);
      }
      if (gone.size > 0) navigation.removeConversations(gone);
    };
    inspect();
    return lists.subscribe(inspect);
  }, [world, navigation]);

  return navigation;
}

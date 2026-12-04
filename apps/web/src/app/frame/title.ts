import { pageKey } from "@kraka/interface-core";
import type { Route } from "../../navigation/route";
import { useReadable } from "../../hooks/use-readable";
import type { MachineWorld } from "../../features/machines/machine-world";
import { useText } from "../../shared/i18n/text";
import { titleOf } from "../../shared/i18n/conversations";

export function useRouteTitle(route: Route, world: Pick<MachineWorld, "threads">): string | null {
  const text = useText();
  const threads = useReadable(world.threads.state);
  switch (route.kind) {
    case "home":
    case "draft":
      return null;
    case "settings":
      return text.settings[route.page];
    case "conversation": {
      const key = pageKey(route);
      const found =
        threads.rows.find((row) => row.summary.threadId === key)?.summary ??
        threads.earlier.find((thread) => thread.threadId === key);
      return found === undefined ? null : titleOf(text, found);
    }
  }
}

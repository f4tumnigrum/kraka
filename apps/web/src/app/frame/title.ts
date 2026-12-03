import type { Route } from "../../navigation/route";
import { useReadable } from "../../hooks/use-readable";
import type { Platform } from "../../platform/contract";
import { useText } from "../../shared/i18n/text";
import { titleOf } from "../../shared/i18n/conversations";

export function useRouteTitle(route: Route, platform: Pick<Platform, "threads">): string | null {
  const text = useText();
  const threads = useReadable(platform.threads.state);
  switch (route.kind) {
    case "home":
    case "draft":
      return null;
    case "settings":
      return text.settings.title;
    case "conversation": {
      const found =
        threads.rows.find((row) => row.summary.threadId === route.id)?.summary ??
        threads.earlier.find((thread) => thread.threadId === route.id);
      return found === undefined ? null : titleOf(text, found);
    }
  }
}

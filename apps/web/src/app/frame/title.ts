import type { Route } from "../../navigation/route";
import { useReadable } from "../../hooks/use-readable";
import type { EnvironmentAccess } from "../../platform/contract";
import { useText } from "../../shared/i18n/text";
import { titleOf } from "../../shared/i18n/conversations";

export function useRouteTitle(route: Route, platform: EnvironmentAccess<"state">): string | null {
  const text = useText();
  const environment = useReadable(platform.environment.state);
  switch (route.kind) {
    case "home":
    case "draft":
      return null;
    case "settings":
      return text.settings.title;
    case "conversation": {
      const found = environment.conversations.find((row) => row.conv_id === route.id);
      return found === undefined ? null : titleOf(text, found);
    }
  }
}

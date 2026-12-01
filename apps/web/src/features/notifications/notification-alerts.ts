import { useEffect, useRef } from "react";
import { useReadable } from "../../hooks/use-readable";
import type { EnvironmentAccess, Platform } from "../../platform/contract";
import { alertsBetween, shows, sounds, working } from "@kraka/interface-core";
import { useText } from "../../shared/i18n/text";
import { chime } from "../../platform/chime";
import { phrases, tellState, titleOf } from "../../shared/i18n/conversations";

type AlertHost = Pick<Platform, "behavior" | "language" | "notify" | "setWorking"> &
  EnvironmentAccess<"state">;
const maxBanners = 3;

export function useAlerts(
  platform: AlertHost,
  open: string | null,
  show: (id: string) => void,
): void {
  const text = useText();
  const environment = useReadable(platform.environment.state);
  const behavior = useReadable(platform.behavior);
  const { language } = useReadable(platform.language);
  const before = useRef(environment);
  const latest = useRef({ text, behavior, language, open, show });
  useEffect(() => {
    latest.current = { text, behavior, language, open, show };
  });

  useEffect(() => {
    const previous = before.current;
    before.current = environment;
    const now = latest.current;
    if (previous === environment || now.behavior.notify === "off") {
      return;
    }
    const looking = document.hasFocus() && document.visibilityState === "visible";
    const due = alertsBetween(previous, environment).filter(
      (alert) => !(looking && alert.conversation.conv_id === now.open),
    );
    if (due.length === 0) {
      return;
    }
    if (sounds(now.behavior.notify)) {
      chime();
    }
    if (shows(now.behavior.notify)) {
      for (const alert of due.slice(0, maxBanners)) {
        const id = alert.conversation.conv_id;
        platform.notify(
          {
            title: titleOf(now.text, alert.conversation),
            body: phrases(now.language, tellState(now.text, alert.conversation, alert.state)),
          },
          () => {
            latest.current.show(id);
          },
        );
      }
    }
  }, [environment, platform]);

  const busy = working(environment);
  useEffect(() => {
    platform.setWorking(busy);
  }, [platform, busy]);
  useEffect(
    () => () => {
      platform.setWorking(false);
    },
    [platform],
  );
}

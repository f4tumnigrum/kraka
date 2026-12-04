import { useEffect, useRef } from "react";
import { alertsBetween, shows, sounds, working } from "@kraka/interface-core";
import { useReadable } from "../../hooks/use-readable";
import { chime } from "../../platform/chime";
import type { Platform, ThreadListClient } from "../../platform/contract";
import { titleOf } from "../../shared/i18n/conversations";
import { useText } from "../../shared/i18n/text";

type AlertHost = Pick<Platform, "behavior" | "notify" | "setWorking"> & {
  readonly threads: Pick<ThreadListClient, "state">;
};
const maxBanners = 3;

export function useAlerts(
  platform: AlertHost,
  open: string | null,
  show: (id: string) => void,
): void {
  const text = useText();
  const { rows } = useReadable(platform.threads.state);
  const behavior = useReadable(platform.behavior);
  const before = useRef(rows);
  const latest = useRef({ text, behavior, open, show });
  useEffect(() => {
    latest.current = { text, behavior, open, show };
  });

  useEffect(() => {
    const previous = before.current;
    before.current = rows;
    const now = latest.current;
    if (previous === rows || now.behavior.notify === "off") {
      return;
    }
    const looking = document.hasFocus() && document.visibilityState === "visible";
    const due = alertsBetween(previous, rows).filter(
      (row) => !(looking && row.summary.threadId === now.open),
    );
    if (due.length === 0) {
      return;
    }
    if (sounds(now.behavior.notify)) {
      chime();
    }
    if (shows(now.behavior.notify)) {
      for (const row of due.slice(0, maxBanners)) {
        const id = row.summary.threadId;
        platform.notify(
          {
            title: titleOf(now.text, row.summary),
            body: now.text.threads.states[row.state],
          },
          () => {
            latest.current.show(id);
          },
        );
      }
    }
  }, [rows, platform]);

  const busy = working(rows);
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

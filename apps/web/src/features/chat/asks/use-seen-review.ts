import { useEffect, useRef } from "react";
import type { Ask } from "@kraka/interface-core";
import type { ThreadSession } from "../../../platform/contract";

export function useSeenReview(asks: readonly Ask[], session: ThreadSession): void {
  const key = asks.find((ask) => ask.kind === "review")?.key ?? null;
  const marked = useRef<string | null>(null);
  useEffect(() => {
    if (key === null) {
      return;
    }
    const mark = (): void => {
      if (
        marked.current === key ||
        document.visibilityState !== "visible" ||
        !document.hasFocus()
      ) {
        return;
      }
      marked.current = key;
      session.markReviewed().catch(() => {
        if (marked.current === key) {
          marked.current = null;
        }
      });
    };
    mark();
    window.addEventListener("focus", mark);
    document.addEventListener("visibilitychange", mark);
    return () => {
      window.removeEventListener("focus", mark);
      document.removeEventListener("visibilitychange", mark);
    };
  }, [key, session]);
}

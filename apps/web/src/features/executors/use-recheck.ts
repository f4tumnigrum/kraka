import { recheckDue, recheckSettleMs, waitingIds } from "@kraka/interface-core";
import { useEffect } from "react";
import type { WorkClient } from "../../platform/contract";

export function useRecheck(work: Pick<WorkClient, "catalog" | "executors">): void {
  useEffect(() => {
    let lastAt: number | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const ask = (): void => {
      if (document.visibilityState !== "visible") return;
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        const ids = waitingIds(work.catalog.get().executors);
        const now = Date.now();
        if (!recheckDue({ lastAt }, now, ids.length)) return;
        lastAt = now;
        work.executors.recheck(ids).catch(() => undefined);
      }, recheckSettleMs);
    };
    window.addEventListener("focus", ask);
    document.addEventListener("visibilitychange", ask);
    return () => {
      if (timer !== null) clearTimeout(timer);
      window.removeEventListener("focus", ask);
      document.removeEventListener("visibilitychange", ask);
    };
  }, [work]);
}

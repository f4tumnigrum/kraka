import { type UsageHistory, type UsagePeriod, emptyHistory } from "@kraka/interface-core";
import { useEffect, useState } from "react";

export interface UsageLoad {
  readonly history: UsageHistory;
  readonly period: UsagePeriod | null;
  readonly loading: boolean;
  readonly failed: boolean;
}

export function useUsageHistory(
  read: (period: UsagePeriod) => Promise<UsageHistory>,
  request: { readonly period: UsagePeriod },
  active: boolean,
): UsageLoad {
  const [load, setLoad] = useState<UsageLoad>({
    history: emptyHistory,
    period: null,
    loading: true,
    failed: false,
  });
  useEffect(() => {
    if (!active) {
      return;
    }
    let current = true;
    setLoad((held) => ({ ...held, loading: true, failed: false }));
    const { period } = request;
    read(period).then(
      (history) => {
        if (current) {
          setLoad({ history, period, loading: false, failed: false });
        }
      },
      () => {
        if (current) {
          setLoad((held) => ({ ...held, loading: false, failed: true }));
        }
      },
    );
    return () => {
      current = false;
    };
  }, [read, request, active]);
  return load;
}

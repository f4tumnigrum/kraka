import {
  type UsageMetric,
  type UsagePeriod,
  quotaAccounts,
  usagePeriods,
  usageReport,
} from "@kraka/interface-core";
import { RefreshCw } from "lucide-react";
import { useState } from "react";
import { Button } from "../../components/ui/button";
import { Segmented } from "../../design-system/controls";
import { useReadable } from "../../hooks/use-readable";
import { wallClock } from "../../lib/clock";
import { cn } from "../../lib/utils";
import type { Platform, WorkAccess } from "../../platform/contract";
import { useText } from "../../shared/i18n/text";
import { SettingsHeader } from "../settings/SettingsHeader";
import { UsageLimits } from "./UsageLimits";
import { UsageOverview } from "./UsageOverview";
import { useUsageHistory } from "./use-usage-history";

export type UsageHost = Pick<Platform, "language"> &
  WorkAccess<"catalog" | "quotas" | "refreshQuota" | "usageHistory">;

const views = ["cost", "tokens", "limits"] as const;

export function UsagePage({ platform }: { readonly platform: UsageHost }) {
  const text = useText();
  const catalog = useReadable(platform.work.catalog);
  const quotas = useReadable(platform.work.quotas);
  const { language } = useReadable(platform.language);
  const now = useReadable(wallClock);
  const [view, setView] = useState<UsageMetric | "limits">("cost");
  const [request, setRequest] = useState<{ readonly period: UsagePeriod }>({ period: "month" });
  const [refreshing, setRefreshing] = useState(false);
  const load = useUsageHistory(platform.work.usageHistory, request, view !== "limits");
  const accounts = quotaAccounts(catalog, quotas, now);
  const refresh = (): void => {
    if (view !== "limits") {
      setRequest({ period: request.period });
      return;
    }
    setRefreshing(true);
    void Promise.allSettled(
      accounts
        .filter((account) => account.standing !== "unsupported")
        .map((account) => platform.work.refreshQuota(account.instanceId)),
    ).then(() => {
      setRefreshing(false);
    });
  };
  const busy = view === "limits" ? refreshing : load.loading;
  return (
    <div data-slot="usage-page" className="@container/usage flex min-w-0 flex-col gap-4">
      <SettingsHeader
        title={text.settings.usage}
        action={
          <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5">
            {view === "limits" ? null : (
              <Segmented
                label={text.usage.period}
                value={request.period}
                options={usagePeriods.map((value) => ({ value, label: text.usage.periods[value] }))}
                onValueChange={(period) => {
                  setRequest({ period });
                }}
              />
            )}
            <Segmented
              label={text.usage.metric}
              value={view}
              options={views.map((value) => ({ value, label: text.usage.metrics[value] }))}
              onValueChange={setView}
            />
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={text.quota.refresh}
              disabled={busy}
              onClick={refresh}
            >
              <RefreshCw />
            </Button>
          </div>
        }
      />
      {view === "limits" ? (
        <UsageLimits accounts={accounts} language={language} now={now} />
      ) : load.period === null ? (
        <p className="px-1 py-10 text-ui-body text-muted-foreground">
          {load.failed ? text.usage.failed : null}
        </p>
      ) : (
        <div
          className={cn(
            "flex min-w-0 flex-col gap-3 transition-opacity duration-300",
            load.loading && "opacity-45",
          )}
        >
          {load.failed ? (
            <p role="status" className="px-1 text-ui-caption text-destructive">
              {text.usage.failed}
            </p>
          ) : null}
          <UsageOverview
            report={usageReport(load.history, catalog, view)}
            metric={view}
            language={language}
          />
        </div>
      )}
    </div>
  );
}

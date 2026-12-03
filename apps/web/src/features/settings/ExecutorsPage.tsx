import { executorGroups, groupOf, quotaAccounts, usableExecutor } from "@kraka/interface-core";
import { RefreshCw } from "lucide-react";
import { useState } from "react";
import { Button } from "../../components/ui/button";
import { useReadable } from "../../hooks/use-readable";
import type { Platform, WorkAccess } from "../../platform/contract";
import { useText } from "../../shared/i18n/text";
import { ExecutorCard } from "../executors/ExecutorCard";
import { ExecutorGrid } from "../executors/ExecutorGrid";
import { type HelpHost, useExecutorHelp } from "../executors/use-executor-help";
import { SettingsHeader } from "./SettingsHeader";

export type ExecutorsHost = HelpHost &
  Pick<Platform, "language"> &
  WorkAccess<"catalog" | "quotas">;

export function ExecutorsPage({ platform }: { readonly platform: ExecutorsHost }) {
  const text = useText();
  const words = text.executors;
  const catalog = useReadable(platform.work.catalog);
  const quotas = useReadable(platform.work.quotas);
  const { language } = useReadable(platform.language);
  const help = useExecutorHelp(platform);
  const [now] = useState(Date.now);
  const accounts = quotaAccounts(catalog, quotas, now);
  const all = catalog.executors;
  const groups = executorGroups
    .map((group) => ({ group, listed: all.filter((instance) => groupOf(instance) === group) }))
    .filter(({ listed }) => listed.length > 0);
  const checking = all.some((instance) => instance.readiness.checking);
  return (
    <div data-slot="executors-page" className="@container/roster flex min-w-0 flex-col gap-4">
      <SettingsHeader
        title={text.settings.executors}
        note={
          all.length === 0
            ? undefined
            : `${String(all.filter(usableExecutor).length)}/${String(all.length)} ${words.usable}`
        }
        action={
          all.length === 0 ? undefined : (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={words.checkAgain}
              title={words.checkAgain}
              disabled={checking}
              onClick={() => {
                help.client.recheck(all.map((instance) => instance.id)).catch(() => undefined);
              }}
            >
              <RefreshCw />
            </Button>
          )
        }
      />
      {groups.length === 0 ? (
        <p className="px-1 py-16 text-ui-body text-muted-foreground">{words.none}</p>
      ) : (
        <div className="flex min-w-0 flex-col gap-8 pt-2">
          {groups.map(({ group, listed }) => (
            <ExecutorGrid
              key={group}
              group={group}
              title={words.groups[group]}
              count={listed.length}
            >
              {listed.map((instance) => (
                <ExecutorCard
                  key={instance.id}
                  instance={instance}
                  group={group}
                  quota={accounts.find((account) => account.instanceId === instance.id) ?? null}
                  help={help}
                  language={language}
                  now={now}
                />
              ))}
            </ExecutorGrid>
          ))}
        </div>
      )}
    </div>
  );
}

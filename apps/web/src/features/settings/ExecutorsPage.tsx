import { executorGroups, groupOf, quotaAccounts } from "@kraka/interface-core";
import { RefreshCw } from "lucide-react";
import { useState } from "react";
import { Button } from "../../components/ui/button";
import { useReadable } from "../../hooks/use-readable";
import type { Platform, WorkAccess } from "../../platform/contract";
import { useText } from "../../shared/i18n/text";
import { ExecutorBand } from "../executors/ExecutorBand";
import { ExecutorRow } from "../executors/ExecutorRow";
import { ExecutorsHero } from "../executors/ExecutorsHero";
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
  const groups = executorGroups
    .map((group) => ({
      group,
      listed: catalog.executors.filter((instance) => groupOf(instance) === group),
    }))
    .filter(({ listed }) => listed.length > 0);
  const checking = catalog.executors.some((instance) => instance.readiness.checking);
  const fine = groups
    .filter(({ group }) => group !== "installed")
    .map(({ group, listed }) => `${words.groups[group]} ${String(listed.length)}`)
    .join(" · ");
  return (
    <div data-slot="executors-page" className="@container/roster flex min-w-0 flex-col gap-4">
      <SettingsHeader
        title={text.settings.executors}
        action={
          catalog.executors.length === 0 ? undefined : (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={words.checkAgain}
              title={words.checkAgain}
              disabled={checking}
              onClick={() => {
                help.client
                  .recheck(catalog.executors.map((instance) => instance.id))
                  .catch(() => undefined);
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
        <div className="flex min-w-0 flex-col gap-10 px-1 pt-3">
          <ExecutorsHero executors={groups.flatMap(({ listed }) => listed)} fine={fine} />
          {groups.map(({ group, listed }) => (
            <ExecutorBand
              key={group}
              group={group}
              title={words.groups[group]}
              roomy={group === "installed"}
            >
              {listed.map((instance) => (
                <ExecutorRow
                  key={instance.id}
                  instance={instance}
                  group={group}
                  quota={accounts.find((account) => account.instanceId === instance.id) ?? null}
                  help={help}
                  language={language}
                  now={now}
                />
              ))}
            </ExecutorBand>
          ))}
        </div>
      )}
    </div>
  );
}

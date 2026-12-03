import { type ExecutorGroup, executorGroups, groupOf, quotaAccounts } from "@kraka/interface-core";
import { Bot, Download, type LucideIcon, Wrench } from "lucide-react";
import { useState } from "react";
import { Section } from "../../design-system/controls";
import { useReadable } from "../../hooks/use-readable";
import type { Platform, WorkAccess } from "../../platform/contract";
import { useText } from "../../shared/i18n/text";
import { ExecutorRow } from "../executors/ExecutorRow";
import { type HelpHost, useExecutorHelp } from "../executors/use-executor-help";
import { SettingsHeader } from "./SettingsHeader";

export type ExecutorsHost = HelpHost &
  Pick<Platform, "language"> &
  WorkAccess<"catalog" | "quotas">;

const icons: Readonly<Record<ExecutorGroup, LucideIcon>> = {
  attention: Wrench,
  installed: Bot,
  absent: Download,
};

export function ExecutorsPage({ platform }: { readonly platform: ExecutorsHost }) {
  const text = useText();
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
  return (
    <>
      <SettingsHeader title={text.settings.executors} description={text.executors.description} />
      {groups.length === 0 ? (
        <Section icon={Bot} title={text.executors.groups.installed}>
          <p className="px-2.5 py-3 text-ui-body text-muted-foreground">{text.executors.none}</p>
        </Section>
      ) : (
        groups.map(({ group, listed }) => (
          <Section
            key={group}
            data-group={group}
            icon={icons[group]}
            title={text.executors.groups[group]}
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
          </Section>
        ))
      )}
    </>
  );
}

import { usableExecutor } from "@kraka/interface-core";
import { Bot } from "lucide-react";
import { useState } from "react";
import { Section } from "../../design-system/controls";
import { useReadable } from "../../hooks/use-readable";
import { ExecutorSetting } from "../executors/ExecutorSetting";
import { type HelpHost, useExecutorHelp } from "../executors/use-executor-help";
import { useText } from "../../shared/i18n/text";
import type { Platform, WorkAccess } from "../../platform/contract";
import { SettingsHeader } from "./SettingsHeader";

export type ExecutorsHost = HelpHost & Pick<Platform, "language"> & WorkAccess<"catalog">;

export function ExecutorsPage({ platform }: { readonly platform: ExecutorsHost }) {
  const text = useText();
  const catalog = useReadable(platform.work.catalog);
  const { language } = useReadable(platform.language);
  const help = useExecutorHelp(platform);
  const [now] = useState(Date.now);
  const listed = [...catalog.executors].sort(
    (a, b) => Number(usableExecutor(b)) - Number(usableExecutor(a)),
  );
  return (
    <>
      <SettingsHeader title={text.settings.executors} description={text.executors.description} />
      <Section icon={Bot} title={text.settings.executors}>
        {listed.length === 0 ? (
          <p className="px-2.5 py-3 text-ui-body text-muted-foreground">{text.executors.none}</p>
        ) : (
          listed.map((instance) => (
            <ExecutorSetting
              key={instance.id}
              instance={instance}
              help={help}
              language={language}
              now={now}
            />
          ))
        )}
      </Section>
    </>
  );
}

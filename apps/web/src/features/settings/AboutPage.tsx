import { Info } from "lucide-react";
import type { Platform } from "../../platform/contract";
import { useText } from "../../shared/i18n/text";
import { ControlRow, Section } from "../../design-system/controls";
import { SettingsHeader } from "./SettingsHeader";

export type AboutHost = Pick<Platform, "kind" | "version" | "os">;
function Value({ children }: { readonly children: string }) {
  return (
    <span className="text-ui-body text-muted-foreground tabular-nums select-text">{children}</span>
  );
}

export function AboutPage({ platform }: { readonly platform: AboutHost }) {
  const text = useText();
  return (
    <>
      <SettingsHeader title={text.settings.about} />
      <Section icon={Info} title={text.app}>
        <ControlRow
          title={text.app}
          control={
            <Value>{platform.kind === "desktop" ? text.about.desktop : text.about.web}</Value>
          }
        />
        <ControlRow
          title={text.about.version}
          control={<Value>{platform.version === "" ? "—" : platform.version}</Value>}
        />
        <ControlRow
          title={text.about.platform}
          control={<Value>{text.about.os[platform.os]}</Value>}
        />
      </Section>
    </>
  );
}

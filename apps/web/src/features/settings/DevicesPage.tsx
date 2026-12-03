import { MonitorSmartphone } from "lucide-react";
import { ControlRow, Section } from "../../design-system/controls";
import { Switch } from "../../components/ui/switch";
import { useReadable } from "../../hooks/use-readable";
import type { Platform, WorkAccess } from "../../platform/contract";
import { useText } from "../../shared/i18n/text";
import { DevicesPanel } from "../devices/DevicesPanel";
import { SettingsHeader } from "./SettingsHeader";

export type DevicesHost = Pick<Platform, "language" | "copyText" | "openLink"> &
  WorkAccess<"devices" | "projects" | "connection">;

export function DevicesPage({ platform }: { readonly platform: DevicesHost }) {
  const text = useText();
  const { language } = useReadable(platform.language);
  const access = useReadable(platform.work.projects.access);
  const connection = useReadable(platform.work.connection);
  const view = useReadable(platform.work.devices.state);
  const place = [connection.local ? text.conn.local : text.conn.remote, connection.version]
    .filter((part) => part !== null)
    .join(" · ");
  return (
    <>
      <SettingsHeader title={text.settings.devices} description={text.devices.description} />
      <Section icon={MonitorSmartphone} title={text.devices.list}>
        <DevicesPanel
          client={platform.work.devices}
          owner={access.administer}
          language={language}
          place={place}
          copy={platform.copyText}
          open={platform.openLink}
          className="px-1 py-1.5"
        />
      </Section>
      {access.administer && view.fullAccess !== null ? (
        <Section icon={MonitorSmartphone} title={text.devices.fullAccess}>
          <ControlRow
            title={text.devices.fullAccess}
            description={view.fullAccess ? text.devices.fullAccessOn : text.devices.fullAccessOff}
            control={
              <Switch
                aria-label={text.devices.fullAccess}
                checked={view.fullAccess}
                onCheckedChange={(on) => {
                  platform.work.devices.setFullAccess(on).catch(() => undefined);
                }}
              />
            }
          />
        </Section>
      ) : null}
    </>
  );
}

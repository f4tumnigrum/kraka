import { MonitorSmartphone } from "lucide-react";
import { ChoiceSelect, ControlRow, Section } from "../../design-system/controls";
import { Switch } from "../../components/ui/switch";
import { useReadable } from "../../hooks/use-readable";
import type { Platform, WorkAccess } from "../../platform/contract";
import { useText } from "../../shared/i18n/text";
import { DevicesPanel } from "../devices/DevicesPanel";
import { SettingsHeader } from "./SettingsHeader";

export type DevicesHost = Pick<Platform, "language" | "copyText" | "openLink"> &
  WorkAccess<"devices" | "projects" | "connection">;

const idleChoices: readonly (number | null)[] = [5, 15, 30, 60, 240, null];

export function DevicesPage({ platform }: { readonly platform: DevicesHost }) {
  const text = useText();
  const { language } = useReadable(platform.language);
  const access = useReadable(platform.work.projects.access);
  const connection = useReadable(platform.work.connection);
  const view = useReadable(platform.work.devices.state);
  const idle = view.idle;
  const idleValues =
    idle === null || idle.minutes === null || idleChoices.includes(idle.minutes)
      ? idleChoices
      : [
          ...[
            ...idleChoices.flatMap((minutes) => (minutes === null ? [] : [minutes])),
            idle.minutes,
          ].sort((a, b) => a - b),
          null,
        ];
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
      {access.administer && idle !== null ? (
        <Section icon={MonitorSmartphone} title={text.devices.idleExit}>
          <ControlRow
            title={text.devices.idleExit}
            description={text.devices.idleExitBody}
            control={
              <ChoiceSelect
                label={text.devices.idleExit}
                value={idle.minutes === null ? "never" : String(idle.minutes)}
                options={idleValues.map((minutes) => ({
                  value: minutes === null ? "never" : String(minutes),
                  label:
                    minutes === null ? text.devices.idleNever : text.devices.idleAfter(minutes),
                }))}
                onValueChange={(picked) => {
                  platform.work.devices
                    .setIdleExit(picked === "never" ? null : Number(picked))
                    .catch(() => undefined);
                }}
              />
            }
          />
        </Section>
      ) : null}
    </>
  );
}

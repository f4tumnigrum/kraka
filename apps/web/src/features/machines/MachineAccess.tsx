import { MonitorSmartphone, SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import { ChoiceSelect, ControlRow, Section } from "../../design-system/controls";
import { Switch } from "../../components/ui/switch";
import { useReadable } from "../../hooks/use-readable";
import type { Platform, WorkAccess } from "../../platform/contract";
import { useText } from "../../shared/i18n/text";
import { ConnectDeviceDialog } from "../devices/ConnectDeviceDialog";
import { DevicesPanel } from "../devices/DevicesPanel";

export type MachineAccessHost = Pick<Platform, "language" | "copyText" | "openLink"> &
  WorkAccess<"devices" | "projects">;

const idleChoices: readonly (number | null)[] = [5, 15, 30, 60, 240, null];

export function MachineAccess({ platform }: { readonly platform: MachineAccessHost }) {
  const text = useText();
  const { language } = useReadable(platform.language);
  const access = useReadable(platform.work.projects.access);
  const view = useReadable(platform.work.devices.state);
  const idle = view.idle;
  const [connecting, setConnecting] = useState(false);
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
  return (
    <>
      <Section icon={MonitorSmartphone} title={text.devices.connections}>
        <DevicesPanel
          client={platform.work.devices}
          owner={access.administer}
          language={language}
          place={null}
          copy={platform.copyText}
          open={platform.openLink}
          connecting={connecting}
          onConnect={() => {
            setConnecting(true);
          }}
          className="px-1 py-1.5"
        />
      </Section>
      {access.administer ? (
        <ConnectDeviceDialog
          open={connecting}
          client={platform.work.devices}
          language={language}
          copy={platform.copyText}
          onOpenChange={setConnecting}
        />
      ) : null}
      {access.administer && (view.fullAccess !== null || idle !== null) ? (
        <Section icon={SlidersHorizontal} title={text.devices.rules}>
          {view.fullAccess === null ? null : (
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
          )}
          {idle === null ? null : (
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
          )}
        </Section>
      ) : null}
    </>
  );
}

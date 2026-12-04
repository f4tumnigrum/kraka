import { MonitorSmartphone } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { DialogButton, SettingsDialog } from "../../design-system/dialogs";
import { useReadable } from "../../hooks/use-readable";
import type { DeviceInvite, DevicesClient } from "../../platform/contract";
import { explain } from "../../shared/i18n/conversations";
import { useText } from "../../shared/i18n/text";
import type { Language } from "@kraka/interface-core";
import { ApplicantPrompt } from "./ApplicantPrompt";
import { InviteCode } from "./InviteCode";
import { useTickingNow } from "./use-ticking-now";

export function ConnectDeviceDialog({
  open,
  client,
  language,
  copy,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly client: DevicesClient;
  readonly language: Language;
  readonly copy: (text: string) => Promise<void>;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const text = useText();
  const view = useReadable(client.state);
  const now = useTickingNow(1_000, open);
  const [created, setCreated] = useState<DeviceInvite | null>(null);
  const [joined, setJoined] = useState<string | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const asked = useRef(false);
  useEffect(() => (open ? client.watch() : undefined), [client, open]);
  const start = (): void => {
    setFailure(null);
    setCreated(null);
    client.invite().then(setCreated, setFailure);
  };
  useEffect(() => {
    if (!open || asked.current) return;
    asked.current = true;
    const live = client.state
      .get()
      .invites.find((held) => held.link !== null && held.expiresAt > Date.now() + 60_000);
    if (live === undefined) start();
    else setCreated(live);
  });
  const invite =
    created === null ? null : (view.invites.find((held) => held.id === created.id) ?? created);
  const expired = invite !== null && invite.expiresAt <= now;
  const asking = joined === null ? view.applicants : [];
  const close = (): void => {
    if (invite !== null && !expired) client.cancelInvite(invite.id).catch(() => undefined);
    onOpenChange(false);
  };
  const description =
    joined !== null
      ? undefined
      : asking.length > 0
        ? text.devices.checkCode
        : invite?.link === null || expired
          ? undefined
          : text.devices.scan;
  return (
    <SettingsDialog
      open={open}
      icon={MonitorSmartphone}
      title={text.devices.connect}
      description={description}
      onOpenChange={(next) => {
        if (next) onOpenChange(true);
        else close();
      }}
      onClosed={() => {
        asked.current = false;
        setCreated(null);
        setJoined(null);
        setFailure(null);
      }}
      actions={
        joined !== null ? (
          <DialogButton primary onClick={close}>
            {text.devices.done}
          </DialogButton>
        ) : (
          <>
            <DialogButton onClick={close}>{text.devices.cancel}</DialogButton>
            {expired || (invite === null && failure !== null) ? (
              <DialogButton primary onClick={start}>
                {text.devices.newInvite}
              </DialogButton>
            ) : null}
          </>
        )
      }
    >
      <div
        data-slot="connect-device"
        className="flex min-h-[17.5rem] min-w-0 flex-col justify-center gap-2 px-2.5 pt-2 pb-1"
      >
        {joined !== null ? (
          <div
            role="status"
            className="flex min-w-0 flex-col items-center gap-1.5 px-6 text-center"
          >
            <p className="max-w-full truncate text-ui-title text-foreground">
              {text.devices.joined(joined)}
            </p>
            <p className="max-w-72 text-ui-caption text-pretty text-muted-foreground">
              {text.devices.joinedBody}
            </p>
          </div>
        ) : asking.length > 0 ? (
          <fieldset
            aria-label={text.devices.requests}
            className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0"
          >
            {asking.map((applicant) => (
              <ApplicantPrompt
                key={applicant.requestId}
                applicant={applicant}
                client={client}
                onFailure={setFailure}
                onAllowed={setJoined}
              />
            ))}
          </fieldset>
        ) : (
          <InviteCode invite={invite} now={now} copy={copy} />
        )}
        {failure === null ? null : (
          <p role="alert" className="px-2 text-center text-ui-caption text-destructive">
            {explain(text, language, failure)}
          </p>
        )}
      </div>
    </SettingsDialog>
  );
}

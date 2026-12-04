import type { Language } from "@kraka/interface-core";
import { ShieldOff } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "../../components/ui/button";
import { ConfirmDialog } from "../../design-system/dialogs";
import { useReadable } from "../../hooks/use-readable";
import { cn } from "../../lib/utils";
import type { DeviceApplicant, DeviceEntry, DevicesClient } from "../../platform/contract";
import { explain } from "../../shared/i18n/conversations";
import { useText } from "../../shared/i18n/text";
import { askPrimary } from "../chat/asks/AskStrip";
import { ApplicantCard } from "./ApplicantCard";
import { deviceFacts, deviceLabel } from "./device-words";
import { DeviceRow } from "./DeviceRow";
import { OwnState } from "./OwnState";
import { ReachRow } from "./ReachRow";
import { useTickingNow } from "./use-ticking-now";

export function DevicesPanel({
  client,
  owner,
  language,
  place,
  copy,
  open,
  connecting,
  onConnect,
  className,
}: {
  readonly client: DevicesClient;
  readonly owner: boolean;
  readonly language: Language;
  readonly place: string | null;
  readonly copy: (text: string) => Promise<void>;
  readonly open: (url: string) => void;
  readonly connecting: boolean;
  readonly onConnect: () => void;
  readonly className?: string;
}) {
  const text = useText();
  const view = useReadable(client.state);
  const now = useTickingNow(30_000);
  const [failure, setFailure] = useState<unknown>(null);
  const [revoking, setRevoking] = useState<DeviceEntry | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => client.watch(), [client]);
  const fail = (error: unknown): void => {
    setFailure(error);
  };
  const newest = view.applicants.reduce<DeviceApplicant | null>(
    (latest, held) => (latest === null || held.at > latest.at ? held : latest),
    null,
  );
  const arrival =
    newest === null
      ? ""
      : text.devices.wants(
          newest.name ??
            (newest.platform === null ? text.devices.unnamed : deviceLabel(text, newest.platform)),
        );
  return (
    <div data-slot="devices" className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      {place === null ? null : (
        <p className="min-w-0 truncate px-2 pt-1 text-ui-label text-foreground">{place}</p>
      )}
      {owner ? (
        <span className="sr-only" aria-live="polite">
          {arrival}
        </span>
      ) : null}
      {owner ? (
        <>
          {view.applicants.length > 0 && !connecting ? (
            <fieldset
              aria-label={text.devices.requests}
              className="m-0 flex min-w-0 flex-col gap-1 border-0 p-0"
            >
              {view.applicants.map((applicant) => (
                <ApplicantCard
                  key={applicant.requestId}
                  applicant={applicant}
                  client={client}
                  onFailure={fail}
                />
              ))}
            </fieldset>
          ) : (
            <div className="px-2 py-1">
              <Button size="xs" className={askPrimary} onClick={onConnect}>
                {text.devices.connect}
              </Button>
            </div>
          )}
          <section aria-label={text.devices.list} className="flex min-w-0 flex-col">
            <h3 className="px-2 pt-1 pb-0.5 text-ui-micro font-medium text-muted-foreground">
              {text.devices.list}
            </h3>
            <ul className="m-0 flex list-none flex-col p-0">
              {view.devices.map((device) => (
                <DeviceRow
                  key={device.id}
                  device={device}
                  facts={deviceFacts(text, language, now, device)}
                  onRename={(name) => client.rename(device.id, name)}
                  onRevoke={() => {
                    setRevoking(device);
                  }}
                />
              ))}
            </ul>
            {view.devices.some((device) => !device.self) ? null : (
              <p className="px-2 text-ui-caption text-muted-foreground">{text.devices.none}</p>
            )}
          </section>
          {view.reach === null ? null : (
            <ReachRow reach={view.reach} onSet={client.setReach} copy={copy} open={open} />
          )}
        </>
      ) : view.own === null ? null : (
        <OwnState
          own={view.own}
          language={language}
          onForget={() => client.forgetSelf().catch(fail)}
        />
      )}
      {failure === null ? null : (
        <p role="alert" className="px-2 pb-1 text-ui-caption text-destructive">
          {explain(text, language, failure)}
        </p>
      )}
      <ConfirmDialog
        open={revoking !== null}
        icon={ShieldOff}
        title={text.devices.revokeTitle(revoking?.name ?? "")}
        description={text.devices.revokeBody}
        cancel={text.devices.cancel}
        confirm={text.devices.revoke}
        busy={busy}
        onOpenChange={(next) => {
          if (!next) setRevoking(null);
        }}
        onConfirm={() => {
          if (revoking === null) return;
          setBusy(true);
          client
            .revoke(revoking.id)
            .catch(fail)
            .finally(() => {
              setBusy(false);
              setRevoking(null);
            });
        }}
      />
    </div>
  );
}

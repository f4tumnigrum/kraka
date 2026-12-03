import { useState } from "react";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";
import type { DeviceApplicant, DevicesClient } from "../../platform/contract";
import { useText } from "../../shared/i18n/text";
import { askPrimary, askQuiet } from "../chat/asks/AskStrip";
import { PairingCode } from "../pairing/PairingCode";
import { deviceLabel } from "./device-words";

export function ApplicantCard({
  applicant,
  client,
  onFailure,
}: {
  readonly applicant: DeviceApplicant;
  readonly client: Pick<DevicesClient, "allow" | "decline">;
  readonly onFailure: (error: unknown) => void;
}) {
  const text = useText();
  const [busy, setBusy] = useState<"allow" | "decline" | null>(null);
  const label = applicant.name?.trim() ?? "";
  const name =
    label !== ""
      ? label
      : applicant.platform === null
        ? text.devices.unnamed
        : deviceLabel(text, applicant.platform);
  const act = (kind: "allow" | "decline") => () => {
    setBusy(kind);
    client[kind](applicant.requestId)
      .catch(onFailure)
      .finally(() => {
        setBusy(null);
      });
  };
  return (
    <div
      data-slot="applicant"
      data-request={applicant.requestId}
      className="flex min-w-0 flex-col gap-2 px-2 py-1.5"
    >
      <p className="min-w-0 truncate text-ui-label text-foreground">{text.devices.wants(name)}</p>
      <PairingCode code={applicant.code} />
      <p className="text-ui-caption text-muted-foreground">{text.devices.checkCode}</p>
      <div className="-ml-1.5 flex items-center gap-0.5">
        <Button
          size="xs"
          className={cn(askPrimary, "ml-1.5")}
          disabled={busy !== null}
          onClick={act("allow")}
        >
          <span className={busy === "allow" ? "ink-busy" : undefined}>{text.devices.allow}</span>
        </Button>
        <Button
          variant="ghost"
          size="xs"
          className={askQuiet}
          disabled={busy !== null}
          onClick={act("decline")}
        >
          {text.devices.decline}
        </Button>
      </div>
    </div>
  );
}

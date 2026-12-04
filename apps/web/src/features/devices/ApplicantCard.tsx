import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";
import type { DeviceApplicant, DevicesClient } from "../../platform/contract";
import { useText } from "../../shared/i18n/text";
import { askPrimary, askQuiet } from "../chat/asks/AskStrip";
import { PairingCode } from "../pairing/PairingCode";
import { useApplicant } from "./use-applicant";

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
  const { name, busy, allow, decline } = useApplicant(applicant, client, onFailure);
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
          onClick={allow}
        >
          <span className={busy === "allow" ? "ink-busy" : undefined}>{text.devices.allow}</span>
        </Button>
        <Button
          variant="ghost"
          size="xs"
          className={askQuiet}
          disabled={busy !== null}
          onClick={decline}
        >
          {text.devices.decline}
        </Button>
      </div>
    </div>
  );
}

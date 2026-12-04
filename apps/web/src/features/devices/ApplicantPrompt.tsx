import { DialogButton } from "../../design-system/dialogs";
import type { DeviceApplicant, DevicesClient } from "../../platform/contract";
import { useText } from "../../shared/i18n/text";
import { PairingCode } from "../pairing/PairingCode";
import { useApplicant } from "./use-applicant";

export function ApplicantPrompt({
  applicant,
  client,
  onFailure,
  onAllowed,
}: {
  readonly applicant: DeviceApplicant;
  readonly client: Pick<DevicesClient, "allow" | "decline">;
  readonly onFailure: (error: unknown) => void;
  readonly onAllowed: (name: string) => void;
}) {
  const text = useText();
  const { name, busy, allow, decline } = useApplicant(applicant, client, onFailure, onAllowed);
  return (
    <div
      data-slot="applicant"
      data-request={applicant.requestId}
      className="flex min-w-0 flex-col items-center gap-4 rounded-lg bg-foreground/[0.035] px-4 pt-5 pb-4 text-center"
    >
      <p className="max-w-full min-w-0 truncate text-ui-label text-foreground">
        {text.devices.wants(name)}
      </p>
      <PairingCode code={applicant.code} />
      <div className="flex items-center gap-1.5">
        <DialogButton disabled={busy !== null} onClick={decline}>
          {text.devices.decline}
        </DialogButton>
        <DialogButton primary disabled={busy !== null} onClick={allow}>
          <span className={busy === "allow" ? "ink-busy" : undefined}>{text.devices.allow}</span>
        </DialogButton>
      </div>
    </div>
  );
}

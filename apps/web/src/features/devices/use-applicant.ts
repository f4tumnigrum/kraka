import { useState } from "react";
import type { DeviceApplicant, DevicesClient } from "../../platform/contract";
import { useText } from "../../shared/i18n/text";
import { deviceLabel } from "./device-words";

export function useApplicant(
  applicant: DeviceApplicant,
  client: Pick<DevicesClient, "allow" | "decline">,
  onFailure: (error: unknown) => void,
  onAllowed?: (name: string) => void,
) {
  const text = useText();
  const [busy, setBusy] = useState<"allow" | "decline" | null>(null);
  const label = applicant.name?.trim() ?? "";
  const name =
    label !== ""
      ? label
      : applicant.platform === null
        ? text.devices.unnamed
        : deviceLabel(text, applicant.platform);
  const act = (kind: "allow" | "decline") => (): void => {
    setBusy(kind);
    client[kind](applicant.requestId)
      .then(() => {
        if (kind === "allow") onAllowed?.(name);
      }, onFailure)
      .finally(() => {
        setBusy(null);
      });
  };
  return { name, busy, allow: act("allow"), decline: act("decline") };
}

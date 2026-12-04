import type { Platform, WorkAccess } from "../../platform/contract";
import { PairingPanel } from "./PairingPanel";

export function ConnectionNotice({
  platform,
}: {
  readonly platform: Pick<Platform, "language" | "copyText"> & WorkAccess<"pairing">;
}) {
  const pairing = platform.work.pairing;
  return pairing === undefined ? null : (
    <PairingPanel
      pairing={pairing}
      language={platform.language}
      onCopy={(text) => {
        platform.copyText(text).catch(() => undefined);
      }}
    />
  );
}

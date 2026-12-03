import type { Platform } from "../../platform/contract";
import { PairingPanel } from "./PairingPanel";

export function ConnectionNotice({
  platform,
}: {
  readonly platform: Pick<Platform, "work" | "language">;
}) {
  const pairing = platform.work.pairing;
  return pairing === undefined ? null : (
    <PairingPanel pairing={pairing} language={platform.language} />
  );
}

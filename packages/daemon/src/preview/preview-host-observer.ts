import type { PreviewHostEvent } from "@kraka/environment";

/**
 * A fixture that runs the daemon in its own process sets these to watch and steer the loading host.
 * Nothing sets them in a release, and no product decision reads what they report.
 */
export const previewHostObserver: {
  /** Awaited after a write's lookup and before its last ownership check. */
  beforeDispatch?: (commandId: string) => Promise<void> | void;
  report?: (event: PreviewHostEvent) => void;
  launched?: (browser: { hostGeneration: string; product: string; kill(): void }) => void;
} = {};

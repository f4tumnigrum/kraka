import type { PreviewHostEvent } from "@kraka/environment";

export const previewHostObserver: {
  beforeDispatch?: (commandId: string) => Promise<void> | void;
  report?: (event: PreviewHostEvent) => void;
  launched?: (browser: { hostGeneration: string; product: string; kill(): void }) => void;
} = {};

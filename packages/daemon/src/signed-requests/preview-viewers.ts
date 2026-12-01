import {
  matchesPreviewAddress,
  type FlowPeer,
  type PreviewAddress,
  type SubscriptionId,
} from "@kraka/protocol";
import type { PreviewViewer } from "../preview/preview-viewer";

// The preview subscriptions each connection holds. preview.ts opens and ends them;
// preview-actions.ts sends a screenshot down the one that watches the tab it acted on.

export type ViewerEntry = { viewer: PreviewViewer; detach(): void; commandId: string };
export const viewers = new WeakMap<FlowPeer, Map<SubscriptionId, ViewerEntry>>();

/** The subscription this connection holds on a tab, whose stream can carry a picture to it. */
export function previewViewerFor(peer: FlowPeer, address: PreviewAddress) {
  for (const entry of viewers.get(peer)?.values() ?? [])
    if (matchesPreviewAddress(entry.viewer.open.address, address)) return entry.viewer;
  return null;
}

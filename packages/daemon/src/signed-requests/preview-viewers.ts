import {
  matchesPreviewAddress,
  type FlowPeer,
  type PreviewAddress,
  type SubscriptionId,
} from "@kraka/protocol";
import type { PreviewViewer } from "../preview/preview-viewer";

export type ViewerEntry = { viewer: PreviewViewer; detach(): void; commandId: string };
export const viewers = new WeakMap<FlowPeer, Map<SubscriptionId, ViewerEntry>>();

export function previewViewerFor(peer: FlowPeer, address: PreviewAddress) {
  for (const entry of viewers.get(peer)?.values() ?? [])
    if (matchesPreviewAddress(entry.viewer.open.address, address)) return entry.viewer;
  return null;
}

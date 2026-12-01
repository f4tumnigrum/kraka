import { hasTerminal } from "./terminal";
import { TOOL_ACTIVITY_DETAIL_MINOR } from "@kraka/protocol";
import {
  plain,
  whileVisibilityHolds,
  type FeatureOffer,
  type Handler,
  type Offer,
  type RouteTraits,
} from "./context";

export const timelineOffer = { feature: "timelineItems", minor: 0 } as const satisfies FeatureOffer;
export const toolActivityOffer = { minor: TOOL_ACTIVITY_DETAIL_MINOR } as const satisfies Offer;
/** A page of threads is only as good as the visibility it was read under. */
export const pageTraits = { ...plain, returned: whileVisibilityHolds } as const;
/** A status snapshot goes out only while its workspace can still be viewed. */
export const statusTraits = {
  ...plain,
  returned: (m, scope) => () => scope.allowsWorkspace(m.payload.target),
} as const satisfies RouteTraits<"git.readStatus">;
export const git: Handler<"git.readStatus" | "git.subscribeStatus"> = (m, { gitStatus, peer }) =>
  m.method === "git.subscribeStatus" && hasTerminal(peer, m.payload.subscriptionId)
    ? { kind: "rejected", commandId: m.commandId, failure: { kind: "invalidState" } }
    : gitStatus.handle(m);
export const subscription: Handler<
  | "history.pageSaved"
  | "subscription.close"
  | "subscription.gap"
  | "subscription.installed"
  | "subscription.openList"
  | "subscription.openThread"
  | "subscription.pageSaved"
  | "thread.markRead"
  | "thread.readEarlierSettled"
  | "thread.readPage"
  | "thread.readHistory"
  | "tool.readActivity"
> = (m, { subs, gitStatus, peer }) => {
  if (m.method === "subscription.close" || m.method === "subscription.gap") {
    const receipt = gitStatus.handle(m);
    if (receipt) return receipt;
  }
  if (
    (m.method === "subscription.openThread" ||
      m.method === "subscription.openList" ||
      m.method === "tool.readActivity") &&
    (gitStatus.has(m.payload.subscriptionId) || hasTerminal(peer, m.payload.subscriptionId))
  )
    return { kind: "rejected", commandId: m.commandId, failure: { kind: "invalidState" } };
  return subs.handle(m);
};

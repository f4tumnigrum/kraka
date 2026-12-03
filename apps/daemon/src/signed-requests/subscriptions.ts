import { hasTerminal } from "./terminal";
import {
  CHANGE_LINES_MINOR,
  CHILD_CONTROL_MINOR,
  LIST_BRANCH_EXECUTOR_MINOR,
  CATALOG_CHANGES_MINOR,
  PROJECT_ADDING_MINOR,
  SERVER_STREAMS_MINOR,
  LINK_FACTS_MINOR,
  LIST_THREAD_VERSION_MINOR,
  TIMELINE_DETAIL_MINOR,
  TOOL_ACTIVITY_DETAIL_MINOR,
  TOOL_FACTS_MINOR,
  USAGE_CONTEXT_MINOR,
} from "@kraka/protocol";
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
export const listThreadVersionOffer = { minor: LIST_THREAD_VERSION_MINOR } as const satisfies Offer;
export const timelineDetailOffer = { minor: TIMELINE_DETAIL_MINOR } as const satisfies Offer;
export const listBranchExecutorOffer = {
  minor: LIST_BRANCH_EXECUTOR_MINOR,
} as const satisfies Offer;
export const changeLinesOffer = { minor: CHANGE_LINES_MINOR } as const satisfies Offer;
export const toolFactsOffer = { minor: TOOL_FACTS_MINOR } as const satisfies Offer;
export const childControlOffer = { minor: CHILD_CONTROL_MINOR } as const satisfies Offer;
export const usageContextOffer = { minor: USAGE_CONTEXT_MINOR } as const satisfies Offer;
export const linkFactsOffer = { minor: LINK_FACTS_MINOR } as const satisfies Offer;
export const catalogChangesOffer = { minor: CATALOG_CHANGES_MINOR } as const satisfies Offer;
export const projectAddingOffer = { minor: PROJECT_ADDING_MINOR } as const satisfies Offer;
export const serverStreamsOffer = { minor: SERVER_STREAMS_MINOR } as const satisfies Offer;
export const liveContentOffer = {
  feature: "liveContent",
  minor: 0,
} as const satisfies FeatureOffer;
export const pageTraits = { ...plain, returned: whileVisibilityHolds } as const;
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

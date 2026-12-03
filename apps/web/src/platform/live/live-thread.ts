import { type ThreadSnapshot, emptyThread } from "@kraka/interface-core";
import { Store } from "../../lib/store";
import type { ThreadSession } from "../contract";
import type { EnvironmentLink } from "./link";
import { notConnected } from "./refusals";
import type { RepoMember } from "./repo-feed";

export type ThreadPart = Omit<ThreadSession, RepoMember>;

export function openThread(_link: EnvironmentLink, _threadId: string): ThreadPart {
  return {
    state: new Store<ThreadSnapshot>({ ...emptyThread, problem: "local.client.offline" }),
    live: { get: () => "", subscribe: () => () => undefined },
    close: () => undefined,
    older: notConnected,
    send: notConnected,
    stop: notConnected,
    forceStop: notConnected,
    decide: notConnected,
    answer: notConnected,
    submitSecret: notConnected,
    sendQueuedNow: notConnected,
    editQueued: notConnected,
    cancelQueued: notConnected,
    reorderQueue: notConnected,
    releaseQueue: notConnected,
    revert: notConnected,
    fork: notConnected,
    toolDetail: notConnected,
    cancelChild: notConnected,
    stopChildren: notConnected,
    retry: notConnected,
    compact: notConnected,
    previewSwitch: notConnected,
    switchSession: notConnected,
    clear: notConnected,
    markReviewed: notConnected,
  };
}

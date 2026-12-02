import { Store } from "../lib/store";
import type { EnvironmentClient } from "./contract";
import {
  type Environment,
  Refusal,
  type ThreadSnapshot,
  emptyEnvironment,
  emptyThread,
} from "@kraka/interface-core";

export function unconnected(): EnvironmentClient {
  const refuse = (): Promise<never> => Promise.reject(new Refusal("local.client.offline"));
  return {
    state: new Store<Environment>(emptyEnvironment),
    openThread: () => ({
      state: new Store<ThreadSnapshot>(emptyThread),
      live: { get: () => "", subscribe: () => () => undefined },
      close: () => undefined,
      older: refuse,
      send: refuse,
      stop: refuse,
      forceStop: refuse,
      decide: refuse,
      answer: refuse,
      submitSecret: refuse,
      sendQueuedNow: refuse,
      editQueued: refuse,
      cancelQueued: refuse,
      releaseQueue: refuse,
      revert: refuse,
      fork: refuse,
      diff: refuse,
      toolDetail: refuse,
      retry: refuse,
      compact: refuse,
      clear: refuse,
      markReviewed: refuse,
    }),
    setConversationMeta: refuse,
    removeConversation: refuse,
    addWorkspace: refuse,
    updateProject: refuse,
    removeProject: refuse,
    acknowledgeDevice: refuse,
    pageConversations: refuse,
    createConversation: refuse,
    previewHandoff: refuse,
    commitHandoff: refuse,
    cancelHandoff: refuse,
    submitTurn: refuse,
    interruptTurn: refuse,
    releaseQueue: refuse,
    compactConversation: refuse,
    listFiles: refuse,
    searchFiles: refuse,
  };
}

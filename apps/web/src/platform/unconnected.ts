import { Store } from "../lib/store";
import type { EnvironmentClient } from "./contract";
import { type Environment, Refusal, emptyEnvironment } from "@kraka/interface-core";

export function unconnected(): EnvironmentClient {
  const refuse = (): Promise<never> => Promise.reject(new Refusal("local.client.offline"));
  return {
    state: new Store<Environment>(emptyEnvironment),
    openConversation: () => ({ close: () => undefined, older: refuse }),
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
  };
}

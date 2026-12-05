import { emptyThreadCache } from "@kraka/client-runtime";
import { Refusal } from "@kraka/interface-core";
import { Store } from "../../lib/store";
import type { EnvironmentLink, InputQueue, LinkState, PairingStep, ScopeState } from "./link";

const stale: ScopeState = { phase: "stale", permissions: [], problem: null };

const noInputs: InputQueue = { pending: [], returned: [] };

export function offlineLink(): EnvironmentLink {
  const refuse = (): Promise<never> => Promise.reject(new Refusal("local.client.offline"));
  const silent = (): (() => void) => () => undefined;
  return {
    state: new Store<LinkState>({
      session: { generation: 0, phase: "closed" },
      environment: null,
      local: false,
      permissions: [],
      project: null,
      reconnecting: false,
      pairing: null,
      start: null,
    }),
    pairing: {
      step: new Store<PairingStep | null>(null),
      offer: () => false,
      proceed: async () => undefined,
      cancel: () => undefined,
      restart: async () => undefined,
    },
    rpc: refuse,
    openList: () => ({
      reading: new Store(null),
      scope: new Store(stale),
      earlier: new Store([]),
      readEarlier: refuse,
      close: () => undefined,
    }),
    openThread: () => ({
      cache: new Store(emptyThreadCache()),
      scope: new Store(stale),
      inputs: new Store(noInputs),
      older: refuse,
      markRead: refuse,
      close: () => undefined,
    }),
    readActivity: refuse,
    sendInput: refuse,
    recoverInput: refuse,
    editQueued: refuse,
    submitSecret: refuse,
    uploadAttachment: refuse,
    watchGit: silent,
    notices: silent,
    live: silent,
    retry: () => undefined,
    close: () => undefined,
  };
}

import type { SessionSnapshot } from "@kraka/client-runtime";
import { type MessageKey, Refusal } from "@kraka/interface-core";
import type { EnvironmentIdentity, PermissionItem, ProjectId } from "@kraka/protocol";
import { Store } from "../../lib/store";
import type { Readable } from "../contract";
import type {
  EnvironmentLink,
  LinkDevice,
  LinkMethod,
  LinkPairing,
  LinkPayload,
  LinkState,
  PairingStep,
} from "./link";

type WorkFailure = "offline" | "unpaired" | "unsupported" | "expired" | "interrupted";

export interface WorkState {
  readonly session: SessionSnapshot;
  readonly identity: EnvironmentIdentity | null;
  readonly local: boolean;
  readonly permissions: readonly PermissionItem[];
  readonly project: ProjectId | null;
  readonly reconnecting: boolean;
  readonly pairing: PairingStep | null;
  readonly device: LinkDevice | null;
}

export type WorkSource = Omit<EnvironmentLink, "state" | "pairing" | "rpc" | "forgetDevice"> & {
  readonly forget: () => Promise<boolean>;
  readonly state: Readable<WorkState>;
  readonly pairing: Omit<LinkPairing, "step">;
  readonly rpc: (method: LinkMethod, payload: unknown) => ReturnType<EnvironmentLink["rpc"]>;
};

const failures: Readonly<Record<WorkFailure, MessageKey>> = {
  offline: "local.client.offline",
  unpaired: "local.client.needs_pairing",
  unsupported: "err.proto.unavailable",
  expired: "err.generic.expired",
  interrupted: "local.client.connection_lost",
};

function refusal(error: unknown): Refusal {
  if (error instanceof Refusal) return error;
  const reason =
    error instanceof Error && error.name === "WorkLinkError" && error.message in failures
      ? (error.message as WorkFailure)
      : "interrupted";
  return new Refusal(failures[reason]);
}

function refused<A extends unknown[], T>(run: (...args: A) => Promise<T>) {
  return (...args: A): Promise<T> =>
    run(...args).catch((error: unknown) => {
      throw refusal(error);
    });
}

function linkState(work: WorkSource): LinkState {
  const state = work.state.get();
  return {
    session: state.session,
    environment: state.identity === null ? null : { id: state.identity.id },
    identity: state.identity,
    local: state.local,
    permissions: state.permissions,
    project: state.project,
    reconnecting: state.reconnecting,
    pairing: state.pairing?.stage === "approve" ? state.pairing.pending : null,
    start: null,
    device: state.device,
  };
}

export function browserLink(work: WorkSource): EnvironmentLink {
  const state = new Store<LinkState>(linkState(work));
  const step = new Store<PairingStep | null>(work.state.get().pairing);
  work.state.subscribe(() => {
    state.set(linkState(work));
    step.set(work.state.get().pairing);
  });
  return {
    state,
    pairing: {
      step,
      offer: work.pairing.offer,
      proceed: refused(work.pairing.proceed),
      cancel: work.pairing.cancel,
      restart: refused(work.pairing.restart),
    },
    rpc: <M extends LinkMethod>(method: M, payload: LinkPayload<M>) =>
      work.rpc(method, payload).catch((error: unknown) => {
        throw refusal(error);
      }),
    openList: (projectId) => {
      const feed = work.openList(projectId);
      return { ...feed, readEarlier: refused(feed.readEarlier) };
    },
    openThread: (threadId) => {
      const feed = work.openThread(threadId);
      return { ...feed, older: refused(feed.older), markRead: refused(feed.markRead) };
    },
    readActivity: refused(work.readActivity),
    sendInput: refused(work.sendInput),
    recoverInput: refused(work.recoverInput),
    editQueued: refused(work.editQueued),
    submitSecret: refused(work.submitSecret),
    uploadAttachment: refused(work.uploadAttachment),
    watchGit: work.watchGit,
    notices: work.notices,
    live: work.live,
    retry: work.retry,
    forgetDevice: work.forget,
    close: work.close,
  };
}

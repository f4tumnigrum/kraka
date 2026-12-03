import type { SessionSnapshot } from "@kraka/client-runtime";
import { type Connection, disconnected } from "@kraka/interface-core";
import type { LinkState } from "./link";
import { sessionProblem } from "./refusals";

type PairingStage = NonNullable<Connection["pairing"]>["stage"];

type Missing = Extract<SessionSnapshot, { phase: "unpaired" }>["reason"];

const stages: Readonly<Record<Missing, PairingStage>> = {
  pairingRequired: "identify",
  keyMissing: "identify",
  keyUnusable: "identify",
  notRegistered: "request",
  pendingExchange: "approve",
};

function missingOf(session: SessionSnapshot): Missing | null {
  if (session.phase === "unpaired") return session.reason;
  return session.phase === "helloVerified" ? session.unpairedReason : null;
}

function pairingOf(state: LinkState): Connection["pairing"] {
  if (state.pairing !== null)
    return {
      stage: "approve",
      code: state.pairing.confirmationCode,
      permissions: state.pairing.permissions,
    };
  const missing = missingOf(state.session);
  return missing === null ? null : { stage: stages[missing], code: null, permissions: [] };
}

function linkOf(state: LinkState, wasConnected: boolean): Connection["link"] {
  const waiting = wasConnected ? "reconnecting" : "connecting";
  switch (state.session.phase) {
    case "sendable":
      return "connected";
    case "opening":
    case "authorizedAwaitingConfiguration":
      return waiting;
    case "helloVerified":
      return state.session.unpairedReason !== null ? "offline" : waiting;
    case "failed":
      return state.reconnecting ? waiting : "offline";
    default:
      return "offline";
  }
}

export function connectionOf(state: LinkState, wasConnected: boolean): Connection {
  const link = linkOf(state, wasConnected);
  return {
    ...disconnected,
    link,
    environmentId: state.environment?.id ?? null,
    local: state.local,
    version:
      state.session.phase === "sendable"
        ? (state.session.configuration.daemonVersion ?? null)
        : null,
    permissions: link === "connected" ? state.permissions : [],
    problem: sessionProblem(state.session),
    pairing: pairingOf(state),
  };
}

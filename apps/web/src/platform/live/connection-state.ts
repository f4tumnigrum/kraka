import { type Connection, disconnected } from "@kraka/interface-core";
import type { LinkState } from "./link";
import { sessionProblem } from "./refusals";

function pairingOf(state: LinkState): Connection["pairing"] {
  if (state.pairing !== null)
    return {
      stage: "approve",
      code: state.pairing.confirmationCode,
      permissions: state.pairing.permissions,
    };
  const session = state.session;
  const unpaired =
    session.phase === "unpaired" ||
    (session.phase === "helloVerified" && session.unpairedReason !== null);
  return unpaired ? { stage: "identify", code: null, permissions: [] } : null;
}

function linkOf(state: LinkState, wasConnected: boolean): Connection["link"] {
  switch (state.session.phase) {
    case "sendable":
      return "connected";
    case "opening":
    case "authorizedAwaitingConfiguration":
      return wasConnected ? "reconnecting" : "connecting";
    case "helloVerified":
      return state.session.unpairedReason !== null
        ? "offline"
        : wasConnected
          ? "reconnecting"
          : "connecting";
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
    permissions: link === "connected" ? state.permissions : [],
    problem: sessionProblem(state.session),
    pairing: pairingOf(state),
  };
}

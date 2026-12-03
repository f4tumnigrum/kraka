import { type DevicePlatform, platformOf } from "@kraka/interface-core";
import { Store } from "../../lib/store";
import type { PairingClient, PairingTrouble, PairingView } from "../contract";
import type { EnvironmentLink, LinkState, PairingStep } from "./link";
import { sessionProblem } from "./refusals";

const troubles: Readonly<Record<string, PairingTrouble>> = {
  "local.client.offline": "offline",
  "local.client.connection_lost": "offline",
  "err.daemon.not_running": "offline",
  "err.daemon.unresponsive": "offline",
  "local.client.daemon_too_old": "outdated",
  "local.client.client_too_old": "outdated",
  "local.client.identity_changed": "identityChanged",
  "local.client.env_changed": "identityChanged",
  "local.client.tls_mismatch": "identityChanged",
  "err.pair.expired": "expired",
  "local.client.code_reused": "expired",
  "local.client.pairing_refused": "declined",
  "err.auth.device_revoked": "revoked",
  "err.auth.device_expired": "keyExpired",
  "local.client.needs_pairing": "unknownDevice",
};

export function troubleOf(problem: string | null, reconnecting: boolean): PairingTrouble | null {
  if (problem === null) return reconnecting ? "reconnecting" : null;
  const found = troubles[problem] ?? "other";
  return found === "offline" && reconnecting ? "reconnecting" : found;
}

function browserFacts() {
  const facts = (
    globalThis as {
      navigator?: { userAgent: string; platform: string; maxTouchPoints?: number };
    }
  ).navigator;
  return {
    userAgent: facts?.userAgent ?? "",
    platform: facts?.platform ?? "",
    touchPoints: facts?.maxTouchPoints ?? 0,
  };
}

export function pairingView(
  state: LinkState,
  step: PairingStep | null,
  platform: DevicePlatform | null = null,
): PairingView {
  const { session } = state;
  const invite = step === null || step.stage === "approve" ? null : step.invite;
  const waiting = step?.stage === "approve" && step.waiting;
  const pending = step?.stage === "approve" ? step.pending : null;
  const settling =
    step !== null &&
    (waiting ||
      session.phase === "unpaired" ||
      session.phase === "closed" ||
      session.phase === "opening");
  return {
    stage: step?.stage ?? null,
    environmentId: invite?.identity.id ?? state.environment?.id ?? null,
    publicKey: invite?.identity.publicKey ?? null,
    invited: invite !== null || step?.stage === "approve",
    code: pending?.confirmationCode ?? state.pairing?.confirmationCode ?? null,
    waiting,
    problem: settling ? null : sessionProblem(session),
    trouble:
      step === null
        ? null
        : troubleOf(settling ? null : sessionProblem(session), state.reconnecting),
    platform,
    start: state.start ?? null,
  };
}

export function pairingClient(link: EnvironmentLink): PairingClient {
  const platform = platformOf(browserFacts());
  const read = () => pairingView(link.state.get(), link.pairing.step.get(), platform);
  const state = new Store<PairingView>(read());
  const update = () => state.set(read());
  link.state.subscribe(update);
  link.pairing.step.subscribe(update);
  return {
    state,
    offer: link.pairing.offer,
    proceed: (name) => link.pairing.proceed(name),
    cancel: link.pairing.cancel,
    restart: link.pairing.restart,
    retry: link.retry,
  };
}

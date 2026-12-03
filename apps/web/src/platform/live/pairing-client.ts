import { Store } from "../../lib/store";
import type { PairingClient, PairingView } from "../contract";
import type { EnvironmentLink, LinkState, PairingStep } from "./link";
import { sessionProblem } from "./refusals";

export function pairingView(state: LinkState, step: PairingStep | null): PairingView {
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
    invited: invite !== null,
    code: pending?.confirmationCode ?? state.pairing?.confirmationCode ?? null,
    waiting,
    problem: settling ? null : sessionProblem(session),
  };
}

export function pairingClient(link: EnvironmentLink): PairingClient {
  const read = () => pairingView(link.state.get(), link.pairing.step.get());
  const state = new Store<PairingView>(read());
  const update = () => state.set(read());
  link.state.subscribe(update);
  link.pairing.step.subscribe(update);
  return {
    state,
    offer: link.pairing.offer,
    proceed: link.pairing.proceed,
    cancel: link.pairing.cancel,
    restart: link.pairing.restart,
    retry: link.retry,
  };
}

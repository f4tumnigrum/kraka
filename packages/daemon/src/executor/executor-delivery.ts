// The steps of a dispatch before its first event, in the order dispatchExecutor takes them. A
// step that ends the dispatch has already said why (through fail) and returns null or false.
import type {
  AdapterFamily,
  AttemptId,
  DeliveryId,
  ExecutorInstanceId,
  NativeSessionId,
  Round,
  RoundId,
} from "@kraka/protocol";
import {
  claimNext,
  readRound,
  replaceBinding,
  savedBinding,
  type AdapterAttachment,
  type AdapterEventEnvelope,
  type EnvironmentStore,
  type ExecutorBinding,
  type ExecutorSession,
  type FrozenDelivery,
  type RoundReport,
  type ThreadSessionBinding,
  type latestFrozenSession,
  type readMessage,
  type readThread,
  setRoundPhase,
  threadDirectory,
} from "@kraka/environment";
import { attachmentCarriers, type Live } from "./executor-dispatch";
import { declaredSessionPolicy, type ExecutorSelection } from "./executor-instances";
import { openLive } from "./executor-live";

type InputCapability = "submitImageInput" | "submitFileInput" | "submitTextInput";
type Phase = Round["attempt"]["phase"];
type SeenRoot = Extract<Extract<Phase, { kind: "unobserved" }>["seen"], { kind: "root" }>["root"];

/** What the steps before the first event work with. All of it is known before a session is opened. */
export type Preparation = {
  readonly store: EnvironmentStore;
  /** The round as it was when the dispatch began. */
  readonly round: Round;
  readonly thread: NonNullable<ReturnType<typeof readThread>>;
  readonly message: NonNullable<ReturnType<typeof readMessage>>;
  readonly selection: ExecutorSelection;
  readonly isCurrent: () => boolean;
  readonly signal: AbortSignal;
  readonly ids: { readonly roundId: RoundId; readonly attemptId: AttemptId };
  readonly ticket: { readonly attemptId: AttemptId; readonly deliveryId: DeliveryId };
  readonly instance: { readonly family: AdapterFamily; readonly instanceId: ExecutorInstanceId };
  /** The session that still runs the attempt's root, when this dispatch continues it. */
  readonly resumed: ExecutorSession | undefined;
  /** The root the attempt had already started, when the round is one whose end was not observed. */
  readonly seenRoot: SeenRoot | null;
  readonly report: (event: RoundReport) => void;
  readonly fail: (reason: string, message: string | null, resetAt?: number | null) => void;
};
/** A session opened for the dispatch, with what was saved for the thread before it. */
export type OpenedSession = {
  readonly session: ExecutorSession;
  /** The directory the thread ran in when the dispatch began. */
  readonly cwd: string;
  readonly previous: ExecutorBinding | null;
  /** The session of the thread's last frozen delivery, when no binding is saved. */
  readonly legacy: ReturnType<typeof latestFrozenSession>;
  readonly saved: NativeSessionId | null;
  /** The session already carries this attempt: its binding is saved and nothing is installed again. */
  readonly installed: boolean;
};

/** Checks that the opened session is the one the thread is bound to, and names the binding. */
export function bindSession(p: Preparation, opened: OpenedSession) {
  const { store, thread, isCurrent, signal, instance } = p;
  const { session, cwd, previous, legacy, saved, installed } = opened;
  const { attemptId } = p.ids;
  const sessionId = session.nativeSessionId;
  if (
    !sessionId ||
    (saved !== null && saved !== sessionId) ||
    session.epoch !== (previous?.epoch ?? legacy?.epoch ?? 0) + (installed ? 0 : 1) ||
    (installed && previous?.attemptId !== attemptId) ||
    !isCurrent() ||
    signal.aborted ||
    threadDirectory(store, thread) !== cwd
  ) {
    p.fail("invalidState", "Session binding changed");
    return null;
  }
  const binding: ThreadSessionBinding = {
    ...instance,
    epoch: session.epoch,
    nativeSessionId: sessionId,
    threadId: thread.id,
    attemptId,
  };
  return { binding, sessionId };
}

/**
 * Freezes what will be delivered and claims the thread's next delivery for it, saving the
 * session's binding in the same transaction. A continued attempt claims nothing.
 */
export function freezeAndClaim(
  p: Preparation,
  opened: OpenedSession,
  binding: ThreadSessionBinding,
  sessionId: NativeSessionId,
) {
  const { store, thread, message, selection, ticket, resumed } = p;
  const { session, previous, legacy, installed } = opened;
  const { reg, snapshot } = selection;
  // An executor that advertises image or file input receives the stored bytes with their digest.
  const wanted: InputCapability = message.attachments.some((a) => a.kind === "image")
    ? "submitImageInput"
    : message.attachments.length
      ? "submitFileInput"
      : "submitTextInput";
  const capability: InputCapability =
    snapshot.matrix[wanted].kind !== "unsupported" ? wanted : "submitTextInput";
  const carriers =
    capability === "submitTextInput" || resumed
      ? []
      : attachmentCarriers(store, thread.id, message.attachments);
  if (!carriers) {
    p.fail("invalidState", "Attachment is no longer available");
    return null;
  }
  const delivery: FrozenDelivery = {
    ...ticket,
    target: binding,
    messageVersion: message.version,
    input: {
      id: message.id,
      text: message.text,
      references: message.references,
      attachments: message.attachments,
    },
    parts: carriers.map((carrier) => ({
      kind: "attachment",
      attachment: carrier.reference,
      carrier: session.view.attachmentCarrier?.(carrier) ?? {
        kind: "executorPath",
        path: carrier.path,
        digest: carrier.digest,
      },
    })),
  };
  const support = snapshot.matrix[capability];
  // A substitute carrier is delivered too. Its published row says what the executor receives.
  if (support.kind === "unsupported" || snapshot.matrix.submitTextInput.kind !== "native") {
    p.fail("unsupported", null);
    return null;
  }
  const nextBinding = {
    ...binding,
    family: reg.family,
    nativeSessionId: sessionId,
    context: selection.probe.bindingContext,
  };
  const claim = resumed
    ? null
    : store.db.transaction(() => {
        if (!Bun.deepEquals(savedBinding(store, thread.id), previous))
          return { kind: "rejected" } as const;
        const claim = claimNext(store, thread.id, delivery, selection.probe.declaration.input);
        if (
          claim.kind === "ok" &&
          !installed &&
          !replaceBinding(store, previous, nextBinding, legacy?.epoch)
        )
          throw Error("executor binding changed");
        return claim;
      })();
  if (claim?.kind === "rejected") return null;
  return { capability, support, carriers, claim };
}
export type ClaimedDelivery = NonNullable<ReturnType<typeof freezeAndClaim>>;

/** Puts the policy the declaration states on the round, for a family whose sessions run under it. */
export function recordDeclaredPolicy(p: Preparation, sessionId: NativeSessionId) {
  const { store, selection } = p;
  if (selection.traits.sessionPolicy !== "declared") return;
  const current = readRound(store.db, p.ids.roundId);
  if (current)
    setRoundPhase(
      store,
      {
        ...current,
        executor: {
          nativeSessionId: sessionId,
          selectedMode: selection.sessionPermission.selected,
          ...declaredSessionPolicy(selection.probe.declaration),
        },
      },
      current.attempt.phase,
    );
}

/** The start of the root a continued attempt had already begun, as the resumed session's event. */
export function reattachedStart(
  p: Preparation,
  session: ExecutorSession,
  sessionId: NativeSessionId,
  seenRoot: SeenRoot,
): IteratorYieldResult<AdapterEventEnvelope> {
  const { attemptId } = p.ids;
  return {
    done: false,
    value: {
      ...p.instance,
      sessionId,
      epoch: session.epoch,
      eventId: JSON.stringify(["reattached", attemptId, session.epoch]),
      payload: {
        kind: "roundStarted",
        attemptId,
        nativeRootTurnId: seenRoot.id,
        at: seenRoot.beganAt,
      },
    },
  };
}

/**
 * Writes the claimed input to the session and records the write. False when the dispatch ends
 * here: the executor refused the input, or its own service handled it.
 */
export async function writeInput(
  p: Preparation,
  live: Live,
  delivery: ClaimedDelivery & { claim: NonNullable<ClaimedDelivery["claim"]> },
) {
  const { ticket, report } = p;
  const { session } = live;
  const { snapshot } = p.selection;
  const { capability, support, claim } = delivery;
  const carriers: readonly AdapterAttachment[] = delivery.carriers;
  const written = await session.invoke(
    { capabilityVersion: snapshot.version, support },
    {
      kind: "deliverInput",
      capability,
      ...ticket,
      input: claim.value.input,
      ...(carriers.length && { carriers }),
    },
  );
  if (written.kind === "rejected") {
    p.fail(written.reason, written.message, written.resetAt);
    return false;
  }
  if (
    written.value.kind === "service" &&
    Bun.deepEquals(written.value.result, { disposition: "handled" })
  ) {
    report({ kind: "handled", ...ticket, at: Date.now() });
    return false;
  }
  if (written.value.kind !== "written" || written.value.deliveryId !== ticket.deliveryId)
    throw new Error("Unmatched delivery");
  report({ kind: "written", ...ticket, at: Date.now() });
  openLive(live, "written", session.view.pendingRoot?.() ?? null);
  return true;
}

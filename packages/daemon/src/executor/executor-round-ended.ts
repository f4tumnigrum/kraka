import { matchesAdapterEvent, prepareChildResultTransfer } from "@kraka/environment";
import { foreignEvent, type EventHandler, type EventOutcome } from "./executor-dispatch";
import { revokeLiveTools } from "./executor-live";
import { recordSessionCost } from "./session-cost";

// The two events that end a dispatch.

/**
 * The attempt's root has ended. The end is recorded as evidence, a delegated child's result goes
 * back to its parent, the session's cost is read, and the end goes out.
 */
export const roundEnded: EventHandler<"roundEnded"> = async (
  dispatch,
  p,
): Promise<EventOutcome> => {
  const { store, session, selection, sessionId, ids, ticket, report, emit, content } = dispatch;
  const { round: initial, childSession, live, isCurrent, now } = dispatch;
  const root = { id: p.nativeRootTurnId, sessionId, beganAt: null };
  const finishRound = () => {
    if (p.outcome.reason === "failed" && p.outcome.failure.kind === "usageLimit")
      store.sync.observeQuota(initial, { resetAt: p.outcome.failure.resetAt });
    report({
      kind: "rootEnded",
      ...ticket,
      root,
      endedAt: p.endedAt,
      endTimeEvidence: p.endTimeEvidence,
      nativeReason: p.outcome.nativeReason,
      ...(selection.traits.failureText === "message" &&
      p.outcome.reason === "failed" &&
      "message" in p.outcome.failure
        ? { failure: { kind: p.outcome.failure.kind, message: p.outcome.failure.message } }
        : {}),
      ...(p.outcome.reason === "completed"
        ? ({
            outcome: "completed",
            captureId: store.services.captures.id(initial),
          } as const)
        : { outcome: p.outcome.reason }),
    });
  };
  revokeLiveTools(live);
  const child = p.outcome.reason === "completed" && childSession;
  if (child) {
    const completed = {
      ...child,
      state: {
        kind: "completed" as const,
        result: content.text(),
      },
    };
    const prepared = prepareChildResultTransfer(completed);
    if (
      prepared.kind !== "ok" ||
      (await store.services.childTransfers.settle(completed, prepared.value, finishRound)) ===
        "conflict"
    )
      throw Error("Conflicting child completion");
    await store.services.childTransfers.returnToParent(prepared.value.id);
  } else store.db.transaction(finishRound)();
  live.stops.ended(ids.attemptId);
  await recordSessionCost(
    store,
    session,
    selection,
    initial,
    ticket.deliveryId,
    isCurrent,
    now,
  ).catch(() => {});
  if (p.outcome.reason === "failed")
    emit({
      kind: "executor.failed",
      ...ids,
      reason: p.outcome.failure.kind,
      message:
        selection.traits.failureText === "message" && "message" in p.outcome.failure
          ? p.outcome.failure.message
          : p.outcome.nativeReason,
    });
  emit({
    kind: "round.ended",
    ...ids,
    nativeRootTurnId: root.id,
    endedAt: p.endedAt,
    endTimeEvidence: p.endTimeEvidence,
    outcome: p.outcome.reason,
  });
  return "ended";
};

/**
 * The session reports that it is gone. Only a loss of the connection that says when it was
 * observed ends the dispatch here. Any other is not taken as a loss: like an event that names no
 * attempt, it fails the dispatch.
 */
export const sessionLost: EventHandler<"sessionLost"> = (dispatch, p, event) => {
  const { store, binding, round: initial, ids, ticket, report, emit } = dispatch;
  if (p.failure.kind === "usageLimit" && matchesAdapterEvent(binding, event))
    store.sync.observeQuota(initial, { resetAt: p.failure.resetAt });
  if (
    p.observedAt !== undefined &&
    matchesAdapterEvent(binding, event) &&
    (p.failure.kind === "unexpectedExit" ||
      p.failure.kind === "transportError" ||
      p.failure.kind === "protocolError")
  ) {
    if (dispatch.root) {
      report({ kind: "sessionLost", ...ticket, at: p.observedAt, failure: p.failure });
      emit({
        kind: "executor.failed",
        ...ids,
        reason: p.failure.kind,
        message: "Executor session lost",
      });
    } else dispatch.fail("unsafeToRetry", "Executor session lost before root evidence");
    return "ended";
  }
  throw foreignEvent();
};

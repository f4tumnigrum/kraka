import type { AdapterEventPayload, RoundEnd } from "@kraka/environment";
import type {
  NativeSessionId,
  NativeRootTurnId,
  NativeItemId,
  DeliveryId,
  AttemptId,
  ContextOperationObservation,
  ThreadId,
} from "@kraka/protocol";

export type AcpTurnState = {
  sessionId: NativeSessionId;
  root: NativeRootTurnId;
  itemId: NativeItemId;
  attemptId: AttemptId;
  deliveryId: DeliveryId;
  cancelled: boolean;
  ended: boolean;
};
export type PromptEnd =
  | { stopReason: string; observedAt: number }
  | { code: number; observedAt: number; safeMessage: string };
export function translateAcpFrame(
  frame: PromptEnd,
  state: AcpTurnState,
): { state: AcpTurnState; events: AdapterEventPayload[] } {
  if (state.ended) return { state, events: [] };
  const { sessionId, itemId, attemptId, deliveryId } = state;
  let outcome: RoundEnd;
  if ("code" in frame) {
    outcome =
      frame.code === -32800 && state.cancelled
        ? { reason: "stopped", nativeReason: "-32800" }
        : {
            reason: "failed",
            nativeReason: String(frame.code),
            failure: {
              kind: frame.code === -32000 ? "authentication" : "operationRejected",
              message: frame.safeMessage,
            },
          };
  } else {
    const reason = frame.stopReason;
    if (reason === "end_turn" || reason === "cancelled")
      outcome = { reason: reason === "end_turn" ? "completed" : "stopped", nativeReason: reason };
    else if (["max_tokens", "max_turn_requests", "refusal"].includes(reason))
      outcome = {
        reason: "failed",
        nativeReason: reason,
        failure: { kind: "operationRejected", message: reason },
      };
    else outcome = { reason: "unknown", nativeReason: reason };
  }
  return {
    state: { ...state, ended: true },
    events: [
      {
        kind: "deliveryReceived",
        attemptId,
        deliveryId,
        receipt: { kind: "input", sessionId, itemId },
      },
      {
        kind: "roundEnded",
        attemptId,
        nativeRootTurnId: state.root,
        endedAt: frame.observedAt,
        endTimeEvidence: {
          source: "environmentObserved",
          executorEndedAt: null,
          environmentObservedAt: frame.observedAt,
        },
        outcome,
      },
    ],
  };
}

type CompactObservation = Extract<ContextOperationObservation, { action: "compact" }>;
export type CompactionEnd =
  | { status: "completed"; summary: string | null; firstKeptEntryId: string | null }
  | { status: "failed"; reason: string };
/** One manual operation keeps the condition that proves it: this session and this compaction ID. */
export type PendingCompaction = {
  compactionId: string;
  deliveryId: DeliveryId;
  threadId: ThreadId;
};
export type AcpCompactionState = {
  sessionId: NativeSessionId;
  pending: readonly PendingCompaction[];
  /** Compaction IDs whose manual operation already has its first terminal result. */
  settled: readonly string[];
  /** Terminal updates that no manual operation has claimed, newest last. */
  unclaimed: readonly ({ compactionId: string } & CompactionEnd)[];
  summaries: readonly { compactionId: string; text: string }[];
};
export type CompactionFrame =
  | ({ kind: "requested" } & PendingCompaction)
  | {
      kind: "reply";
      deliveryId: DeliveryId;
      observedAt: number;
      /** A result names its compaction. `end` is null while the peer only reports that it started. */
      reply:
        | { compactionId: string; end: CompactionEnd | null }
        | { code: number }
        | { malformed: true };
    }
  | { kind: "expired"; deliveryId: DeliveryId; observedAt: number }
  | {
      kind: "update";
      sessionId: NativeSessionId;
      compactionId: string;
      status: "in_progress" | "completed" | "failed";
      summary: string | null;
      firstKeptEntryId: string | null;
      reason: string | null;
      observedAt: number;
      sourceId: string;
    }
  | { kind: "summaryChunk"; sessionId: NativeSessionId; compactionId: string; text: string };

const keptUnclaimed = 16;
export function emptyCompactions(sessionId: NativeSessionId): AcpCompactionState {
  return { sessionId, pending: [], settled: [], unclaimed: [], summaries: [] };
}
function observed(p: PendingCompaction, state: CompactObservation["state"]): CompactObservation {
  return { action: "compact", threadId: p.threadId, deliveryId: p.deliveryId, state };
}
function terminal(p: PendingCompaction, end: CompactionEnd, at: number) {
  return observed(
    p,
    end.status === "completed"
      ? {
          kind: "completed",
          completedAt: at,
          summary: end.summary,
          firstKeptEntryId: end.firstKeptEntryId,
        }
      : { kind: "failed", failedAt: at, reason: end.reason },
  );
}
function settle(state: AcpCompactionState, p: PendingCompaction): AcpCompactionState {
  return {
    ...state,
    pending: state.pending.filter((item) => item !== p),
    settled: [...state.settled, p.compactionId].slice(-keptUnclaimed),
    unclaimed: state.unclaimed.filter((item) => item.compactionId !== p.compactionId),
    summaries: state.summaries.filter((item) => item.compactionId !== p.compactionId),
  };
}

/**
 * A manual compaction completes only through its own reply or a terminal update carrying its
 * compaction ID on its session. Every other update is session activity. `result` is the
 * observation for the delivery the frame concerns, or null when the frame concerns none.
 */
export function translateAcpCompaction(
  frame: CompactionFrame,
  state: AcpCompactionState,
): { state: AcpCompactionState; events: AdapterEventPayload[]; result: CompactObservation | null } {
  const same = { state, events: [], result: null };
  switch (frame.kind) {
    case "requested": {
      const { kind: _kind, ...pending } = frame;
      return { ...same, state: { ...state, pending: [...state.pending, pending] } };
    }
    case "summaryChunk": {
      if (frame.sessionId !== state.sessionId) return same;
      const prior = state.summaries.find((item) => item.compactionId === frame.compactionId);
      const rest = state.summaries.filter((item) => item !== prior);
      return {
        ...same,
        state: {
          ...state,
          summaries: [
            ...rest,
            { compactionId: frame.compactionId, text: (prior?.text ?? "") + frame.text },
          ].slice(-keptUnclaimed),
        },
      };
    }
    case "expired": {
      const p = state.pending.find((item) => item.deliveryId === frame.deliveryId);
      if (!p) return same;
      return { ...same, result: observed(p, { kind: "unknown", observedAt: frame.observedAt }) };
    }
    case "reply": {
      const p = state.pending.find((item) => item.deliveryId === frame.deliveryId);
      if (!p) return same;
      const unknown = observed(p, { kind: "unknown", observedAt: frame.observedAt });
      if ("malformed" in frame.reply) return { ...same, result: unknown };
      if ("code" in frame.reply) {
        // Only these codes prove that the peer did not run the request.
        const reason =
          frame.reply.code === -32601
            ? "unsupported"
            : frame.reply.code === -32602
              ? "operationRejected"
              : frame.reply.code === -32000
                ? "notAuthenticated"
                : null;
        if (!reason) return { ...same, result: unknown };
        return {
          ...same,
          state: settle(state, p),
          result: terminal(p, { status: "failed", reason }, frame.observedAt),
        };
      }
      if (frame.reply.end)
        return {
          ...same,
          state: settle(state, p),
          result: terminal(p, frame.reply.end, frame.observedAt),
        };
      // The peer named its own compaction. A terminal update for it may already have arrived.
      const linked = { ...p, compactionId: frame.reply.compactionId };
      const early = state.unclaimed.find((item) => item.compactionId === linked.compactionId);
      const relinked = {
        ...state,
        pending: state.pending.map((item) => (item === p ? linked : item)),
      };
      if (early)
        return {
          ...same,
          state: settle(relinked, linked),
          result: terminal(linked, early, frame.observedAt),
        };
      return {
        ...same,
        state: relinked,
        result: observed(linked, { kind: "accepted", acceptedAt: frame.observedAt }),
      };
    }
    case "update": {
      if (frame.sessionId !== state.sessionId || state.settled.includes(frame.compactionId))
        return same;
      const p = state.pending.find((item) => item.compactionId === frame.compactionId);
      if (frame.status === "in_progress") {
        if (p) return same;
        return { ...same, events: [activity(frame, "started")] };
      }
      const end: CompactionEnd =
        frame.status === "completed"
          ? {
              status: "completed",
              summary:
                frame.summary ??
                state.summaries.find((item) => item.compactionId === frame.compactionId)?.text ??
                null,
              firstKeptEntryId: frame.firstKeptEntryId,
            }
          : { status: "failed", reason: frame.reason ?? "operationRejected" };
      if (p)
        return { ...same, state: settle(state, p), result: terminal(p, end, frame.observedAt) };
      // Nothing asked for this compaction, so it cannot settle a manual operation.
      return {
        state: {
          ...state,
          unclaimed: [
            ...state.unclaimed.filter((item) => item.compactionId !== frame.compactionId),
            { compactionId: frame.compactionId, ...end },
          ].slice(-keptUnclaimed),
        },
        events: [activity(frame, frame.status)],
        result: null,
      };
    }
  }
}
function activity(
  frame: Extract<CompactionFrame, { kind: "update" }>,
  status: string,
): AdapterEventPayload {
  return {
    kind: "sessionObservation",
    sourceId: frame.sourceId,
    category: "other",
    observedAt: frame.observedAt,
    redactedSummary: "Automatic context compaction " + status,
  };
}

/** A fresh session must name a nonempty ID different from the one it replaces. */
export function translateAcpClear(
  reply:
    | { sessionId: NativeSessionId | null; observedAt: number }
    | { code: number; observedAt: number },
  bound: { sessionId: NativeSessionId; threadId: ThreadId; deliveryId: DeliveryId },
): Extract<ContextOperationObservation, { action: "clear" }> {
  const base = { action: "clear", threadId: bound.threadId, deliveryId: bound.deliveryId } as const;
  if ("code" in reply)
    return {
      ...base,
      state: {
        kind: "failed",
        failedAt: reply.observedAt,
        reason:
          reply.code === -32000
            ? "notAuthenticated"
            : reply.code === -32601
              ? "unsupported"
              : "operationRejected",
      },
    };
  if (!reply.sessionId || reply.sessionId === bound.sessionId)
    return {
      ...base,
      state: { kind: "failed", failedAt: reply.observedAt, reason: "invalidNativeSession" },
    };
  return {
    ...base,
    state: { kind: "completed", completedAt: reply.observedAt, nativeSessionId: reply.sessionId },
  };
}

export type HandoffText = {
  entries: readonly { role: "user" | "assistant"; text: string }[];
  /** Visible items left out by the budget, or null when that count is unknown. */
  omittedItems: number | null;
  coverage: "complete" | "partial" | "unknown";
};
/** The transferred visible history as the leading text of the new session's first prompt. */
export function handoffPreamble(handoff: HandoffText): string {
  const omitted =
    handoff.omittedItems === null
      ? "An unknown number of earlier items were left out."
      : handoff.omittedItems
        ? `${handoff.omittedItems} earlier items were left out.`
        : "No earlier visible item was left out.";
  const coverage =
    handoff.coverage === "complete"
      ? ""
      : handoff.coverage === "partial"
        ? " Some source history could not be reached."
        : " How much of the source history this covers is unknown.";
  return [
    "Visible messages transferred from an earlier session. Tool state, reasoning and attachments were not carried. " +
      omitted +
      coverage,
    ...handoff.entries.map(
      (entry) => (entry.role === "user" ? "User: " : "Assistant: ") + entry.text,
    ),
  ].join("\n\n");
}

import type { AdapterEventEnvelope, AdapterEventPayload } from "@kraka/environment";
import type {
  OpenCodeNativeFrame,
  OpenCodeState,
  OpenCodeHistoryLink,
  OpenCodeEvent,
  FrozenPrompt,
} from "./native";

function matchesLink(
  frame: OpenCodeNativeFrame,
  event: OpenCodeEvent,
  sourceId: string,
  link: OpenCodeHistoryLink,
) {
  const source = link.source;
  return (
    source.instanceId === frame.binding.instanceId &&
    source.nativeSessionId === frame.binding.nativeSessionId &&
    source.epoch === frame.binding.epoch &&
    source.eventId === event.id &&
    source.sourceId === sourceId
  );
}

function received(frame: OpenCodeNativeFrame, prompt: FrozenPrompt): AdapterEventPayload {
  return {
    kind: "deliveryReceived",
    deliveryId: prompt.deliveryId,
    attemptId: prompt.attemptId,
    receipt: {
      kind: prompt.subject,
      sessionId: frame.binding.nativeSessionId,
      itemId: prompt.itemId,
    },
  };
}

export function correlate(
  frame: OpenCodeNativeFrame,
  state: OpenCodeState,
): readonly AdapterEventPayload[] {
  if (
    frame.lease !== state.lease ||
    frame.binding.nativeSessionId !== state.binding.nativeSessionId ||
    frame.binding.instanceId !== state.binding.instanceId ||
    frame.binding.epoch !== state.binding.epoch ||
    frame.binding.directory !== state.binding.directory
  )
    return [];
  if (frame.source.kind === "http") {
    const { frozenItemId, receipt } = frame.source;
    const p = state.prompts.get(frozenItemId);
    if (
      !p ||
      receipt.id !== p.itemId ||
      receipt.sessionID !== frame.binding.nativeSessionId ||
      receipt.type !== "user" ||
      receipt.delivery !== "steer" ||
      receipt.payload.text !== p.text ||
      receipt.payload.files?.length ||
      receipt.payload.agents?.length ||
      receipt.payload.skills?.length
    )
      return [];
    return [received(frame, p)];
  }
  const e = frame.source.event;
  if (
    e.data.sessionID !== frame.binding.nativeSessionId ||
    (e.durable && e.durable.aggregateID !== e.data.sessionID) ||
    (e.location && e.location.directory !== frame.binding.directory)
  )
    return [];
  const sourceId = e.data.inboxID ?? e.data.assistantMessageID ?? e.id;
  if (e.type === "session.inbox.delivered" && e.data.inboxID) {
    const p = state.prompts.get(e.data.inboxID);
    if (p)
      return p.subject === "steer"
        ? [{ kind: "steerRead", attemptId: p.attemptId, messageId: p.messageId }]
        : [received(frame, p)];
  }
  const links = frame.historyLinks.filter((link) => matchesLink(frame, e, sourceId, link));
  const link = links[0];
  const p = link && state.prompts.get(link.userItemId);
  if (
    p &&
    link &&
    links.every(
      (l) => l.userItemId === link.userItemId && Bun.deepEquals(l.relationship, link.relationship),
    )
  ) {
    const attemptId = p.attemptId;
    if (link.relationship.kind === "root" && e.created !== undefined) {
      const nativeRootTurnId = link.relationship.nativeRootTurnId;
      if (e.type === "session.execution.started")
        return [{ kind: "roundStarted", attemptId, nativeRootTurnId, at: e.created }];
      if (
        [
          "session.execution.succeeded",
          "session.execution.interrupted",
          "session.execution.failed",
        ].includes(e.type)
      ) {
        const reason = e.data.reason ?? null;
        const outcome =
          e.type === "session.execution.failed"
            ? {
                reason: "failed" as const,
                failure: {
                  kind: "operationRejected" as const,
                  message: "OpenCode execution failed",
                },
                nativeReason: reason,
              }
            : {
                reason:
                  e.type === "session.execution.succeeded"
                    ? ("completed" as const)
                    : reason === "superseded"
                      ? ("superseded" as const)
                      : ["user", "shutdown", "inactivity"].includes(reason ?? "")
                        ? ("stopped" as const)
                        : ("unknown" as const),
                nativeReason: reason,
              };
        return [
          {
            kind: "roundEnded",
            attemptId,
            nativeRootTurnId,
            endedAt: e.created,
            endTimeEvidence: {
              source: "executorReported",
              executorEndedAt: e.created,
              environmentObservedAt: frame.observedAt,
            },
            outcome,
          },
        ];
      }
    }
    if (
      link.relationship.kind === "item" &&
      link.relationship.nativeItemId === e.data.assistantMessageID &&
      e.data.assistantMessageID
    ) {
      const role = e.type.startsWith("session.reasoning.") ? "reasoning" : "assistant";
      if (
        /^session\.(text|reasoning)\.(delta|ended)$/.test(e.type) &&
        e.data.ordinal !== undefined &&
        frame.contentItemId
      ) {
        const final = e.type.endsWith(".ended");
        const text = final ? e.data.text : e.data.delta;
        if (text !== undefined)
          return [
            {
              kind: "contentDelta",
              attemptId,
              itemId: frame.contentItemId,
              role,
              text: final ? "" : text,
              finalText: final ? text : null,
            },
          ];
      }
      if (e.type.startsWith("session.tool.") && e.data.id)
        return [
          {
            kind: "toolActivity",
            attemptId,
            callId: e.data.id,
            relationship: link.relationship,
            phase:
              e.type.endsWith(".success") || e.type.endsWith(".failed")
                ? "ended"
                : e.type.endsWith(".progress")
                  ? "progress"
                  : "started",
            input: e.data.input ?? null,
            output: e.data.output ?? null,
          },
        ];
    }
  }
  const category = e.type.startsWith("session.execution.")
    ? "turn"
    : e.type.startsWith("session.tool.")
      ? "toolActivity"
      : e.type.startsWith("session.text.") || e.type.startsWith("session.reasoning.")
        ? "content"
        : "other";
  return [
    {
      kind: "sessionObservation",
      sourceId,
      category,
      observedAt: frame.observedAt,
      redactedSummary: `OpenCode ${category} activity`,
    },
  ];
}

export function translateOpenCodeFrame(frame: OpenCodeNativeFrame, state: OpenCodeState) {
  const payloads = correlate(frame, state);
  const events: AdapterEventEnvelope<"opencode">[] = [];
  if (!payloads.length) return { events, state, conflict: false };
  const id =
    frame.source.kind === "http"
      ? ["http", frame.source.frozenItemId]
      : ["sse", frame.source.event.id];
  const key = JSON.stringify([
    frame.lease,
    frame.binding.nativeSessionId,
    frame.binding.epoch,
    ...id,
  ]);
  const prior = state.sources.get(key);
  if (prior !== undefined) return { events, state, conflict: !Bun.deepEquals(prior, frame.source) };
  const sources = new Map(state.sources);
  sources.set(key, frame.source);
  for (const [index, payload] of payloads.entries())
    events.push({
      family: "opencode",
      instanceId: frame.binding.instanceId,
      sessionId: frame.binding.nativeSessionId,
      epoch: frame.binding.epoch,
      eventId: JSON.stringify([key, index]),
      payload,
    });
  return { events, state: { ...state, sources }, conflict: false };
}

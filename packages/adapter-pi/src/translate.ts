import type { AdapterEventPayload, AdapterSessionBinding, RoundEnd } from "@kraka/environment";
import type {
  AttemptId,
  ContextOperationObservation,
  MessageId,
  NativeItemId,
  NativeRootTurnId,
} from "@kraka/protocol";
import type { PiCompaction, PiNativeFrame, PiPromptDisposition, UiRequest } from "./native";

type Root = { id: NativeRootTurnId; attemptId: AttemptId; session: AdapterSessionBinding<"pi"> };
type Settled = Extract<PiNativeFrame["event"], { type: "agent_settled" }>;
export function observePiSettlement(input: {
  binding: AdapterSessionBinding<"pi">;
  attemptId: AttemptId;
  promptDisposition: PiPromptDisposition;
  activeRoot: Root | null;
  lastAssistantReason: string | null;
  settledFrame: Settled;
  observedAt: number;
}): Extract<AdapterEventPayload, { kind: "roundEnded" }> | { kind: "unresolved" } {
  const { binding, activeRoot: root, lastAssistantReason: reason, observedAt } = input;
  if (
    !root ||
    input.promptDisposition === "handled" ||
    input.attemptId !== root.attemptId ||
    !binding.nativeSessionId ||
    binding.nativeSessionId !== root.session.nativeSessionId ||
    binding.instanceId !== root.session.instanceId ||
    binding.epoch !== root.session.epoch
  )
    return { kind: "unresolved" };
  let outcome: RoundEnd;
  if (input.settledFrame.aborted) outcome = { reason: "stopped", nativeReason: reason };
  else if (reason === "stop" || reason === "length")
    outcome = { reason: "completed", nativeReason: reason };
  else if (reason === "error")
    outcome = {
      reason: "failed",
      nativeReason: reason,
      failure: { kind: "unknown", message: "Pi reported an assistant error" },
    };
  else outcome = { reason: "unknown", nativeReason: reason };
  return {
    kind: "roundEnded",
    attemptId: root.attemptId,
    nativeRootTurnId: root.id,
    endedAt: observedAt,
    endTimeEvidence: {
      source: "environmentObserved",
      environmentObservedAt: observedAt,
      executorEndedAt: null,
    },
    outcome,
  };
}
export type Prompt = {
  attemptId: AttemptId;
  rootId: NativeRootTurnId;
  disposition: "queued" | "started";
  text: string;
  queue: "unseen" | "present" | "removed" | "picked" | "ambiguous";
  beganAt: number | null;
};
/** One accepted `steer` or `follow_up`. Its read is reported only while it is the single queued entry. */
export type PiSteer = {
  messageId: MessageId;
  text: string;
  queue: "unseen" | "present" | "removed" | "ambiguous";
  /** Pi's reply to the command has arrived. */
  accepted: boolean;
};
/** A started `edit` or `write`. The end frame names only the call, so its arguments wait here. */
export type PiFileTool = { tool: "edit" | "write"; path: string; existed: boolean | null };
export type PiState = {
  binding: AdapterSessionBinding<"pi">;
  prompt: Prompt | null;
  root: Root | null;
  lastAssistantReason: string | null;
  messagePosition: number | null;
  approvalTitle: string;
  displayId: (message: number, block: number) => NativeItemId;
  steers?: readonly PiSteer[];
  fileTools?: Readonly<Record<string, PiFileTool>>;
};
/** Evidence about one manual compact command. The reply is matched by command ID, the event by its manual reason. */
export type PiCompactEvidence = {
  reply: PiCompaction | "rejected" | null;
  event: PiCompaction | "aborted" | null;
  /** The compaction entries written on the active branch after the frozen leaf. Null until the tree was read. */
  stored: readonly PiCompaction[] | null;
};
const sameSummary = (a: PiCompaction, b: PiCompaction) =>
  a.summary === b.summary && a.firstKeptEntryId === b.firstKeptEntryId;
/**
 * Joins the reply and the manual end event of one compact command, in either arrival order.
 * The reply proves the command. An event alone, or evidence that disagrees, needs exactly one
 * stored summary entry with the same result. A stored entry alone proves nothing: an automatic
 * compaction writes the same kind of entry. Null means nothing is proved yet.
 */
export function joinPiCompaction(
  evidence: PiCompactEvidence,
  at: number,
): Extract<ContextOperationObservation, { action: "compact" }>["state"] | null {
  const { reply, event, stored } = evidence;
  if (reply === "rejected")
    return { kind: "failed", failedAt: at, reason: event === "aborted" ? "aborted" : "rejected" };
  const completed = (result: PiCompaction) =>
    ({
      kind: "completed",
      completedAt: at,
      summary: result.summary,
      firstKeptEntryId: result.firstKeptEntryId,
    }) as const;
  const written = (result: PiCompaction) =>
    stored?.filter((entry) => sameSummary(entry, result)).length === 1;
  if (reply) {
    if (event === "aborted" || (event && !sameSummary(reply, event)))
      return written(reply) ? completed(reply) : null;
    return stored === null || written(reply) ? completed(reply) : null;
  }
  if (event === "aborted")
    return stored?.length === 0 ? { kind: "failed", failedAt: at, reason: "aborted" } : null;
  return event && written(event) ? completed(event) : null;
}
function messageText(
  content: string | readonly { type: string; text?: string | undefined }[] | undefined,
) {
  if (typeof content === "string") return content;
  const [only] = content ?? [];
  return content?.length === 1 && only?.type === "text" ? (only.text ?? null) : null;
}
const toolArguments = (raw: unknown) =>
  typeof raw === "object" && raw !== null && "path" in raw && typeof raw.path === "string"
    ? raw.path
    : null;
function resultPatch(raw: unknown) {
  if (typeof raw !== "object" || raw === null || !("details" in raw)) return null;
  const details = raw.details;
  return typeof details === "object" &&
    details !== null &&
    "diff" in details &&
    typeof details.diff === "string"
    ? details.diff
    : null;
}
export function piRequest(
  req: UiRequest,
  attemptId: AttemptId,
  approvalTitle: string,
): Extract<AdapterEventPayload, { kind: "requestOpened" }> {
  const base = {
    kind: "requestOpened",
    attemptId,
    requestId: req.id,
    recovery: "liveOnly",
  } as const;
  if (
    req.method === "confirm" &&
    (req.title === `${approvalTitle} command` || req.title === `${approvalTitle} file`)
  ) {
    const tool = req.title === `${approvalTitle} file` ? "file" : "command";
    const choices = ["allow", "deny"].map((decision) => ({
      key: decision,
      scope: "once" as const,
      allowsEdit: false,
    }));
    return {
      ...base,
      body: { kind: "approval", tool, choices },
      approval: {
        permission: tool === "file" ? "workspace.change" : "term.input",
        choices: [
          { kind: "approval", scope: "once", choiceKey: "allow", decision: "allow" },
          { kind: "approval", scope: "once", choiceKey: "deny", decision: "deny" },
        ],
      },
    };
  }
  return {
    ...base,
    body: {
      kind: "question",
      questions: [
        {
          key: req.id,
          text: [req.title, req.message].filter(Boolean).join("\n"),
          choices:
            req.method === "select"
              ? (req.options ?? [])
              : req.method === "confirm"
                ? ["yes", "no"]
                : [],
        },
      ],
    },
  };
}

export function translatePiFrame(
  frame: PiNativeFrame,
  previous: PiState,
): { state: PiState; events: AdapterEventPayload[] } {
  const { event, position, observedAt } = frame;
  const state = { ...previous };
  const events: AdapterEventPayload[] = [];
  const prompt = previous.prompt;
  if (prompt && !state.root) {
    let next = { ...prompt };
    if (event.type === "agent_start" && next.beganAt === null) next.beganAt = observedAt;
    if (prompt.disposition === "queued") {
      if (event.type === "queue_update") {
        const queued = [...event.steering, ...event.followUp];
        if (queued.length === 1 && queued[0] === prompt.text && prompt.queue === "unseen")
          next.queue = "present";
        else if (!queued.length && prompt.queue === "present") next.queue = "removed";
        else if (
          queued.length &&
          !(prompt.queue === "present" && queued.length === 1 && queued[0] === prompt.text)
        )
          next.queue = "ambiguous";
      }
      if (
        event.type === "message_start" &&
        event.message.role === "user" &&
        prompt.queue === "removed"
      ) {
        const content = event.message.content;
        next.queue =
          content === prompt.text ||
          (Array.isArray(content) &&
            content.length === 1 &&
            content[0]?.type === "text" &&
            content[0].text === prompt.text)
            ? "picked"
            : "ambiguous";
      }
    }
    state.prompt = next;
    if (next.beganAt !== null && (next.disposition === "started" || next.queue === "picked")) {
      state.root = { id: next.rootId, attemptId: next.attemptId, session: state.binding };
      events.push({
        kind: "roundStarted",
        attemptId: next.attemptId,
        nativeRootTurnId: next.rootId,
        at: next.beganAt,
      });
    }
  }
  const root = state.root;
  if (
    event.type === "tool_execution_start" ||
    event.type === "tool_execution_update" ||
    event.type === "tool_execution_end"
  ) {
    events.push({
      kind: "sessionObservation",
      sourceId: event.toolCallId,
      category: "toolActivity",
      observedAt,
      redactedSummary:
        event.type === "tool_execution_start"
          ? "Pi reported a tool start."
          : event.type === "tool_execution_update"
            ? "Pi reported tool progress."
            : "Pi reported a tool result.",
    });
    // Only the built-in edit and write name the file they changed. Shell output proves nothing.
    const started = previous.fileTools?.[event.toolCallId];
    const path = toolArguments(event.args);
    if (
      event.type === "tool_execution_start" &&
      path !== null &&
      (event.toolName === "edit" || event.toolName === "write")
    )
      state.fileTools = {
        ...previous.fileTools,
        [event.toolCallId]: { tool: event.toolName, path, existed: frame.fileExisted ?? null },
      };
    else if (event.type === "tool_execution_end" && started) {
      const { [event.toolCallId]: _ended, ...rest } = previous.fileTools ?? {};
      state.fileTools = rest;
      const change =
        started.tool === "edit" || started.existed === true
          ? "modified"
          : started.existed === false
            ? "created"
            : null;
      if (root && change && event.isError === false)
        events.push({
          kind: "fileChanged",
          itemId: event.toolCallId,
          attemptId: root.attemptId,
          path: started.path,
          change,
          destination: null,
          patch: resultPatch(event.result),
        });
    }
  } else if (event.type === "extension_ui_request") {
    if (root) events.push(piRequest(event, root.attemptId, state.approvalTitle));
    else
      events.push({
        kind: "sessionObservation",
        sourceId: event.id,
        category: "request",
        observedAt,
        redactedSummary: "Pi reported an unassigned UI request.",
      });
  } else if (root && prompt) {
    const attemptId = root.attemptId;
    if (event.type === "auto_retry_start") state.lastAssistantReason = null;
    const steers = previous.steers ?? [];
    if (steers.length && event.type === "queue_update") {
      const queued = [...event.steering, ...event.followUp];
      const [only] = steers;
      state.steers =
        steers.length === 1 && only
          ? [
              {
                ...only,
                queue:
                  queued.length === 1 && queued[0] === only.text && only.queue !== "removed"
                    ? only.queue === "ambiguous"
                      ? "ambiguous"
                      : "present"
                    : !queued.length && only.queue === "present"
                      ? "removed"
                      : "ambiguous",
              },
            ]
          : steers.map((s) => ({ ...s, queue: "ambiguous" }));
    }
    if (steers.length && event.type === "message_start" && event.message.role === "user") {
      const text = messageText(event.message.content);
      const [only] = steers;
      // A read is reported for the one entry that left the queue and then appeared as this message.
      if (steers.length === 1 && only?.accepted && only.queue === "removed" && text === only.text) {
        events.push({ kind: "steerRead", attemptId, messageId: only.messageId });
        state.steers = [];
      } else state.steers = steers.filter((s) => s.text !== text);
    }
    if (event.type === "message_start" && event.message.role === "assistant") {
      state.messagePosition = position;
      state.lastAssistantReason = null;
    }
    if (event.type === "message_update" && state.messagePosition !== null) {
      const block = event.assistantMessageEvent;
      if (
        block.contentIndex !== undefined &&
        ["text_delta", "thinking_delta", "text_end", "thinking_end"].includes(block.type)
      ) {
        const final = block.type.endsWith("_end");
        if ((final ? block.content : block.delta) !== undefined)
          events.push({
            kind: "contentDelta",
            attemptId,
            itemId: state.displayId(state.messagePosition, block.contentIndex),
            role: block.type.startsWith("thinking") ? "reasoning" : "assistant",
            text: final ? "" : (block.delta ?? ""),
            finalText: final ? (block.content ?? null) : null,
          });
      }
    }
    if (event.type === "message_end" && event.message.role === "assistant") {
      state.lastAssistantReason = event.message.stopReason ?? null;
      const used = event.message.usage;
      const total =
        used?.totalTokens ??
        (used ? used.input + used.output + (used.cacheRead ?? 0) + (used.cacheWrite ?? 0) : 0);
      // A step that failed before any token was counted has no usage to publish.
      if (used && total > 0) {
        // A zero total is what Pi prints for a model without a price. It is not a free step.
        const cost = used.cost && used.cost.total > 0 ? used.cost.total : null;
        events.push({
          kind: "usageUpdated",
          sourceId: state.displayId(state.messagePosition ?? position, 0),
          // A step is charged to the model its own message names, not to a later selection.
          ...(event.message.provider &&
            event.message.model && {
              model: `${event.message.provider}/${event.message.model}`,
            }),
          attemptId,
          scope: "step",
          // Pi counts reasoning tokens inside the output. It reports no separate figure.
          counters: {
            uncachedInput: used.input,
            cacheRead: used.cacheRead ?? null,
            cacheWrite: used.cacheWrite ?? null,
            output: used.output,
            reasoning: null,
            total,
          },
          cost,
          currency: cost === null ? null : "USD",
          priceSource: cost === null ? "unknown" : "estimated",
        });
      }
      const content = event.message.content;
      if (Array.isArray(content))
        content.forEach((b, i) => {
          const value = b.type === "text" ? b.text : b.type === "thinking" ? b.thinking : undefined;
          if (value !== undefined)
            events.push({
              kind: "contentDelta",
              attemptId,
              itemId: state.displayId(state.messagePosition ?? position, i),
              role: b.type === "thinking" ? "reasoning" : "assistant",
              text: "",
              finalText: value,
            });
        });
      state.messagePosition = null;
    }
    if (event.type === "agent_settled") {
      const ended = observePiSettlement({
        binding: state.binding,
        attemptId,
        promptDisposition: prompt.disposition,
        activeRoot: root,
        lastAssistantReason: state.lastAssistantReason,
        settledFrame: event,
        observedAt,
      });
      if (ended.kind === "roundEnded") events.push(ended);
      state.root = null;
      state.prompt = null;
      state.lastAssistantReason = null;
      state.messagePosition = null;
      state.steers = [];
      state.fileTools = {};
    }
  }
  return { events, state };
}

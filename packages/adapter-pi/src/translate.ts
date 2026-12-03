import type {
  AdapterEventPayload,
  AdapterFailure,
  AdapterJsonValue,
  AdapterSessionBinding,
  RoundEnd,
} from "@kraka/environment";
import type {
  AttemptId,
  ContextOperationObservation,
  MessageId,
  NativeItemId,
  NativeRootTurnId,
  ToolActivityFileChange,
  ToolKind,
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
  lastAssistantError?: string | null;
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
  if (input.settledFrame.aborted || reason === "aborted")
    outcome = { reason: "stopped", nativeReason: reason };
  else if (reason === "stop" || reason === "length")
    outcome = { reason: "completed", nativeReason: reason };
  else if (reason === "error")
    outcome = {
      reason: "failed",
      nativeReason: reason,
      failure: classifyPiError(input.lastAssistantError ?? null, observedAt),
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
const overflow =
  /prompt (?:is )?too long|request_too_large|exceeds the context window|maximum context length|context window exceeded|context[_ ]length[_ ]exceeded|input token count.*exceeds the maximum|too many tokens|token limit exceeded|longer than the model'?s context length|greater than the context length|exceeds the available context size/i;
function retryAfterMs(message: string) {
  const match = message.match(
    /(?:retry|try again)[^0-9]{0,20}?(\d+(?:\.\d+)?)\s*(ms|milliseconds?|s|sec|seconds?|m|min|minutes?|h|hours?)\b/i,
  );
  if (!match?.[1] || !match[2]) return null;
  const unit = match[2].toLowerCase();
  const scale =
    unit.startsWith("ms") || unit.startsWith("milli")
      ? 1
      : unit.startsWith("h")
        ? 3_600_000
        : unit.startsWith("m")
          ? 60_000
          : 1000;
  return Math.round(Number(match[1]) * scale);
}
export function classifyPiError(message: string | null, observedAt: number): AdapterFailure {
  const text = message ?? "Pi reported an assistant error";
  const status = text.match(/^(\d{3})\b/)?.[1] ?? null;
  if (
    status === "401" ||
    status === "403" ||
    /invalid api key|unauthorized|authentication|not logged in|no api key|credentials? (?:not configured|expired|missing)/i.test(
      text,
    )
  )
    return { kind: "authentication", message: text };
  if (overflow.test(text))
    return { kind: "operationRejected", message: "Context overflow: " + text };
  if (
    status === "429" ||
    /rate.?limit|too many requests|quota|usage limit|insufficient_quota/i.test(text)
  ) {
    const wait = retryAfterMs(text);
    if (wait !== null) return { kind: "usageLimit", resetAt: observedAt + wait };
    if (/quota|usage limit|insufficient_quota/i.test(text))
      return { kind: "usageLimit", resetAt: null };
    return { kind: "operationRejected", message: text };
  }
  if (status === "404" || /model[_ ]not[_ ]found|model .* (?:does not exist|not found)/i.test(text))
    return { kind: "operationRejected", message: text };
  if (
    /ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|fetch failed|socket hang up|network|upstream SSE stream failed|terminated/i.test(
      text,
    )
  )
    return { kind: "transportError", message: text };
  return { kind: "unknown", message: text };
}
export type Prompt = {
  attemptId: AttemptId;
  rootId: NativeRootTurnId;
  disposition: "queued" | "started";
  text: string;
  queue: "unseen" | "present" | "removed" | "picked" | "ambiguous";
  beganAt: number | null;
};
export type PiSteer = {
  messageId: MessageId;
  text: string;
  queue: "unseen" | "present" | "removed" | "ambiguous";
  accepted: boolean;
};
export type PiFileTool = { tool: "edit" | "write"; path: string; existed: boolean | null };
export type PiState = {
  binding: AdapterSessionBinding<"pi">;
  prompt: Prompt | null;
  root: Root | null;
  lastAssistantReason: string | null;
  lastAssistantError?: string | null;
  contextWindow?: number | null;
  messagePosition: number | null;
  approvalTitle: string;
  displayId: (message: number, block: number) => NativeItemId;
  steers?: readonly PiSteer[];
  fileTools?: Readonly<Record<string, PiFileTool>>;
};
export type PiCompactEvidence = {
  reply: PiCompaction | "rejected" | null;
  event: PiCompaction | "aborted" | null;
  stored: readonly PiCompaction[] | null;
};
const tokenCount = (value: unknown) =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
const sameSummary = (a: PiCompaction, b: PiCompaction) =>
  a.summary === b.summary && a.firstKeptEntryId === b.firstKeptEntryId;
export function joinPiCompaction(
  evidence: PiCompactEvidence,
  at: number,
): Extract<ContextOperationObservation, { action: "compact" }>["state"] | null {
  const { reply, event, stored } = evidence;
  if (reply === "rejected")
    return { kind: "failed", failedAt: at, reason: event === "aborted" ? "aborted" : "rejected" };
  const sized = (result: PiCompaction | "rejected" | "aborted" | null) =>
    typeof result === "object" && result !== null
      ? { before: tokenCount(result.tokensBefore), after: tokenCount(result.estimatedTokensAfter) }
      : { before: null, after: null };
  const completed = (result: PiCompaction) => {
    const stated = sized(result),
      other = sized(result === reply ? event : reply);
    const beforeTokens = stated.before ?? other.before,
      afterTokens = stated.after ?? other.after;
    return {
      kind: "completed",
      completedAt: at,
      summary: result.summary,
      firstKeptEntryId: result.firstKeptEntryId,
      ...(beforeTokens === null ? {} : { beforeTokens }),
      ...(afterTokens === null ? {} : { afterTokens }),
    } as const;
  };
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
type Fields = { readonly [key: string]: unknown };
const fields = (raw: unknown): Fields | null =>
  typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Fields) : null;
function jsonValue(raw: unknown): AdapterJsonValue {
  if (raw === null || typeof raw === "boolean" || typeof raw === "string") return raw;
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  if (Array.isArray(raw)) return raw.map(jsonValue);
  const object = fields(raw);
  if (!object) return null;
  const out: Record<string, AdapterJsonValue> = {};
  for (const [key, value] of Object.entries(object))
    if (value !== undefined) out[key] = jsonValue(value);
  return out;
}
type AdapterToolFacts = NonNullable<
  Extract<AdapterEventPayload, { kind: "toolActivity" }>["facts"]
>;
const piToolHints: Readonly<Record<string, ToolKind>> = {
  bash: "command",
  read: "read",
  grep: "search",
  find: "search",
  ls: "search",
  edit: "edit",
  write: "edit",
};
function resultText(raw: unknown) {
  const content = fields(raw)?.content;
  if (!Array.isArray(content)) return null;
  const texts = content.flatMap((block: unknown) => {
    const text = fields(block)?.text;
    return typeof text === "string" ? [text] : [];
  });
  return texts.length ? texts.join("\n") : null;
}
function resultPatch(raw: unknown) {
  const patch = fields(fields(raw)?.details)?.patch;
  return typeof patch === "string" && patch.length ? patch : null;
}
function toolOutput(raw: unknown, ended: boolean, isError: boolean | undefined) {
  const details = fields(fields(raw)?.details);
  const structured = fields(fields(raw)?.structuredContent);
  const exit = structured?.exit_code;
  const fullOutputPath = details?.fullOutputPath;
  return {
    text: resultText(raw),
    ...(ended ? { status: isError ? "failed" : "completed" } : {}),
    ...(typeof exit === "number" && Number.isSafeInteger(exit) ? { exitCode: exit } : {}),
    ...(fields(details?.truncation)?.truncated === true ? { truncated: true } : {}),
    ...(typeof fullOutputPath === "string" ? { fullOutputPath } : {}),
  };
}
function toolFacts(event: Extract<PiNativeFrame["event"], { type: `tool_execution_${string}` }>) {
  const facts: { -readonly [K in keyof AdapterToolFacts]: AdapterToolFacts[K] } = {};
  if (event.type === "tool_execution_end" && event.durationMs !== undefined)
    facts.durationMs = Math.round(event.durationMs);
  const args = fields(event.args);
  if (
    event.toolName === "read" &&
    typeof args?.offset === "number" &&
    Number.isSafeInteger(args.offset)
  )
    facts.startLine = args.offset;
  if (
    event.toolName === "read" &&
    typeof args?.limit === "number" &&
    Number.isSafeInteger(args.limit)
  )
    facts.lineCount = args.limit;
  return Object.keys(facts).length ? facts : null;
}
function approvalInput(message: string | undefined): Readonly<Record<string, unknown>> | null {
  const at = message?.indexOf(" ") ?? -1;
  if (!message || at < 1) return null;
  try {
    const input: unknown = JSON.parse(message.slice(at + 1));
    return typeof input === "object" && input !== null && !Array.isArray(input)
      ? { ...input }
      : null;
  } catch {
    return null;
  }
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
    const asked = approvalInput(req.message);
    const choices = ["allow", "deny"].map((decision) => ({
      key: decision,
      scope: "once" as const,
      allowsEdit: false,
    }));
    return {
      ...base,
      body: {
        kind: "approval",
        tool,
        detail: {
          title: null,
          command: tool === "command" && typeof asked?.command === "string" ? asked.command : null,
          cwd: null,
          paths: tool === "file" && typeof asked?.path === "string" ? [asked.path] : [],
          reason: null,
        },
        choices,
      },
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
          ...(req.method === "select" && req.options
            ? { options: req.options.map((label) => ({ label, description: null })) }
            : {}),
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
    const started = previous.fileTools?.[event.toolCallId];
    const path = toolArguments(event.args);
    let changes: ToolActivityFileChange[] = [];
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
      if (change && event.isError === false)
        changes = [
          { path: started.path, change, destination: null, patch: resultPatch(event.result) },
        ];
    }
    if (root) {
      const ended = event.type === "tool_execution_end";
      const facts = toolFacts(event);
      const hint = event.toolName ? piToolHints[event.toolName] : undefined;
      events.push({
        kind: "toolActivity",
        attemptId: root.attemptId,
        callId: event.toolCallId,
        relationship: { kind: "root", nativeRootTurnId: root.id },
        ...(event.toolName ? { tool: { name: event.toolName, ...(hint ? { hint } : {}) } } : {}),
        ...(event.parentToolCallId ? { parentCallId: event.parentToolCallId } : {}),
        phase: ended ? "ended" : event.type === "tool_execution_update" ? "progress" : "started",
        input: event.args === undefined ? null : jsonValue(event.args),
        output: ended
          ? toolOutput(event.result, true, event.isError)
          : event.type === "tool_execution_update" && event.partialResult !== undefined
            ? toolOutput(event.partialResult, false, undefined)
            : null,
        ...(changes.length ? { changes } : {}),
        ...(facts ? { facts } : {}),
      });
    } else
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
  } else if (event.type === "unrecognized" || event.type === "extension_error") {
    events.push({
      kind: "sessionObservation",
      sourceId: `pi:${position}`,
      category: "other",
      observedAt,
      redactedSummary:
        event.type === "extension_error"
          ? "A Pi extension handler failed."
          : event.malformed
            ? `Pi sent a record this adapter could not read${event.nativeType ? ` (${event.nativeType})` : ""}.`
            : `Pi sent an unknown record kind (${event.nativeType}).`,
    });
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
    if (event.type === "auto_retry_start") {
      state.lastAssistantReason = null;
      state.lastAssistantError = null;
    }
    if (event.type === "auto_retry_end" && !event.success && event.finalError)
      state.lastAssistantError = event.finalError;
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
      if (steers.length === 1 && only?.accepted && only.queue === "removed" && text === only.text) {
        events.push({ kind: "steerRead", attemptId, messageId: only.messageId });
        state.steers = [];
      } else state.steers = steers.filter((s) => s.text !== text);
    }
    if (event.type === "message_start" && event.message.role === "assistant") {
      state.messagePosition = position;
      state.lastAssistantReason = null;
      state.lastAssistantError = null;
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
      state.lastAssistantError = event.message.errorMessage ?? null;
      const used = event.message.usage;
      const total =
        used?.totalTokens ??
        (used ? used.input + used.output + (used.cacheRead ?? 0) + (used.cacheWrite ?? 0) : 0);
      if (used && total > 0) {
        const reported = used.cost?.totalFromProvider === true;
        const cost = used.cost && (used.cost.total > 0 || reported) ? used.cost.total : null;
        events.push({
          kind: "usageUpdated",
          sourceId: state.displayId(state.messagePosition ?? position, 0),
          ...(event.message.provider &&
            event.message.model && {
              model: `${event.message.provider}/${event.message.model}`,
            }),
          attemptId,
          scope: "step",
          counters: {
            uncachedInput: used.input,
            cacheRead: used.cacheRead ?? null,
            cacheWrite: used.cacheWrite ?? null,
            output: used.output,
            reasoning: used.reasoning ?? null,
            total,
          },
          cost,
          currency: cost === null ? null : "USD",
          priceSource: cost === null ? "unknown" : reported ? "reported" : "estimated",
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
      if (used && total > 0)
        events.push({
          kind: "contextUpdated",
          attemptId,
          usedTokens: total,
          ...(state.contextWindow ? { windowTokens: state.contextWindow } : {}),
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
        lastAssistantError: state.lastAssistantError ?? null,
        settledFrame: event,
        observedAt,
      });
      if (ended.kind === "roundEnded") events.push(ended);
      state.root = null;
      state.prompt = null;
      state.lastAssistantReason = null;
      state.lastAssistantError = null;
      state.messagePosition = null;
      state.steers = [];
      state.fileTools = {};
    }
  }
  return { events, state };
}

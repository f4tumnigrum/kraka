import * as v from "valibot";
import { NativeItemIdSchema, NativeRequestIdSchema } from "@kraka/protocol";
export type PiKindStatus =
  | { status: "handled"; use: string }
  | { status: "partial"; use: string; dropped: string }
  | { status: "ignored"; reason: string };

export const piEventInventory: Readonly<Record<string, PiKindStatus>> = {
  response: { status: "handled", use: "Command replies, matched by id and command" },
  agent_start: { status: "handled", use: "Begins the round of the prompt that started it" },
  agent_end: {
    status: "ignored",
    reason:
      "One low-level run; retries, compaction and queued input can follow until agent_settled",
  },
  agent_settled: { status: "handled", use: "Ends the round, with aborted as a stop" },
  turn_start: { status: "ignored", reason: "Assistant steps are taken from message_start" },
  turn_end: {
    status: "ignored",
    reason: "Repeats the assistant message and tool results already read from message_end",
  },
  message_start: {
    status: "handled",
    use: "Opens an assistant step and matches queued user input",
  },
  message_update: {
    status: "partial",
    use: "Text and thinking deltas and final block text",
    dropped: "Tool-call argument deltas; the call is reported from tool_execution_start",
  },
  message_end: {
    status: "handled",
    use: "Final blocks, stop reason, error text, usage, cost and context fill",
  },
  tool_execution_start: { status: "handled", use: "Tool activity started with its arguments" },
  tool_execution_update: { status: "handled", use: "Tool activity progress with partial output" },
  tool_execution_end: {
    status: "handled",
    use: "Tool activity ended with output, exit code, truncation, duration and file changes",
  },
  queue_update: { status: "handled", use: "Tracks queued, steered and picked input" },
  compaction_start: { status: "handled", use: "Automatic compaction is observed in the history" },
  compaction_end: {
    status: "handled",
    use: "Manual compaction result with token counts; automatic compaction observation",
  },
  auto_retry_start: {
    status: "partial",
    use: "Clears the failed step's stop reason",
    dropped: "Attempt number, delay and error text: the contract has no retry event",
  },
  auto_retry_end: {
    status: "partial",
    use: "A final failure keeps its error text for the round end",
    dropped: "Successful retry notices",
  },
  summarization_retry_scheduled: {
    status: "ignored",
    reason: "Retries inside a compaction; its end result is read from compaction_end",
  },
  summarization_retry_attempt_start: {
    status: "ignored",
    reason: "Retries inside a compaction; its end result is read from compaction_end",
  },
  summarization_retry_finished: {
    status: "ignored",
    reason: "Retries inside a compaction; its end result is read from compaction_end",
  },
  entry_appended: {
    status: "ignored",
    reason: "Extension custom entries have no meaning to the host",
  },
  session_info_changed: { status: "ignored", reason: "The host owns thread titles" },
  thinking_level_changed: {
    status: "ignored",
    reason: "The thinking level is set by the host and read back with get_state",
  },
  bash_execution_update: {
    status: "ignored",
    reason: "Only answers the RPC bash command, which the adapter never sends",
  },
  extension_error: { status: "handled", use: "Reported as a session observation" },
  extension_ui_request: {
    status: "partial",
    use: "select, confirm, input and editor become approvals or questions",
    dropped: "notify, setStatus, setWidget, setTitle and set_editor_text, which need no answer",
  },
};

export const piCommandInventory: Readonly<Record<string, PiKindStatus>> = {
  prompt: { status: "handled", use: "Input, with images and the reported disposition" },
  steer: { status: "handled", use: "Insert into the current round" },
  follow_up: { status: "handled", use: "Queue for the next round" },
  abort: { status: "handled", use: "Stop the round" },
  clear_queue: { status: "ignored", reason: "Queued input is withdrawn by the host, not Pi" },
  new_session: { status: "handled", use: "Clear the session" },
  get_state: { status: "handled", use: "Session identity, model, context window and activity" },
  set_model: { status: "handled", use: "Change the model" },
  cycle_model: { status: "ignored", reason: "The host selects an explicit model" },
  get_available_models: {
    status: "handled",
    use: "Catalogue with context window, output limit, input kinds, prices and thinking levels",
  },
  set_thinking_level: { status: "handled", use: "Model option thinkingLevel" },
  cycle_thinking_level: { status: "ignored", reason: "The host selects an explicit level" },
  get_available_thinking_levels: { status: "handled", use: "Probe for model options" },
  set_steering_mode: { status: "ignored", reason: "Pi's default one-at-a-time mode is kept" },
  set_follow_up_mode: { status: "ignored", reason: "Pi's default one-at-a-time mode is kept" },
  compact: { status: "handled", use: "Compact the context" },
  set_auto_compaction: { status: "ignored", reason: "The user's Pi settings decide" },
  set_auto_retry: { status: "ignored", reason: "The user's Pi settings decide" },
  abort_retry: { status: "ignored", reason: "Stopping the round also ends a pending retry" },
  bash: { status: "ignored", reason: "The host runs commands through its own terminal" },
  abort_bash: { status: "ignored", reason: "The RPC bash command is never sent" },
  get_session_stats: { status: "handled", use: "Session usage, cost and context fill" },
  export_html: { status: "ignored", reason: "The host renders its own history" },
  switch_session: { status: "ignored", reason: "Each session is opened by its own process" },
  fork: { status: "handled", use: "Fork and rollback" },
  clone: { status: "handled", use: "Fork at the leaf" },
  get_fork_messages: { status: "ignored", reason: "get_entries carries the same entry ids" },
  get_entries: { status: "handled", use: "History, receipts and compaction evidence" },
  get_tree: { status: "ignored", reason: "get_entries carries the same tree as parent ids" },
  get_last_assistant_text: { status: "ignored", reason: "Text is streamed" },
  set_session_name: { status: "ignored", reason: "The host owns thread titles" },
  get_messages: { status: "ignored", reason: "get_entries is read instead" },
  get_commands: { status: "handled", use: "Proof that the trusted policy extension loaded" },
  extension_ui_response: { status: "handled", use: "Answers to approvals and questions" },
};

export const piUiMethods: Readonly<Record<string, "answered" | "ignored">> = {
  select: "answered",
  confirm: "answered",
  input: "answered",
  editor: "answered",
  notify: "ignored",
  setStatus: "ignored",
  setWidget: "ignored",
  setTitle: "ignored",
  set_editor_text: "ignored",
};

export const piAssistantEvents: Readonly<Record<string, "handled" | "ignored">> = {
  start: "ignored",
  text_start: "ignored",
  text_delta: "handled",
  text_end: "handled",
  thinking_start: "ignored",
  thinking_delta: "handled",
  thinking_end: "handled",
  toolcall_start: "ignored",
  toolcall_delta: "ignored",
  toolcall_end: "ignored",
  done: "ignored",
  error: "ignored",
};

export const piStopReasons: Readonly<Record<string, RoundEndReason>> = {
  stop: "completed",
  length: "completed",
  error: "failed",
  aborted: "stopped",
  toolUse: "unknown",
  pending: "unknown",
  deferred: "unknown",
};
type RoundEndReason = "completed" | "failed" | "stopped" | "unknown";

const text = v.pipe(v.string(), v.nonEmpty());
const count = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const header = v.object({ type: text });
const response = v.object({
  type: v.literal("response"),
  id: v.optional(text),
  command: text,
  success: v.boolean(),
  data: v.optional(v.unknown()),
  error: v.optional(v.string()),
});
const start = v.object({ type: v.literal("agent_start") });
const settled = v.object({ type: v.literal("agent_settled"), aborted: v.boolean() });
const usage = v.object({
  input: count,
  output: count,
  cacheRead: v.optional(count),
  cacheWrite: v.optional(count),
  reasoning: v.optional(count),
  totalTokens: v.optional(count),
  cost: v.optional(
    v.object({
      total: v.pipe(v.number(), v.minValue(0)),
      totalFromProvider: v.optional(v.boolean()),
    }),
  ),
});
const message = v.object({
  type: v.picklist(["message_start", "message_end"]),
  message: v.object({
    role: text,
    stopReason: v.optional(text),
    errorMessage: v.optional(v.string()),
    provider: v.optional(text),
    model: v.optional(text),
    usage: v.optional(usage),
    content: v.optional(
      v.union([
        v.string(),
        v.array(
          v.object({
            type: text,
            text: v.optional(v.string()),
            thinking: v.optional(v.string()),
            id: v.optional(NativeItemIdSchema),
          }),
        ),
      ]),
    ),
  }),
});
const update = v.object({
  type: v.literal("message_update"),
  assistantMessageEvent: v.object({
    type: text,
    contentIndex: v.optional(v.pipe(v.number(), v.safeInteger(), v.minValue(0))),
    delta: v.optional(v.string()),
    content: v.optional(v.string()),
  }),
});
const tool = v.object({
  type: v.picklist(["tool_execution_start", "tool_execution_update", "tool_execution_end"]),
  toolCallId: NativeItemIdSchema,
  toolName: v.optional(text),
  args: v.optional(v.unknown()),
  partialResult: v.optional(v.unknown()),
  result: v.optional(v.unknown()),
  isError: v.optional(v.boolean()),
  durationMs: v.optional(v.pipe(v.number(), v.minValue(0))),
  parentToolCallId: v.optional(NativeItemIdSchema),
});
const ui = v.object({
  type: v.literal("extension_ui_request"),
  id: NativeRequestIdSchema,
  method: v.picklist(["select", "confirm", "input", "editor"]),
  title: text,
  timeout: v.optional(v.pipe(v.number(), v.safeInteger(), v.minValue(0))),
  options: v.optional(v.array(v.string())),
  message: v.optional(v.string()),
  placeholder: v.optional(v.string()),
});
const queue = v.object({
  type: v.literal("queue_update"),
  steering: v.array(v.string()),
  followUp: v.array(v.string()),
});
const retry = v.object({ type: v.literal("auto_retry_start") });
const retried = v.object({
  type: v.literal("auto_retry_end"),
  success: v.boolean(),
  finalError: v.optional(v.string()),
});
const extensionError = v.object({
  type: v.literal("extension_error"),
  event: v.optional(v.string()),
});
export const compactionSchema = v.object({
  summary: v.nullable(v.string()),
  firstKeptEntryId: v.nullable(v.string()),
  tokensBefore: v.optional(v.unknown()),
  estimatedTokensAfter: v.optional(v.unknown()),
});
const compaction = v.object({
  type: v.picklist(["compaction_start", "compaction_end"]),
  reason: text,
  result: v.optional(v.nullable(compactionSchema)),
  aborted: v.optional(v.boolean()),
  willRetry: v.optional(v.boolean()),
  errorMessage: v.optional(v.string()),
});
export const dispositionSchema = v.object({
  disposition: v.picklist(["started", "queued", "handled"]),
});
export const stateSchema = v.object({
  sessionId: v.pipe(v.string(), v.uuid()),
  sessionFile: v.optional(text),
  isStreaming: v.boolean(),
  isCompacting: v.optional(v.boolean()),
  pendingMessageCount: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
  messageCount: v.optional(count),
  thinkingLevel: v.optional(text),
  model: v.optional(
    v.object({
      id: text,
      provider: text,
      contextWindow: v.optional(count),
      maxTokens: v.optional(count),
    }),
  ),
});
export const modelsSchema = v.object({
  models: v.array(
    v.object({
      id: text,
      name: text,
      provider: text,
      reasoning: v.optional(v.boolean()),
      input: v.optional(v.array(text)),
      contextWindow: v.optional(count),
      maxTokens: v.optional(count),
      thinkingLevelMap: v.optional(v.record(v.string(), v.nullable(v.unknown()))),
      cost: v.optional(
        v.object({
          input: v.number(),
          output: v.number(),
          cacheRead: v.optional(v.number()),
          cacheWrite: v.optional(v.number()),
        }),
      ),
    }),
  ),
});
export const historySchema = v.object({
  leafId: v.nullable(NativeItemIdSchema),
  entries: v.array(
    v.object({
      type: text,
      id: NativeItemIdSchema,
      parentId: v.nullable(NativeItemIdSchema),
      message: v.optional(message.entries.message),
      summary: v.optional(v.nullable(v.string())),
      firstKeptEntryId: v.optional(v.nullable(v.string())),
    }),
  ),
});
export const cancelledSchema = v.object({ cancelled: v.boolean() });
export const selectedModelSchema = v.object({ id: text, provider: text });
export const levelsSchema = v.object({ levels: v.array(text) });
export const statsSchema = v.object({
  sessionId: v.pipe(v.string(), v.uuid()),
  tokens: v.object({
    input: count,
    output: count,
    cacheRead: v.optional(count),
    cacheWrite: v.optional(count),
    total: count,
  }),
  cost: v.optional(v.pipe(v.number(), v.minValue(0))),
  contextUsage: v.optional(
    v.object({ tokens: v.nullable(count), contextWindow: count, percent: v.nullable(v.number()) }),
  ),
});
export type PiTree = v.InferOutput<typeof historySchema>;
export type PiCompaction = v.InferOutput<typeof compactionSchema>;
export type PiPromptDisposition = v.InferOutput<typeof dispositionSchema>["disposition"];
export type UiRequest = v.InferOutput<typeof ui>;
export type PiEvent =
  | v.InferOutput<
      | typeof start
      | typeof settled
      | typeof message
      | typeof update
      | typeof tool
      | typeof ui
      | typeof queue
      | typeof retry
      | typeof retried
      | typeof extensionError
      | typeof compaction
    >
  | { type: "unrecognized"; nativeType: string | null; malformed: boolean };
export type PiNativeFrame = {
  event: PiEvent;
  position: number;
  observedAt: number;
  fileExisted?: boolean;
};
const schemas: Readonly<Record<string, v.GenericSchema<unknown, PiRecord>>> = {
  response,
  agent_start: start,
  agent_settled: settled,
  auto_retry_start: retry,
  auto_retry_end: retried,
  extension_error: extensionError,
  compaction_start: compaction,
  compaction_end: compaction,
  message_start: message,
  message_end: message,
  message_update: update,
  queue_update: queue,
  tool_execution_start: tool,
  tool_execution_update: tool,
  tool_execution_end: tool,
};
type PiRecord = PiEvent | v.InferOutput<typeof response>;
const unrecognized = (nativeType: string | null, malformed: boolean): PiRecord => ({
  type: "unrecognized",
  nativeType,
  malformed,
});
export function parsePiLine(line: string): PiRecord | null {
  let raw: unknown;
  try {
    raw = JSON.parse(line.endsWith("\r") ? line.slice(0, -1) : line);
  } catch {
    return unrecognized(null, true);
  }
  const head = v.safeParse(header, raw);
  if (!head.success) return unrecognized(null, true);
  const type = head.output.type;
  if (type === "extension_ui_request") {
    const method = v.safeParse(v.object({ method: text }), raw);
    if (!method.success) return unrecognized(type, true);
    if (piUiMethods[method.output.method] === "ignored") return null;
    const req = v.safeParse(ui, raw);
    if (!req.success || (req.output.method === "select" && !req.output.options?.length))
      return unrecognized(type, true);
    return req.output;
  }
  const schema = schemas[type];
  if (!schema)
    return piEventInventory[type]?.status === "ignored" ? null : unrecognized(type, false);
  const parsed = v.safeParse(schema, raw);
  return parsed.success ? parsed.output : unrecognized(type, true);
}
export class PiError extends Error {
  constructor(
    readonly reason:
      | "operationRejected"
      | "invalidState"
      | "unsupported"
      | "unsafeToRetry"
      | "requestExpired",
    message: string,
  ) {
    super(message);
  }
}

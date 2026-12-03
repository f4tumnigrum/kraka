import * as v from "valibot";
import { NativeItemIdSchema, NativeRootTurnIdSchema, NativeSessionIdSchema } from "@kraka/protocol";
import type { AdapterJsonValue } from "@kraka/environment";

const text = v.string();
const object = v.record(text, v.unknown());
const envelope = v.object({
  type: text,
  uuid: text,
  session_id: NativeSessionIdSchema,
  parent_tool_use_id: v.optional(v.nullable(text)),
  user_message_uuid: v.optional(text),
  user_message_uuids: v.optional(v.array(text)),
  resume_reason: v.optional(text),
  api_message_id: v.optional(text),
});
const tokens = v.optional(v.nullable(v.pipe(v.number(), v.safeInteger(), v.minValue(0))));
const result = v.object({
  subtype: text,
  is_error: v.boolean(),
  terminal_reason: v.optional(text),
  stop_reason: v.optional(v.nullable(text)),
  error: v.optional(text),
  errors: v.optional(v.array(text)),
  result: v.optional(text),
  startup_failure_reason: v.optional(text),
  api_error_status: v.optional(v.nullable(v.number())),
  total_cost_usd: v.optional(v.pipe(v.number(), v.minValue(0))),
  usage: v.optional(
    v.object({
      input_tokens: tokens,
      output_tokens: tokens,
      cache_read_input_tokens: tokens,
      cache_creation_input_tokens: tokens,
      output_tokens_details: v.optional(v.unknown()),
    }),
  ),
  modelUsage: v.optional(v.unknown()),
});
const whole = (value: unknown) =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
const field = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null && !Array.isArray(value) && key in value
    ? Object.getOwnPropertyDescriptor(value, key)?.value
    : undefined;
function requestTokens(raw: unknown) {
  const parts = [
    "input_tokens",
    "cache_read_input_tokens",
    "cache_creation_input_tokens",
    "output_tokens",
  ].map((key) => whole(field(raw, key)));
  if (parts[0] === null || parts[0] === undefined) return null;
  const total = parts.reduce<number>((sum, part) => sum + (part ?? 0), 0);
  return total === 0 ? null : total;
}
export function claudeStepCounters(raw: unknown) {
  const count = (key: string) => whole(field(raw, key));
  return {
    uncachedInput: count("input_tokens"),
    cacheRead: count("cache_read_input_tokens"),
    cacheWrite: count("cache_creation_input_tokens"),
    output: count("output_tokens"),
    reasoning: whole(field(field(raw, "output_tokens_details"), "thinking_tokens")),
    total: null,
  };
}
function modelWindows(raw: unknown) {
  const windows = new Map<string, number>();
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return windows;
  for (const [model, usage] of Object.entries(raw)) {
    const window = whole(field(usage, "contextWindow"));
    if (window) windows.set(model, window);
  }
  return windows;
}
const meter = v.object({
  status: v.optional(text),
  resetsAt: v.optional(v.nullable(v.number())),
  utilization: v.optional(v.nullable(v.number())),
});
const rateLimit = v.object({
  rate_limit_info: v.object({
    ...meter.entries,
    status: text,
    rateLimitType: v.optional(text),
    unifiedWindows: v.optional(v.record(text, v.unknown())),
  }),
});
const seconds = (value: number | null | undefined) =>
  value == null || !Number.isFinite(value) ? null : Math.round(value * 1000);
const share = (value: number | null | undefined) =>
  value == null || !Number.isFinite(value) ? null : Math.min(100, Math.max(0, value * 100));
function limitWindows(info: v.InferOutput<typeof rateLimit>["rate_limit_info"]) {
  const rows = new Map<string, { used: number | null; resetAt: number | null; status: string }>();
  for (const [id, raw] of Object.entries(info.unifiedWindows ?? {})) {
    const row = v.safeParse(meter, raw);
    if (row.success)
      rows.set(id, {
        used: share(row.output.utilization),
        resetAt: seconds(row.output.resetsAt),
        status: row.output.status ?? "unknown",
      });
  }
  if (info.rateLimitType && !rows.has(info.rateLimitType))
    rows.set(info.rateLimitType, {
      used: share(info.utilization),
      resetAt: seconds(info.resetsAt),
      status: info.status,
    });
  return [...rows].map(([id, row]) => ({ id, ...row }));
}
const ignoredSystem = new Set([
  "status",
  "control_request_progress",
  "local_command_output",
  "hook_started",
  "hook_progress",
  "hook_response",
  "plugin_install",
  "background_tasks_changed",
  "thinking_tokens",
  "session_state_changed",
  "commands_changed",
  "files_persisted",
  "memory_recall",
  "elicitation_complete",
]);
const ignoredTypes = new Set([
  "auth_status",
  "tool_use_summary",
  "prompt_suggestion",
  "command_lifecycle",
]);
export const claudeReadTypes = [
  "system",
  "stream_event",
  "assistant",
  "user",
  "tool_progress",
  "result",
  "rate_limit_event",
  "conversation_reset",
] as const;
const notices = {
  api_retry: "turn",
  model_refusal_fallback: "turn",
  model_refusal_no_fallback: "turn",
  permission_denied: "request",
  notification: "other",
  informational: "other",
  worker_shutting_down: "other",
  session_writes_lost: "history",
  mirror_error: "history",
} as const;
export const claudeKnownSystem = [
  "init",
  "compact_boundary",
  ...Object.keys(notices),
  ...ignoredSystem,
] as const;
export const claudeKnownTypes = [...claudeReadTypes, ...ignoredTypes] as const;
const short = (value: unknown) =>
  typeof value === "string" && value ? value.replace(/\s+/g, " ").slice(0, 200) : null;
function notice(subtype: keyof typeof notices, raw: Record<string, unknown>) {
  const summary =
    subtype === "api_retry"
      ? `Claude retries the API request (attempt ${String(raw.attempt)} of ${String(raw.max_retries)}${
          typeof raw.error_status === "number" ? ", status " + raw.error_status : ""
        }${typeof raw.error === "string" ? ", " + raw.error : ""})`
      : subtype === "permission_denied"
        ? `Claude denied ${short(raw.tool_name) ?? "a tool"}${
            short(raw.decision_reason) ? ": " + short(raw.decision_reason) : ""
          }`
        : subtype === "model_refusal_fallback"
          ? "Claude switched model after a refusal"
          : subtype === "model_refusal_no_fallback"
            ? "Claude's model refused and no fallback model is set"
            : subtype === "session_writes_lost"
              ? "Claude reported that writes to the saved session were lost"
              : subtype === "mirror_error"
                ? "Claude could not mirror the session"
                : subtype === "worker_shutting_down"
                  ? "Claude reported that its worker is shutting down"
                  : (short(raw.text) ?? short(raw.message) ?? short(raw.title) ?? "Claude notice");
  return { kind: "notice" as const, category: notices[subtype], summary };
}
const init = v.object({
  claude_code_version: text,
  permissionMode: text,
  model: text,
  cwd: text,
  tools: v.array(text),
});
export type ClaudeInit = v.InferOutput<typeof init>;
const workflowResult = v.object({
  taskId: NativeRootTurnIdSchema,
  workflowName: v.optional(v.nullable(text)),
  error: v.optional(v.unknown()),
});
function json(value: unknown): AdapterJsonValue {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    typeof value === "number"
  )
    return value;
  if (Array.isArray(value)) return value.map(json);
  return Object.fromEntries(Object.entries(v.parse(object, value)).map(([k, x]) => [k, json(x)]));
}
function block(raw: unknown) {
  const b = v.parse(object, raw);
  if (b.type === "server_tool_use" || b.type === "mcp_tool_use")
    return {
      kind: "tool" as const,
      id: v.parse(NativeItemIdSchema, b.id),
      name: v.parse(text, b.name),
      input: json(b.input),
    };
  switch (b.type) {
    case "tool_use":
      return {
        kind: "tool" as const,
        id: v.parse(NativeItemIdSchema, b.id),
        name: v.parse(text, b.name),
        input: json(b.input),
      };
    case "tool_result":
      return {
        kind: "output" as const,
        id: v.parse(NativeItemIdSchema, b.tool_use_id),
        value: json(b.content),
        error: b.is_error === true,
      };
    case "web_search_tool_result":
    case "web_fetch_tool_result":
    case "mcp_tool_result":
      return {
        kind: "output" as const,
        id: v.parse(NativeItemIdSchema, b.tool_use_id),
        value: json(b.content),
        error: b.is_error === true,
      };
    case "text":
      return { kind: "text" as const, value: v.parse(text, b.text) };
    case "redacted_thinking":
      return { kind: "thinking" as const, value: "" };
    case "thinking":
      return { kind: "thinking" as const, value: v.parse(text, b.thinking) };
    default:
      return null;
  }
}
const messageItem = (message: string, index: number) =>
  v.parse(NativeItemIdSchema, message + "/" + index);
const exitCode = /^Exit code (\d+)(?:\n|$)/;
function outputCode(value: AdapterJsonValue, error: boolean, structured: unknown) {
  if (error) {
    const found = typeof value === "string" ? exitCode.exec(value) : null;
    return found ? Number(found[1]) : null;
  }
  if (
    field(structured, "interrupted") !== false ||
    field(structured, "returnCodeInterpretation") !== undefined ||
    field(structured, "backgroundTaskId") !== undefined
  )
    return null;
  return 0;
}
function body(raw: Record<string, unknown>) {
  switch (raw.type) {
    case "system": {
      const subtype = String(raw.subtype);
      if (subtype === "init") return { kind: "init" as const, value: v.parse(init, raw) };
      if (subtype in notices) return notice(subtype as keyof typeof notices, raw);
      if (
        ignoredSystem.has(subtype) ||
        subtype === "compact_boundary" ||
        subtype.startsWith("task_")
      )
        return null;
      return { kind: "unknown" as const, name: "system/" + subtype };
    }
    case "stream_event": {
      const e = v.parse(object, raw.event);
      if (e.type === "message_start") {
        const message = v.parse(v.object({ id: text, model: v.optional(text) }), e.message);
        return { kind: "message" as const, id: message.id, model: message.model ?? null };
      }
      if (e.type === "message_delta") {
        const id = raw.api_message_id;
        return typeof id === "string" && id
          ? { kind: "messageEnd" as const, id, counters: claudeStepCounters(e.usage) }
          : { kind: "stream" as const };
      }
      if (e.type === "content_block_start") {
        const index = v.parse(v.number(), e.index);
        return {
          kind: "block" as const,
          index,
          value: block(e.content_block),
          itemId:
            typeof raw.api_message_id === "string" && raw.api_message_id
              ? messageItem(raw.api_message_id, index)
              : null,
        };
      }
      if (e.type === "content_block_delta") {
        const d = v.parse(object, e.delta);
        if (d.type === "text_delta" || d.type === "thinking_delta")
          return {
            kind: "delta" as const,
            role: d.type === "text_delta" ? ("assistant" as const) : ("reasoning" as const),
            index: v.parse(v.number(), e.index),
            text: v.parse(text, d.type === "text_delta" ? d.text : d.thinking),
          };
      }
      return { kind: "stream" as const };
    }
    case "assistant": {
      const message = v.parse(v.object({ id: text, content: v.array(v.unknown()) }), raw.message);
      const model = field(raw.message, "model");
      return {
        kind: "assistant" as const,
        messageId: message.id,
        itemAt: (index: number) => messageItem(message.id, index),
        blocks: message.content.map(block),
        model: typeof model === "string" && model ? model : null,
        contextTokens: requestTokens(field(raw.message, "usage")),
      };
    }
    case "user": {
      const message = v.parse(
        v.object({ role: v.literal("user"), content: v.union([text, v.array(v.unknown())]) }),
        raw.message,
      );
      if (typeof message.content === "string")
        return {
          kind: "echo" as const,
          text: message.content,
          synthetic: raw.isSynthetic === true,
        };
      const launched = v.safeParse(workflowResult, raw.tool_use_result);
      const blocks = message.content.map(block);
      return {
        kind: "outputs" as const,
        blocks,
        exitCodes: blocks.map((b) =>
          b?.kind === "output" ? outputCode(b.value, b.error, raw.tool_use_result) : null,
        ),
        structured: raw.tool_use_result === undefined ? null : json(raw.tool_use_result),
        workflow:
          launched.success && launched.output.error == null
            ? { taskId: launched.output.taskId, name: launched.output.workflowName ?? null }
            : null,
      };
    }
    case "tool_progress":
      return { kind: "progress" as const, id: v.parse(NativeItemIdSchema, raw.tool_use_id) };
    case "result": {
      const { modelUsage, ...parsed } = v.parse(result, raw);
      return {
        kind: "result" as const,
        ...parsed,
        thinkingTokens: whole(field(parsed.usage?.output_tokens_details, "thinking_tokens")),
        windows: modelWindows(modelUsage),
      };
    }
    case "conversation_reset":
      return null;
    case "rate_limit_event": {
      const info = v.parse(rateLimit, raw).rate_limit_info;
      return {
        kind: "limit" as const,
        refused: info.status === "rejected",
        warning: info.status === "allowed_warning",
        resetAt: seconds(info.resetsAt),
        windows: limitWindows(info),
      };
    }
    default:
      return ignoredTypes.has(String(raw.type))
        ? null
        : { kind: "unknown" as const, name: String(raw.type) };
  }
}

function nestedBody(raw: Record<string, unknown>) {
  try {
    return body(raw);
  } catch {
    return null;
  }
}

export function decodeClaudeCodeFrame(value: unknown, observedAt: number) {
  const raw = v.parse(object, value);
  if (ignoredTypes.has(String(raw.type))) return null;
  const read = claudeReadTypes.some((type) => type === raw.type);
  const parsed = v.safeParse(envelope, raw);
  if (!parsed.success) {
    if (read) throw Error("Invalid Claude SDK envelope");
    return null;
  }
  const base = parsed.output;
  if (base.resume_reason !== undefined) return null;
  const nested = v.safeParse(NativeItemIdSchema, base.parent_tool_use_id);
  if (base.parent_tool_use_id != null && !nested.success) return null;
  const parent = nested.success ? nested.output : null;
  if (parent !== null && base.type !== "assistant" && base.type !== "user") return null;
  const payload = parent === null ? body(raw) : nestedBody(raw);
  return (
    payload && {
      source: base.uuid,
      sessionId: base.session_id,
      parent,
      observedAt,
      firstAnswered: ["stream_event", "assistant", "result"].includes(base.type)
        ? (base.user_message_uuids?.[0] ?? base.user_message_uuid ?? null)
        : null,
      answered: ["stream_event", "assistant", "result"].includes(base.type)
        ? (base.user_message_uuids ?? [])
        : [],
      itemId: v.parse(NativeItemIdSchema, base.uuid),
      payload,
    }
  );
}
export type ClaudeCodeNativeFrame = NonNullable<ReturnType<typeof decodeClaudeCodeFrame>>;
export function nativeInputIds(uuid: string) {
  return { itemId: v.parse(NativeItemIdSchema, uuid), root: v.parse(NativeRootTurnIdSchema, uuid) };
}

const taskFrame = v.object({
  task_id: text,
  run_id: v.optional(text),
  parent_task_id: v.optional(text),
  parent_run_id: v.optional(text),
  task_type: v.optional(text),
  tool_use_id: v.optional(text),
  workflow_name: v.optional(text),
  summary: v.optional(text),
  is_backgrounded: v.optional(v.boolean()),
  status: v.optional(text),
  patch: v.optional(v.object({ status: v.optional(text) })),
});
const boundaryFrame = v.object({
  compact_metadata: v.object({
    trigger: text,
    pre_tokens: v.optional(v.unknown()),
    post_tokens: v.optional(v.unknown()),
    preserved_segment: v.optional(v.object({ head_uuid: text })),
    preserved_messages: v.optional(v.object({ uuids: v.array(text) })),
  }),
  summary: v.optional(v.nullable(text)),
  user_message_uuid: v.optional(text),
});
const resetFrame = v.object({
  new_conversation_id: NativeSessionIdSchema,
  trigger: v.optional(text),
  user_message_uuid: v.optional(text),
});
const commandFrame = v.object({
  local_command: text,
  is_error: v.boolean(),
  subtype: text,
  user_message_uuid: v.optional(text),
});
const settledTask = ["completed", "failed", "stopped"] as const;
function taskState(subtype: unknown, frame: v.InferOutput<typeof taskFrame>) {
  if (subtype === "task_started") return "started" as const;
  if (subtype === "task_progress") return "active" as const;
  if (subtype === "task_updated") return frame.patch?.status === "running" ? "active" : null;
  return settledTask.find((state) => state === frame.status) ?? null;
}
function subtypeSummary(subtype: unknown, frame: v.InferOutput<typeof taskFrame>) {
  return subtype === "task_notification" && frame.summary ? frame.summary.slice(0, 240) : null;
}
export function decodeClaudeSessionFrame(value: unknown, observedAt: number) {
  const raw = v.parse(object, value);
  const system = raw.type === "system" ? raw.subtype : null;
  const kind =
    typeof system === "string" && system.startsWith("task_")
      ? "task"
      : system === "compact_boundary"
        ? "boundary"
        : raw.type === "conversation_reset"
          ? "reset"
          : raw.type === "result" && typeof raw.local_command === "string"
            ? "command"
            : null;
  if (!kind) return null;
  const base = v.parse(envelope, raw);
  const head = { source: base.uuid, sessionId: base.session_id, observedAt };
  switch (kind) {
    case "task": {
      const frame = v.parse(taskFrame, raw),
        state = taskState(system, frame),
        toolUse = v.safeParse(NativeItemIdSchema, frame.tool_use_id);
      return {
        ...head,
        kind: "task" as const,
        taskId: v.parse(NativeRootTurnIdSchema, frame.task_id),
        run: frame.run_id ?? null,
        parent:
          frame.parent_task_id === undefined
            ? null
            : v.parse(NativeRootTurnIdSchema, frame.parent_task_id),
        parentRun: frame.parent_run_id ?? null,
        workflow: frame.task_type === "local_workflow",
        taskType: frame.task_type ?? null,
        summary: subtypeSummary(system, frame),
        toolUseId: toolUse.success ? toolUse.output : null,
        name: frame.workflow_name ?? null,
        state,
      };
    }
    case "boundary": {
      const frame = v.parse(boundaryFrame, raw),
        kept = frame.compact_metadata;
      return {
        ...head,
        kind: "boundary" as const,
        manual: kept.trigger === "manual",
        input: frame.user_message_uuid ?? null,
        summary: frame.summary ?? null,
        firstKeptEntryId:
          kept.preserved_messages?.uuids[0] ?? kept.preserved_segment?.head_uuid ?? null,
        beforeTokens: whole(kept.pre_tokens),
        afterTokens: whole(kept.post_tokens),
      };
    }
    case "reset": {
      const frame = v.parse(resetFrame, raw);
      return {
        ...head,
        kind: "reset" as const,
        cleared: frame.trigger === undefined || frame.trigger === "clear",
        input: frame.user_message_uuid ?? null,
        nativeSessionId: frame.new_conversation_id,
      };
    }
    case "command": {
      const frame = v.parse(commandFrame, raw);
      return {
        ...head,
        kind: "command" as const,
        command: frame.local_command,
        failed: frame.is_error ? frame.subtype : null,
        input: frame.user_message_uuid ?? null,
      };
    }
  }
}
export type ClaudeSessionFrame = NonNullable<ReturnType<typeof decodeClaudeSessionFrame>>;
export type ClaudeTaskFrame = Extract<ClaudeSessionFrame, { kind: "task" }>;

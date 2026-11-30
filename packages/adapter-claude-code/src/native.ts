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
});
const tokens = v.optional(v.nullable(v.pipe(v.number(), v.safeInteger(), v.minValue(0))));
const result = v.object({
  subtype: text,
  is_error: v.boolean(),
  terminal_reason: v.optional(text),
  stop_reason: v.optional(v.nullable(text)),
  error: v.optional(text),
  api_error_status: v.optional(v.nullable(v.number())),
  total_cost_usd: v.optional(v.pipe(v.number(), v.minValue(0))),
  usage: v.optional(
    v.object({
      input_tokens: tokens,
      output_tokens: tokens,
      cache_read_input_tokens: tokens,
      cache_creation_input_tokens: tokens,
    }),
  ),
});
const rateLimit = v.object({
  rate_limit_info: v.object({ status: text, resetsAt: v.optional(v.nullable(v.number())) }),
});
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
    case "text":
      return { kind: "text" as const, value: v.parse(text, b.text) };
    case "thinking":
      return { kind: "thinking" as const, value: v.parse(text, b.thinking) };
    default:
      return null;
  }
}
function body(raw: Record<string, unknown>) {
  switch (raw.type) {
    case "system":
      return raw.subtype === "init" ? { kind: "init" as const, value: v.parse(init, raw) } : null;
    case "stream_event": {
      const e = v.parse(object, raw.event);
      if (e.type === "content_block_start")
        return {
          kind: "block" as const,
          index: v.parse(v.number(), e.index),
          value: block(e.content_block),
        };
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
      return {
        kind: "assistant" as const,
        itemIds: message.content.map((_, i) => v.parse(NativeItemIdSchema, message.id + "/" + i)),
        blocks: message.content.map(block),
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
      return {
        kind: "outputs" as const,
        blocks: message.content.map(block),
        structured: raw.tool_use_result === undefined ? null : json(raw.tool_use_result),
        // A result that carries an error names no running workflow.
        workflow:
          launched.success && launched.output.error == null
            ? { taskId: launched.output.taskId, name: launched.output.workflowName ?? null }
            : null,
      };
    }
    case "tool_progress":
      return { kind: "progress" as const, id: v.parse(NativeItemIdSchema, raw.tool_use_id) };
    case "result":
      return { kind: "result" as const, ...v.parse(result, raw) };
    case "rate_limit_event": {
      const info = v.parse(rateLimit, raw).rate_limit_info;
      // The native reset is in seconds. A notice that still allows requests refuses nothing.
      return {
        kind: "limit" as const,
        refused: info.status === "rejected",
        resetAt: info.resetsAt == null ? null : Math.round(info.resetsAt * 1000),
      };
    }
    default:
      return null;
  }
}

export function decodeClaudeCodeFrame(value: unknown, observedAt: number) {
  const raw = v.parse(object, value);
  if (
    ![
      "system",
      "stream_event",
      "assistant",
      "user",
      "tool_progress",
      "result",
      "rate_limit_event",
    ].includes(String(raw.type))
  )
    return null;
  if (raw.type === "system" && raw.subtype !== "init") return null;
  const base = v.parse(envelope, raw);
  if (base.parent_tool_use_id != null || base.resume_reason !== undefined) return null;
  const payload = body(raw);
  return (
    payload && {
      source: base.uuid,
      sessionId: base.session_id,
      observedAt,
      firstAnswered: ["stream_event", "assistant", "result"].includes(base.type)
        ? (base.user_message_uuids?.[0] ?? base.user_message_uuid ?? null)
        : null,
      // Every input the reply says it picked up. Only the first can anchor the root.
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
  workflow_name: v.optional(text),
  status: v.optional(text),
  patch: v.optional(v.object({ status: v.optional(text) })),
});
const boundaryFrame = v.object({
  compact_metadata: v.object({
    trigger: text,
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
/** Session-level frames have their own lifetime. None of them answers the parent round. */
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
        state = taskState(system, frame);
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

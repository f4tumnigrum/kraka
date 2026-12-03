import * as v from "valibot";
import { NativeSessionIdSchema, NativeItemIdSchema, NativeRequestIdSchema } from "@kraka/protocol";
import type { AdapterEventPayload, AdapterJsonValue, ApprovalAuthority } from "@kraka/environment";
import type { RpcId } from "./rpc";
import { AcpProtocolError } from "./transport";
import { agentCapabilities } from "./negotiation";
const text = v.pipe(v.string(), v.nonEmpty());
export const initialized = v.object({
  protocolVersion: v.literal(1),
  agentCapabilities,
  agentInfo: v.optional(v.object({ name: text, version: text })),
  authMethods: v.optional(v.array(v.object({ id: text })), []),
});
export const newSession = v.object({ sessionId: NativeSessionIdSchema });
export const freshSession = v.object({ sessionId: v.optional(v.unknown()) });
const command = v.object({ name: text, description: v.optional(v.string()) });
export type AcpCommand = v.InferOutput<typeof command>;
const commands = v.object({ availableCommands: v.array(command) });
const compaction = v.object({
  compactionId: text,
  status: v.picklist(["in_progress", "completed", "failed"]),
  summary: v.optional(v.nullable(v.string())),
  firstKeptEntryId: v.optional(v.nullable(v.string())),
  reason: v.optional(v.nullable(text)),
});
const summaryChunk = v.object({
  compactionId: text,
  content: v.object({ type: v.literal("text"), text: v.string() }),
});
export const compactResult = v.object({
  compactionId: text,
  status: v.optional(v.picklist(["accepted", "in_progress", "completed", "failed"]), "accepted"),
  summary: v.optional(v.nullable(v.string())),
  firstKeptEntryId: v.optional(v.nullable(v.string())),
  reason: v.optional(v.nullable(text)),
});
export const terminal = v.object({ stopReason: text });
export const authMessage = "Sign in through the executor settings, CLI or application, then retry.";
const option = v.object({ optionId: v.pipe(text, v.maxLength(256)), kind: text, name: text });
const permission = v.object({
  sessionId: NativeSessionIdSchema,
  toolCall: v.object({
    toolCallId: NativeItemIdSchema,
    kind: text,
    title: v.optional(v.unknown()),
    rawInput: v.optional(v.unknown()),
    locations: v.optional(v.unknown()),
  }),
  options: v.array(option),
});
function approvalDetail(call: v.InferOutput<typeof permission>["toolCall"], file: boolean) {
  const raw: Readonly<Record<string, unknown>> =
    typeof call.rawInput === "object" && call.rawInput !== null && !Array.isArray(call.rawInput)
      ? { ...call.rawInput }
      : {};
  const paths = Array.isArray(call.locations)
    ? call.locations.flatMap((location: unknown) =>
        typeof location === "object" &&
        location !== null &&
        "path" in location &&
        typeof location.path === "string" &&
        location.path
          ? [location.path]
          : [],
      )
    : [];
  const command = Array.isArray(raw.command)
    ? raw.command.every((part) => typeof part === "string")
      ? raw.command.join(" ")
      : null
    : typeof raw.command === "string" && raw.command
      ? raw.command
      : null;
  return {
    title: typeof call.title === "string" && call.title ? call.title : null,
    command: file ? null : command,
    cwd: typeof raw.cwd === "string" && raw.cwd ? raw.cwd : null,
    paths,
    reason: null,
  };
}
const update = v.object({
  sessionId: NativeSessionIdSchema,
  update: v.objectWithRest({ sessionUpdate: text }, v.unknown()),
});
const chunk = v.object({
  content: v.object({ type: v.literal("text"), text: v.string() }),
  messageId: v.optional(NativeItemIdSchema),
});
const locations = v.optional(v.nullable(v.array(v.object({ path: v.optional(v.unknown()) }))));
const json: v.GenericSchema<AdapterJsonValue> = v.lazy(() =>
  v.union([
    v.null(),
    v.boolean(),
    v.number(),
    v.string(),
    v.array(json),
    v.record(v.string(), json),
  ]),
);
const tool = v.object({
  toolCallId: NativeItemIdSchema,
  status: v.picklist(["pending", "in_progress", "completed", "failed"]),
  title: v.optional(v.string()),
  kind: v.optional(v.unknown()),
  locations,
  content: v.optional(v.array(v.unknown())),
  rawInput: v.optional(v.unknown()),
});
function captured(rawInput: unknown) {
  if (Array.isArray(rawInput)) return null;
  const raw = v.safeParse(v.record(v.string(), json), rawInput);
  return raw.success && Object.keys(raw.output).length ? raw.output : null;
}
const toolKinds = {
  read: "read",
  edit: "edit",
  delete: "edit",
  move: "edit",
  search: "search",
  execute: "command",
  fetch: "fetch",
} as const;
function located(list: v.InferOutput<typeof locations>) {
  return (list ?? []).flatMap((location) =>
    typeof location.path === "string" && location.path ? [location.path] : [],
  );
}
function named(title: string | undefined, kind: unknown) {
  const category = typeof kind === "string" && kind ? kind : null;
  const name = title || category;
  if (!name) return null;
  const hint = Object.entries(toolKinds).find(([native]) => native === category)?.[1];
  return hint ? { name, hint } : category ? { name, hint: "other" as const } : { name };
}
export function validated<S extends v.GenericSchema>(schema: S, raw: unknown): v.InferOutput<S> {
  const result = v.safeParse(schema, raw);
  if (!result.success) throw new AcpProtocolError("Invalid ACP response");
  return result.output;
}
export function reversePermission(raw: unknown, id: RpcId) {
  const p = validated(permission, raw);
  if (new Set(p.options.map((o) => o.optionId)).size !== p.options.length)
    throw new AcpProtocolError("Duplicate permission option");
  const choices: ApprovalAuthority["choices"] = p.options.flatMap((o) =>
    o.kind === "allow_once" || o.kind === "reject_once"
      ? [
          {
            kind: "approval",
            choiceKey: o.optionId,
            decision: o.kind === "allow_once" ? "allow" : "deny",
            scope: "once",
          },
        ]
      : [],
  );
  const file =
    p.toolCall.kind === "edit" || p.toolCall.kind === "delete" || p.toolCall.kind === "move";
  if (!choices.length || (!file && p.toolCall.kind !== "execute")) return null;
  const requestId = v.parse(NativeRequestIdSchema, JSON.stringify(["in", id]));
  const payload: Omit<Extract<AdapterEventPayload, { kind: "requestOpened" }>, "attemptId"> = {
    kind: "requestOpened",
    requestId,
    nativeNode: p.toolCall.toolCallId,
    recovery: "liveOnly",
    body: {
      kind: "approval",
      tool: file ? "file" : "command",
      detail: approvalDetail(p.toolCall, file),
      choices: choices.map((c) => ({ key: c.choiceKey, allowsEdit: false, scope: c.scope })),
    },
    approval: { permission: file ? "workspace.change" : "term.input", choices },
  };
  return { sessionId: p.sessionId, id, requestId, choices, payload };
}
export function toolOutput(
  update: { phase: "started" | "progress" | "ended"; output: string | null; status: string },
  sent: string,
): { output: AdapterJsonValue; sent: string } {
  const { phase, output: full } = update;
  if (phase === "ended")
    return {
      output: {
        text: full ?? (sent.length ? sent : null),
        status: update.status === "failed" ? "failed" : "completed",
      },
      sent: "",
    };
  if (phase === "started") return { output: full === null ? null : { text: full }, sent };
  if (full === null || !full.startsWith(sent) || full.length === sent.length)
    return { output: null, sent };
  return { output: { text: full.slice(sent.length) }, sent: full };
}
export function sessionUpdate(raw: unknown) {
  const p = validated(update, raw);
  const u = p.update;
  switch (u.sessionUpdate) {
    case "agent_message_chunk":
    case "agent_thought_chunk": {
      const decoded = v.safeParse(chunk, u);
      if (!decoded.success) return null;
      return {
        kind: "content" as const,
        sessionId: p.sessionId,
        role:
          u.sessionUpdate === "agent_message_chunk"
            ? ("assistant" as const)
            : ("reasoning" as const),
        text: decoded.output.content.text,
        itemId: decoded.output.messageId,
      };
    }
    case "tool_call":
    case "tool_call_update": {
      const data = validated(tool, u);
      const phase =
        data.status === "pending"
          ? ("started" as const)
          : data.status === "in_progress"
            ? ("progress" as const)
            : ("ended" as const);
      const paths = located(data.locations);
      const outputs = data.content?.flatMap((item) => {
        const decoded = v.safeParse(
          v.object({
            type: v.literal("content"),
            content: v.object({ type: v.literal("text"), text: v.string() }),
          }),
          item,
        );
        return decoded.success ? [decoded.output.content.text] : [];
      });
      return {
        kind: "tool" as const,
        sessionId: p.sessionId,
        callId: data.toolCallId,
        phase,
        tool: named(data.title, data.kind),
        input:
          captured(data.rawInput) ??
          (data.title
            ? { command: data.title, ...(paths.length ? { paths } : {}) }
            : paths.length
              ? { paths }
              : null),
        output: outputs?.join("") ?? null,
        status: data.status,
      };
    }
    case "available_commands_update": {
      const decoded = v.safeParse(commands, u);
      if (!decoded.success) return null;
      return {
        kind: "commands" as const,
        sessionId: p.sessionId,
        commands: decoded.output.availableCommands,
      };
    }
    case "compaction_update": {
      const decoded = v.safeParse(compaction, u);
      if (!decoded.success) return null;
      return {
        kind: "compaction" as const,
        sessionId: p.sessionId,
        compactionId: decoded.output.compactionId,
        status: decoded.output.status,
        summary: decoded.output.summary ?? null,
        firstKeptEntryId: decoded.output.firstKeptEntryId ?? null,
        reason: decoded.output.reason ?? null,
      };
    }
    case "compaction_summary_chunk": {
      const decoded = v.safeParse(summaryChunk, u);
      if (!decoded.success) return null;
      return {
        kind: "compactionSummary" as const,
        sessionId: p.sessionId,
        compactionId: decoded.output.compactionId,
        text: decoded.output.content.text,
      };
    }
    default:
      return null;
  }
}

import * as v from "valibot";
import {
  NativeSessionIdSchema,
  NativeItemIdSchema,
  NativeRequestIdSchema,
  type NativeItemId,
  type NativeSessionId,
} from "@kraka/protocol";
import type { AdapterEventPayload, AdapterJsonValue, ApprovalAuthority } from "@kraka/environment";
import type { RpcId } from "./rpc";
import { AcpProtocolError } from "./transport";

const text = v.pipe(v.string(), v.nonEmpty());
const loose = <S extends v.GenericSchema>(schema: S) => v.fallback(v.optional(schema), undefined);
const nullable = <S extends v.GenericSchema>(schema: S) =>
  v.fallback(v.optional(v.nullable(schema)), undefined);
const items = <S extends v.GenericSchema>(schema: S) =>
  v.pipe(
    v.fallback(v.optional(v.nullable(v.array(v.unknown()))), undefined),
    v.transform((list) =>
      list === undefined || list === null
        ? list
        : list.flatMap((item) => {
            const parsed = v.safeParse(schema, item);
            return parsed.success ? [parsed.output as v.InferOutput<S>] : [];
          }),
    ),
  );

export const authMessage = "Sign in through the executor settings, CLI or application, then retry.";

const authMethod = v.object({
  id: text,
  name: loose(v.string()),
  description: nullable(v.string()),
  type: loose(v.string()),
  args: nullable(v.array(v.string())),
  env: nullable(v.record(v.string(), v.string())),
});
export type AcpAuthMethod = {
  id: string;
  name: string | null;
  description: string | null;
  kind: "agent" | "terminal" | "other";
  args: readonly string[];
  env: Readonly<Record<string, string>>;
};
function record(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
const present = (value: unknown) =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const initializeResult = v.object({
  protocolVersion: v.pipe(v.number(), v.safeInteger(), v.minValue(0), v.maxValue(65535)),
  agentCapabilities: v.optional(v.unknown()),
  authMethods: items(authMethod),
  agentInfo: nullable(
    v.object({ name: v.string(), version: v.string(), title: loose(v.string()) }),
  ),
});
export type AcpInitialize = {
  protocolVersion: number;
  loadSession: boolean;
  prompt: { image: boolean; audio: boolean; embeddedContext: boolean };
  mcp: { http: boolean; sse: boolean };
  session: {
    list: boolean;
    resume: boolean;
    close: boolean;
    delete: boolean;
    additionalDirectories: boolean;
    fork: boolean;
  };
  logout: boolean;
  meta: Readonly<Record<string, unknown>>;
  authMethods: readonly AcpAuthMethod[];
  agent: { name: string; version: string } | null;
};
export function decodeInitialize(raw: unknown): AcpInitialize {
  const p = validated(initializeResult, raw);
  const caps = record(p.agentCapabilities);
  const prompt = record(caps.promptCapabilities);
  const mcp = record(caps.mcpCapabilities);
  const session = record(caps.sessionCapabilities);
  return {
    protocolVersion: p.protocolVersion,
    loadSession: caps.loadSession === true,
    prompt: {
      image: prompt.image === true,
      audio: prompt.audio === true,
      embeddedContext: prompt.embeddedContext === true,
    },
    mcp: { http: mcp.http === true, sse: mcp.sse === true },
    session: {
      list: present(session.list),
      resume: present(session.resume),
      close: present(session.close),
      delete: present(session.delete),
      additionalDirectories: present(session.additionalDirectories),
      fork: present(session.fork),
    },
    logout: present(record(caps.auth).logout),
    meta: record(caps._meta),
    authMethods: (p.authMethods ?? []).map((m) => ({
      id: m.id,
      name: m.name ?? null,
      description: m.description ?? null,
      kind:
        m.type === undefined || m.type === "agent"
          ? "agent"
          : m.type === "terminal"
            ? "terminal"
            : "other",
      args: m.args ?? [],
      env: m.env ?? {},
    })),
    agent: p.agentInfo ? { name: p.agentInfo.name, version: p.agentInfo.version } : null,
  };
}

const mode = v.object({ id: text, name: v.string(), description: nullable(v.string()) });
const modeState = v.object({ currentModeId: text, availableModes: items(mode) });
const selectOption = v.object({ value: text, name: v.string(), description: nullable(v.string()) });
const selectGroup = v.object({ group: text, name: v.string(), options: items(selectOption) });
const configOption = v.object({
  id: text,
  name: v.string(),
  description: nullable(v.string()),
  category: nullable(v.string()),
  type: v.string(),
  currentValue: v.optional(v.unknown()),
  options: v.optional(v.unknown()),
});
export type AcpConfigOption =
  | {
      kind: "select";
      id: string;
      name: string;
      category: string | null;
      current: string;
      values: readonly { value: string; name: string }[];
    }
  | { kind: "boolean"; id: string; name: string; category: string | null; current: boolean };
function configOptions(raw: unknown): AcpConfigOption[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw.flatMap((item): AcpConfigOption[] => {
    const parsed = v.safeParse(configOption, item);
    if (!parsed.success) return [];
    const o = parsed.output;
    const category = o.category ?? null;
    if (o.type === "boolean" && typeof o.currentValue === "boolean")
      return [{ kind: "boolean", id: o.id, name: o.name, category, current: o.currentValue }];
    if (o.type !== "select" || typeof o.currentValue !== "string" || !Array.isArray(o.options))
      return [];
    const values = o.options.flatMap((entry) => {
      const flat = v.safeParse(selectOption, entry);
      if (flat.success) return [{ value: flat.output.value, name: flat.output.name }];
      const group = v.safeParse(selectGroup, entry);
      return group.success
        ? (group.output.options ?? []).map((x) => ({ value: x.value, name: x.name }))
        : [];
    });
    return [{ kind: "select", id: o.id, name: o.name, category, current: o.currentValue, values }];
  });
}
export type AcpModes = {
  current: string;
  available: readonly { id: string; name: string }[];
};
const sessionSetup = v.object({
  sessionId: loose(NativeSessionIdSchema),
  modes: nullable(modeState),
  configOptions: loose(v.unknown()),
  _meta: nullable(v.record(v.string(), v.unknown())),
});
export type AcpSessionSetup = {
  sessionId: NativeSessionId | null;
  modes: AcpModes | null;
  options: readonly AcpConfigOption[] | null;
  meta: Readonly<Record<string, unknown>>;
};
export function decodeSessionSetup(raw: unknown): AcpSessionSetup {
  const p = validated(sessionSetup, raw ?? {});
  return {
    sessionId: p.sessionId ?? null,
    modes: p.modes
      ? {
          current: p.modes.currentModeId,
          available: (p.modes.availableModes ?? []).map((m) => ({ id: m.id, name: m.name })),
        }
      : null,
    options: configOptions(p.configOptions) ?? null,
    meta: p._meta ?? {},
  };
}
export function decodeConfigReply(raw: unknown): readonly AcpConfigOption[] | null {
  const parsed = v.safeParse(v.object({ configOptions: v.unknown() }), raw);
  return parsed.success ? (configOptions(parsed.output.configOptions) ?? null) : null;
}

const usage = v.object({
  totalTokens: loose(v.number()),
  inputTokens: loose(v.number()),
  outputTokens: loose(v.number()),
  thoughtTokens: nullable(v.number()),
  cachedReadTokens: nullable(v.number()),
  cachedWriteTokens: nullable(v.number()),
});
export type AcpPromptUsage = {
  total: number | null;
  input: number | null;
  output: number | null;
  thought: number | null;
  cachedRead: number | null;
  cachedWrite: number | null;
};
const promptResult = v.object({ stopReason: text, usage: nullable(usage) });
export function decodePromptResult(raw: unknown): {
  stopReason: string;
  usage: AcpPromptUsage | null;
} {
  const p = validated(promptResult, raw);
  const count = (n: number | null | undefined) =>
    typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : null;
  return {
    stopReason: p.stopReason,
    usage: p.usage
      ? {
          total: count(p.usage.totalTokens),
          input: count(p.usage.inputTokens),
          output: count(p.usage.outputTokens),
          thought: count(p.usage.thoughtTokens),
          cachedRead: count(p.usage.cachedReadTokens),
          cachedWrite: count(p.usage.cachedWriteTokens),
        }
      : null,
  };
}

export const compactResult = v.object({
  compactionId: text,
  status: v.optional(v.picklist(["accepted", "in_progress", "completed", "failed"]), "accepted"),
  summary: v.optional(v.nullable(v.string())),
  firstKeptEntryId: v.optional(v.nullable(v.string())),
  reason: v.optional(v.nullable(text)),
});

export type AcpBlock =
  | { type: "text"; text: string }
  | { type: "image" | "audio"; mimeType: string }
  | { type: "resource_link"; uri: string; name: string }
  | { type: "resource"; uri: string; text: string | null }
  | { type: "other"; name: string };
const blockSchema = v.object({ type: v.string() });
function block(raw: unknown): AcpBlock | null {
  const head = v.safeParse(blockSchema, raw);
  if (!head.success) return null;
  const body = raw as Record<string, unknown>;
  switch (head.output.type) {
    case "text":
      return typeof body.text === "string" ? { type: "text", text: body.text } : null;
    case "image":
    case "audio":
      return typeof body.mimeType === "string"
        ? { type: head.output.type, mimeType: body.mimeType }
        : null;
    case "resource_link":
      return typeof body.uri === "string" && typeof body.name === "string"
        ? { type: "resource_link", uri: body.uri, name: body.name }
        : null;
    case "resource": {
      const r = v.safeParse(
        v.object({ resource: v.object({ uri: v.string(), text: loose(v.string()) }) }),
        raw,
      );
      return r.success
        ? { type: "resource", uri: r.output.resource.uri, text: r.output.resource.text ?? null }
        : null;
    }
    default:
      return { type: "other", name: head.output.type };
  }
}
export function blockText(b: AcpBlock): string | null {
  if (b.type === "text") return b.text;
  if (b.type === "resource_link") return `[${b.name}](${b.uri})`;
  if (b.type === "resource") return b.text;
  return null;
}

export type AcpToolContent =
  | { type: "content"; block: AcpBlock }
  | { type: "diff"; path: string; oldText: string | null; newText: string }
  | { type: "terminal"; terminalId: string }
  | { type: "session"; sessionId: string }
  | { type: "other"; name: string };
function toolContent(raw: unknown): AcpToolContent | null {
  const head = v.safeParse(blockSchema, raw);
  if (!head.success) return null;
  const body = raw as Record<string, unknown>;
  switch (head.output.type) {
    case "content": {
      const inner = block(body.content);
      return inner ? { type: "content", block: inner } : null;
    }
    case "diff":
      return typeof body.path === "string" && body.path && typeof body.newText === "string"
        ? {
            type: "diff",
            path: body.path,
            oldText: typeof body.oldText === "string" ? body.oldText : null,
            newText: body.newText,
          }
        : null;
    case "terminal":
      return typeof body.terminalId === "string"
        ? { type: "terminal", terminalId: body.terminalId }
        : null;
    case "session":
      return typeof body.sessionId === "string"
        ? { type: "session", sessionId: body.sessionId }
        : null;
    default:
      return { type: "other", name: head.output.type };
  }
}
export type AcpToolStatus = "pending" | "in_progress" | "completed" | "failed";
const statuses: readonly string[] = ["pending", "in_progress", "completed", "failed"];
const location = v.object({ path: text, line: nullable(v.number()) });
const toolSchema = v.object({
  toolCallId: NativeItemIdSchema,
  title: nullable(v.string()),
  name: nullable(v.string()),
  kind: nullable(v.string()),
  status: nullable(v.string()),
  content: loose(v.unknown()),
  locations: items(location),
  rawInput: v.optional(v.unknown()),
  rawOutput: v.optional(v.unknown()),
});
export type AcpToolUpdate = {
  kind: "tool";
  announced: boolean;
  callId: NativeItemId;
  title: string | null;
  name: string | null;
  toolKind: string | null;
  status: AcpToolStatus | null;
  content: readonly AcpToolContent[] | null;
  locations: readonly { path: string; line: number | null }[] | null;
  input: { readonly [key: string]: AdapterJsonValue } | null;
  output: { readonly [key: string]: AdapterJsonValue } | null;
  outputText: string | null;
};
function tool(raw: unknown, announced: boolean): AcpToolUpdate | null {
  const parsed = v.safeParse(toolSchema, raw);
  if (!parsed.success) return null;
  const t = parsed.output;
  return {
    kind: "tool",
    announced,
    callId: t.toolCallId,
    title: t.title || null,
    name: t.name || null,
    toolKind: t.kind || null,
    status: t.status && statuses.includes(t.status) ? (t.status as AcpToolStatus) : null,
    content: Array.isArray(t.content)
      ? t.content.flatMap((c) => {
          const decoded = toolContent(c);
          return decoded ? [decoded] : [];
        })
      : null,
    locations:
      t.locations?.map((l) => ({
        path: l.path,
        line: typeof l.line === "number" && Number.isSafeInteger(l.line) ? l.line : null,
      })) ?? null,
    input: captured(t.rawInput),
    output: captured(t.rawOutput),
    outputText: typeof t.rawOutput === "string" ? t.rawOutput : null,
  };
}

export type AcpPlanEntry = { content: string; status: string; priority: string | null };
const planEntry = v.object({
  content: v.string(),
  status: v.string(),
  priority: nullable(v.string()),
});
function planEntries(
  list:
    | readonly { content: string; status: string; priority?: string | null | undefined }[]
    | null
    | undefined,
): AcpPlanEntry[] {
  return (list ?? []).map((e) => ({
    content: e.content,
    status: e.status,
    priority: e.priority ?? null,
  }));
}
export type AcpCommand = { name: string; description: string; hint: string | null };
const command = v.object({
  name: text,
  description: v.fallback(v.optional(v.string(), ""), ""),
  input: nullable(v.object({ hint: v.string() })),
});
export type AcpUpdate =
  | {
      kind: "message";
      role: "user" | "assistant" | "reasoning";
      messageId: NativeItemId | null;
      block: AcpBlock;
    }
  | AcpToolUpdate
  | { kind: "plan"; planId: string | null; entries: readonly AcpPlanEntry[] }
  | { kind: "planMarkdown"; planId: string; content: string; path: string | null }
  | { kind: "planRemoved"; planId: string }
  | { kind: "commands"; commands: readonly AcpCommand[] }
  | { kind: "mode"; modeId: string }
  | { kind: "configOptions"; options: readonly AcpConfigOption[] }
  | { kind: "sessionInfo"; title: string | null | undefined; updatedAt: string | null | undefined }
  | { kind: "usage"; used: number; size: number; cost: { amount: number; currency: string } | null }
  | { kind: "notice"; severity: string; title: string; description: string | null }
  | {
      kind: "compaction";
      compactionId: string;
      status: string;
      summary: string | null | undefined;
      error: string | null | undefined;
      firstKeptEntryId: string | null;
    }
  | { kind: "compactionSummary"; compactionId: string; text: string | null }
  | { kind: "subagent"; childSessionId: string; state: string | null }
  | { kind: "sessionMessage"; messageId: string; text: string | null }
  | { kind: "unknown"; sessionUpdate: string }
  | { kind: "malformed"; sessionUpdate: string };

export const acpUpdateKinds = [
  "user_message_chunk",
  "agent_message_chunk",
  "agent_thought_chunk",
  "tool_call",
  "tool_call_update",
  "plan",
  "plan_update",
  "plan_removed",
  "available_commands_update",
  "current_mode_update",
  "config_option_update",
  "session_info_update",
  "usage_update",
  "notice",
  "compaction_update",
  "compaction_summary_chunk",
  "subagent_update",
  "session_message",
  "session_message_chunk",
] as const;

const notification = v.object({
  sessionId: NativeSessionIdSchema,
  update: v.objectWithRest({ sessionUpdate: text }, v.unknown()),
});
function summaryText(raw: unknown): string | null | undefined {
  if (raw === undefined || raw === null) return raw;
  if (typeof raw === "string") return raw;
  if (!Array.isArray(raw)) return undefined;
  const parts = raw.flatMap((entry) => {
    const b = block(entry);
    const t = b ? blockText(b) : null;
    return t === null ? [] : [t];
  });
  return parts.length ? parts.join("") : null;
}
function decode(u: Record<string, unknown> & { sessionUpdate: string }): AcpUpdate | null {
  const parse = <S extends v.GenericSchema>(schema: S) => {
    const r = v.safeParse(schema, u);
    return r.success ? (r.output as v.InferOutput<S>) : null;
  };
  switch (u.sessionUpdate) {
    case "user_message_chunk":
    case "agent_message_chunk":
    case "agent_thought_chunk": {
      const b = block(u.content);
      if (!b) return null;
      const id = v.safeParse(NativeItemIdSchema, u.messageId);
      return {
        kind: "message",
        role:
          u.sessionUpdate === "user_message_chunk"
            ? "user"
            : u.sessionUpdate === "agent_message_chunk"
              ? "assistant"
              : "reasoning",
        messageId: id.success ? id.output : null,
        block: b,
      };
    }
    case "tool_call":
    case "tool_call_update":
      return tool(u, u.sessionUpdate === "tool_call");
    case "plan": {
      const p = parse(v.object({ entries: items(planEntry) }));
      return p ? { kind: "plan", planId: null, entries: planEntries(p.entries) } : null;
    }
    case "plan_update": {
      const p = parse(
        v.object({
          plan: v.object({
            type: v.string(),
            planId: text,
            entries: items(planEntry),
            content: loose(v.string()),
            path: nullable(v.string()),
          }),
        }),
      );
      if (!p) return null;
      if (p.plan.type === "markdown" && typeof p.plan.content === "string")
        return {
          kind: "planMarkdown",
          planId: p.plan.planId,
          content: p.plan.content,
          path: p.plan.path ?? null,
        };
      return { kind: "plan", planId: p.plan.planId, entries: planEntries(p.plan.entries) };
    }
    case "plan_removed": {
      const p = parse(v.object({ planId: text }));
      return p ? { kind: "planRemoved", planId: p.planId } : null;
    }
    case "available_commands_update": {
      const p = parse(v.object({ availableCommands: items(command) }));
      return p
        ? {
            kind: "commands",
            commands: (p.availableCommands ?? []).map((c) => ({
              name: c.name,
              description: c.description,
              hint: c.input?.hint ?? null,
            })),
          }
        : null;
    }
    case "current_mode_update": {
      const p = parse(v.object({ currentModeId: text }));
      return p ? { kind: "mode", modeId: p.currentModeId } : null;
    }
    case "config_option_update": {
      const options = configOptions(u.configOptions);
      return options ? { kind: "configOptions", options } : null;
    }
    case "session_info_update": {
      const p = parse(v.object({ title: nullable(v.string()), updatedAt: nullable(v.string()) }));
      return p ? { kind: "sessionInfo", title: p.title, updatedAt: p.updatedAt } : null;
    }
    case "usage_update": {
      const count = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
      const p = parse(
        v.object({
          used: count,
          size: count,
          cost: nullable(v.object({ amount: v.pipe(v.number(), v.finite()), currency: text })),
        }),
      );
      return p ? { kind: "usage", used: p.used, size: p.size, cost: p.cost ?? null } : null;
    }
    case "notice": {
      const p = parse(
        v.object({ severity: v.string(), title: text, description: nullable(v.string()) }),
      );
      return p
        ? {
            kind: "notice",
            severity: p.severity,
            title: p.title,
            description: p.description ?? null,
          }
        : null;
    }
    case "compaction_update": {
      const p = parse(
        v.object({
          compactionId: text,
          status: text,
          summary: v.optional(v.unknown()),
          error: nullable(v.string()),
          reason: nullable(v.string()),
          firstKeptEntryId: nullable(v.string()),
        }),
      );
      if (!p) return null;
      return {
        kind: "compaction",
        compactionId: p.compactionId,
        status: p.status,
        summary: summaryText(p.summary),
        error: p.error === undefined ? (p.reason ?? undefined) : p.error,
        firstKeptEntryId: p.firstKeptEntryId ?? null,
      };
    }
    case "compaction_summary_chunk": {
      const p = parse(v.object({ compactionId: text }));
      const b = block(u.content);
      return p && b
        ? { kind: "compactionSummary", compactionId: p.compactionId, text: blockText(b) }
        : null;
    }
    case "subagent_update": {
      const p = parse(
        v.object({ sessionId: text, state: nullable(v.object({ state: v.string() })) }),
      );
      return p
        ? { kind: "subagent", childSessionId: p.sessionId, state: p.state?.state ?? null }
        : null;
    }
    case "session_message":
    case "session_message_chunk": {
      const p = parse(v.object({ messageId: text }));
      if (!p) return null;
      const content = u.sessionUpdate === "session_message" ? summaryText(u.content) : null;
      const b = u.sessionUpdate === "session_message_chunk" ? block(u.content) : null;
      return {
        kind: "sessionMessage",
        messageId: p.messageId,
        text: content ?? (b ? blockText(b) : null),
      };
    }
    default:
      return { kind: "unknown", sessionUpdate: u.sessionUpdate };
  }
}
export function sessionUpdate(raw: unknown): { sessionId: NativeSessionId; update: AcpUpdate } {
  const p = validated(notification, raw);
  return {
    sessionId: p.sessionId,
    update: decode(p.update) ?? { kind: "malformed", sessionUpdate: p.update.sessionUpdate },
  };
}

export function validated<S extends v.GenericSchema>(schema: S, raw: unknown): v.InferOutput<S> {
  const result = v.safeParse(schema, raw);
  if (!result.success) throw new AcpProtocolError("Invalid ACP response");
  return result.output;
}

const option = v.object({
  optionId: v.pipe(text, v.maxLength(256)),
  kind: v.string(),
  name: v.string(),
});
const permission = v.object({
  sessionId: NativeSessionIdSchema,
  toolCall: v.object({
    toolCallId: NativeItemIdSchema,
    kind: nullable(v.string()),
    title: v.optional(v.unknown()),
    rawInput: v.optional(v.unknown()),
    locations: v.optional(v.unknown()),
    content: v.optional(v.unknown()),
  }),
  options: items(option),
});
type PermissionCall = v.InferOutput<typeof permission>["toolCall"];
function approvalDetail(call: PermissionCall, tool: "file" | "command" | "other") {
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
  const diffPaths = Array.isArray(call.content)
    ? call.content.flatMap((c) => {
        const decoded = toolContent(c);
        return decoded?.type === "diff" && !paths.includes(decoded.path) ? [decoded.path] : [];
      })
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
    command: tool === "command" ? command : null,
    cwd: typeof raw.cwd === "string" && raw.cwd ? raw.cwd : null,
    paths: [...paths, ...diffPaths],
    reason: null,
  };
}
const optionKinds = {
  allow_once: { decision: "allow", scope: "once" },
  allow_always: { decision: "allow", scope: "session" },
  reject_once: { decision: "deny", scope: "once" },
  reject_always: { decision: "deny", scope: "session" },
} as const;
export function permissionTool(kind: string | null): "file" | "command" | "other" {
  return kind === "edit" || kind === "delete" || kind === "move"
    ? "file"
    : kind === "execute"
      ? "command"
      : "other";
}
export function reversePermission(raw: unknown, id: RpcId) {
  const p = validated(permission, raw);
  const options = p.options ?? [];
  if (new Set(options.map((o) => o.optionId)).size !== options.length)
    throw new AcpProtocolError("Duplicate permission option");
  const choices: ApprovalAuthority["choices"] = options.flatMap((o) => {
    const known = Object.entries(optionKinds).find(([kind]) => kind === o.kind)?.[1];
    return known
      ? [{ kind: "approval", choiceKey: o.optionId, decision: known.decision, scope: known.scope }]
      : [];
  });
  const tool = permissionTool(p.toolCall.kind ?? null);
  const requestId = v.parse(NativeRequestIdSchema, JSON.stringify(["in", id]));
  const allowOnce = options.find((o) => o.kind === "allow_once")?.optionId ?? null;
  if (!choices.length)
    return {
      sessionId: p.sessionId,
      id,
      requestId,
      choices,
      toolKind: p.toolCall.kind ?? null,
      allowOnce,
      payload: null,
    };
  const payload: Omit<Extract<AdapterEventPayload, { kind: "requestOpened" }>, "attemptId"> = {
    kind: "requestOpened",
    requestId,
    nativeNode: p.toolCall.toolCallId,
    recovery: "liveOnly",
    body: {
      kind: "approval",
      tool,
      detail: approvalDetail(p.toolCall, tool),
      choices: choices.map((c) => ({ key: c.choiceKey, allowsEdit: false, scope: c.scope })),
    },
    approval: { permission: tool === "command" ? "term.input" : "workspace.change", choices },
  };
  return {
    sessionId: p.sessionId,
    id,
    requestId,
    choices,
    toolKind: p.toolCall.kind ?? null,
    allowOnce,
    payload,
  };
}

export function captured(rawInput: unknown): { readonly [key: string]: AdapterJsonValue } | null {
  if (Array.isArray(rawInput)) return null;
  const raw = v.safeParse(v.record(v.string(), json), rawInput);
  return raw.success && Object.keys(raw.output).length ? raw.output : null;
}
const json: v.GenericSchema<AdapterJsonValue> = v.lazy(() =>
  v.union([
    v.null(),
    v.boolean(),
    v.pipe(v.number(), v.finite()),
    v.string(),
    v.array(json),
    v.record(v.string(), json),
  ]),
);

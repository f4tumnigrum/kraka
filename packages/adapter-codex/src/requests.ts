import * as v from "valibot";
import {
  NativeSessionIdSchema,
  NativeRootTurnIdSchema,
  NativeItemIdSchema,
  NativeRequestIdSchema,
  type TodoReplyContent,
  type NativeRequestId,
} from "@kraka/protocol";
import type {
  AdapterCommand,
  AdapterEventPayload,
  ApprovalAuthority,
  RequestBody,
} from "@kraka/environment";

export type RpcId = number | string;
const base = {
  threadId: NativeSessionIdSchema,
  turnId: NativeRootTurnIdSchema,
  itemId: NativeItemIdSchema,
};
const decisions = ["accept", "acceptForSession", "decline", "cancel"] as const;
export const codexApprovalSchema = v.object({
  ...base,
  availableDecisions: v.optional(v.nullable(v.array(v.unknown()))),
  approvalId: v.optional(v.nullable(v.string())),
  reason: v.optional(v.unknown()),
  command: v.optional(v.unknown()),
  cwd: v.optional(v.unknown()),
  grantRoot: v.optional(v.unknown()),
});
const stated = (value: unknown) => (typeof value === "string" && value ? value : null);
export const codexQuestionSchema = v.object({
  ...base,
  isBlocking: v.optional(v.boolean(), true),
  questions: v.array(
    v.object({
      id: v.pipe(v.string(), v.nonEmpty()),
      question: v.pipe(v.string(), v.nonEmpty()),
      header: v.optional(v.unknown()),
      isSecret: v.boolean(),
      options: v.optional(
        v.nullable(v.array(v.object({ label: v.string(), description: v.optional(v.unknown()) }))),
      ),
    }),
  ),
});
export const callbackMethods = [
  "item/commandExecution/requestApproval",
  "item/fileChange/requestApproval",
  "item/tool/requestUserInput",
] as const;
const refusalText = "Kraka cannot show this request, so it declined it";
export const codexServerRequests = {
  "item/commandExecution/requestApproval": {
    result: { decision: "decline" },
    summary: "Codex asked to run a command that no open Kraka turn can show; Kraka declined it",
  },
  "item/fileChange/requestApproval": {
    result: { decision: "decline" },
    summary: "Codex asked to change files in a way no open Kraka turn can show; Kraka declined it",
  },
  "item/tool/requestUserInput": {
    result: { answers: {} },
    summary: "Codex asked a question that no open Kraka turn can show; Kraka sent no answers",
  },
  "mcpServer/elicitation/request": {
    result: { action: "decline", content: null },
    summary: "An MCP server asked for input that no open Kraka turn can show, so Kraka declined it",
  },
  "item/permissions/requestApproval": {
    result: { permissions: {}, scope: "turn" },
    summary: "Codex asked for extra sandbox permissions; Kraka granted none",
  },
  "item/tool/call": {
    result: { contentItems: [{ type: "inputText", text: refusalText }], success: false },
    summary: "Codex called a dynamic tool that no live turn owns; Kraka refused the call",
  },
  applyPatchApproval: {
    result: { decision: { denied: { rejection: refusalText } } },
    summary: "Codex sent a legacy patch approval; Kraka declined it",
  },
  execCommandApproval: {
    result: { decision: { denied: { rejection: refusalText } } },
    summary: "Codex sent a legacy command approval; Kraka declined it",
  },
  "account/chatgptAuthTokens/refresh": {
    error: { code: -32000, message: "Kraka does not hold ChatGPT tokens for Codex" },
    summary: "Codex asked Kraka to refresh ChatGPT tokens; Kraka does not hold them",
  },
  "attestation/generate": {
    error: { code: -32000, message: "Kraka does not provide client attestation" },
    summary: "Codex asked for a client attestation; Kraka does not provide one",
  },
} as const satisfies Record<
  string,
  { summary: string } & ({ result: object } | { error: { code: number; message: string } })
>;
export type CodexRefusal =
  | { method: string; summary: string; result: object }
  | { method: string; summary: string; error: { code: number; message: string } };
export function codexRefusal(method: string): CodexRefusal {
  const known = Object.hasOwn(codexServerRequests, method)
    ? codexServerRequests[method as keyof typeof codexServerRequests]
    : null;
  return known
    ? { method, ...known }
    : {
        method,
        summary: `Codex sent a request this adapter does not know (${method.slice(0, 80)}); Kraka refused it`,
        error: { code: -32601, message: "Method not supported by this client" },
      };
}
export const requestKey = (id: RpcId) =>
  v.parse(NativeRequestIdSchema, typeof id === "number" ? String(id) : "s:" + id);
export type Opened = Pick<
  Extract<AdapterEventPayload, { kind: "requestOpened" }>,
  "body" | "approval" | "recovery"
>;
const toolApprovalSchema = v.object({
  threadId: NativeSessionIdSchema,
  turnId: NativeRootTurnIdSchema,
  serverName: v.optional(v.nullable(v.string())),
  mode: v.literal("form"),
  message: v.string(),
  requestedSchema: v.object({ properties: v.optional(v.record(v.string(), v.unknown()), {}) }),
  _meta: v.object({
    codex_approval_kind: v.literal("mcp_tool_call"),
    callId: NativeItemIdSchema,
    tool_name: v.optional(v.nullable(v.string())),
    connector_name: v.optional(v.nullable(v.string())),
    subtitle: v.optional(v.nullable(v.string())),
  }),
});
const toolApprovalChoices = [
  { kind: "approval", choiceKey: "accept", decision: "allow", scope: "once" },
  { kind: "approval", choiceKey: "decline", decision: "deny", scope: "once" },
] as const;
function mcpToolApproval(raw: unknown, id: RpcId) {
  const parsed = v.safeParse(toolApprovalSchema, raw);
  if (!parsed.success || Object.keys(parsed.output.requestedSchema.properties).length) return null;
  const p = parsed.output;
  const tool = [p._meta.connector_name ?? p.serverName, p._meta.tool_name]
    .filter(Boolean)
    .join(" ");
  const opened: Opened = {
    body: {
      kind: "approval",
      tool: "other",
      detail: {
        title: p.message || null,
        command: tool || null,
        cwd: null,
        paths: [],
        reason: stated(p._meta.subtitle),
      },
      choices: toolApprovalChoices.map((c) => ({
        key: c.choiceKey,
        scope: c.scope,
        allowsEdit: false,
      })),
    },
    approval: { permission: "term.input", choices: [...toolApprovalChoices] },
    recovery: "liveOnly",
  };
  return {
    method: "callback" as const,
    threadId: p.threadId,
    turnId: p.turnId,
    itemId: p._meta.callId,
    id,
    requestId: requestKey(id),
    opened,
    nativeMethod: "mcpServer/elicitation/request",
  };
}
export function serverRequest(method: string, raw: unknown, id: RpcId) {
  if (method === "mcpServer/elicitation/request") return mcpToolApproval(raw, id);
  if (!callbackMethods.some((m) => m === method)) return null;
  const requestId = requestKey(id);
  if (method === callbackMethods[2]) {
    const p = v.parse(codexQuestionSchema, raw);
    const [first, ...rest] = p.questions;
    if (!first || new Set(p.questions.map((q) => q.id)).size !== p.questions.length)
      throw Error("Invalid question identifiers");
    const secret = p.questions.find((q) => q.isSecret);
    const question = (q: typeof first) => ({
      key: q.id,
      text: q.question,
      choices: q.options?.map((o) => o.label) ?? [],
      ...(typeof q.header === "string" && q.header ? { header: q.header } : {}),
      ...(q.options
        ? {
            options: q.options.map((o) => ({
              label: o.label,
              description: stated(o.description),
            })),
          }
        : {}),
    });
    const body: RequestBody = secret
      ? { kind: "secret", slot: secret.id, purpose: { kind: "toolOnce", tool: "requestUserInput" } }
      : { kind: "question", questions: [question(first), ...rest.map(question)] };
    const opened: Opened = {
      body,
      recovery: !secret && !p.isBlocking ? "messageFallback" : "liveOnly",
    };
    return { method: "callback" as const, ...p, id, requestId, opened, nativeMethod: method };
  }
  const p = v.parse(codexApprovalSchema, raw);
  const command = method === callbackMethods[0];
  const choices = decisions
    .filter((key) => p.availableDecisions == null || p.availableDecisions.includes(key))
    .map((choiceKey) => ({
      kind: "approval" as const,
      choiceKey,
      decision:
        choiceKey === "accept" || choiceKey === "acceptForSession"
          ? ("allow" as const)
          : ("deny" as const),
      scope: choiceKey === "acceptForSession" ? ("session" as const) : ("once" as const),
    }));
  const approval: ApprovalAuthority = {
    permission: command ? "term.input" : "workspace.change",
    choices,
  };
  const opened: Opened = {
    body: {
      kind: "approval",
      tool: command ? "command" : "file",
      detail: {
        title: null,
        command: command ? stated(p.command) : null,
        cwd: stated(p.cwd),
        paths: stated(p.grantRoot) ? [stated(p.grantRoot) ?? ""] : [],
        reason: stated(p.reason),
      },
      choices: choices.map((c) => ({ key: c.choiceKey, scope: c.scope, allowsEdit: false })),
    },
    approval,
    recovery: "liveOnly",
  };
  return { method: "callback" as const, ...p, id, requestId, opened, nativeMethod: method };
}
export function approvalWithItem(
  opened: Opened,
  item: { command?: string; cwd?: string; paths?: readonly string[] } | undefined,
): Opened {
  const body = opened.body;
  if (!item || body.kind !== "approval" || !body.detail) return opened;
  const detail = body.detail;
  return {
    ...opened,
    body: {
      ...body,
      detail: {
        ...detail,
        command: detail.command ?? (body.tool === "command" ? stated(item.command) : null),
        cwd: detail.cwd ?? stated(item.cwd),
        paths: [...new Set([...(item.paths ?? []), ...detail.paths])],
      },
    },
  };
}
export type Callback = NonNullable<ReturnType<typeof serverRequest>>;
export type AnswerDelivery = Extract<AdapterCommand, { kind: "deliverAnswer" }>;
function nativeAnswer(request: Callback, reply: TodoReplyContent | undefined) {
  if (
    reply?.kind === "approval" &&
    request.opened.approval?.choices.some((c) => Bun.deepEquals(c, reply))
  )
    return request.nativeMethod === "mcpServer/elicitation/request"
      ? reply.choiceKey === "accept"
        ? { action: "accept", content: {} }
        : { action: "decline", content: null }
      : { decision: reply.choiceKey };
  const body = request.opened.body;
  if (
    body.kind !== "question" ||
    reply?.kind !== "question" ||
    reply.answers.length !== body.questions.length
  )
    return null;
  const answers = new Map(reply.answers.map((a) => [a.questionKey, a.answer]));
  if (
    !body.questions.every((q) => {
      const a = answers.get(q.key);
      return a !== undefined && (!q.choices.length || q.choices.includes(a));
    })
  )
    return null;
  return { answers: Object.fromEntries([...answers].map(([k, a]) => [k, { answers: [a] }])) };
}
export class Callbacks {
  private readonly live = new Map<NativeRequestId, Callback>();
  private readonly seen = new Set<NativeRequestId>();
  open(request: Callback) {
    if (this.seen.has(request.requestId)) return false;
    this.seen.add(request.requestId);
    this.live.set(request.requestId, request);
    return true;
  }
  has(key: NativeRequestId) {
    return this.live.has(key);
  }
  known(key: NativeRequestId) {
    return this.seen.has(key);
  }
  refuse(key: NativeRequestId) {
    this.seen.add(key);
  }
  close(key: NativeRequestId) {
    return this.live.delete(key);
  }
  clear() {
    this.live.clear();
  }
  async replyToNative(
    delivery: AnswerDelivery,
    write: (id: RpcId, result: object) => Promise<void>,
  ) {
    const request = this.live.get(delivery.requestId);
    if (
      !request ||
      delivery.answer.attemptId !== delivery.attemptId ||
      delivery.answer.deliveryId !== delivery.deliveryId
    )
      return { kind: "rejected", reason: "requestExpired", message: null } as const;
    const result = nativeAnswer(request, delivery.reply);
    if (!result || delivery.answer.content.kind !== "message")
      return { kind: "rejected", reason: "unsupported", message: null } as const;
    this.close(delivery.requestId);
    await write(request.id, result);
    return { kind: "ok", value: { kind: "written", deliveryId: delivery.deliveryId } } as const;
  }
}

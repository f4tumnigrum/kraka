import * as v from "valibot";
import { NativeSessionIdSchema, NativeRootTurnIdSchema, NativeItemIdSchema } from "@kraka/protocol";
import { nonnegative, normalizedTokens, optionalField, unixSeconds } from "./native-numbers";
import { requestKey, type Callback } from "./requests";
import type { AdapterJsonValue, RoundEnd } from "@kraka/environment";

export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Malformed Codex object");
  return value as Record<string, unknown>;
}
export function string(value: unknown) {
  if (typeof value !== "string") throw new Error("Malformed Codex string");
  return value;
}
export class NativeError extends Error {
  constructor(
    readonly reason:
      | "notAuthenticated"
      | "usageLimited"
      | "operationRejected"
      | "unsafeToRetry"
      | "invalidState"
      | "unsupported",
    message: string,
    readonly code: number | null = null,
    readonly resetAt: number | null = null,
  ) {
    super(message);
  }
}
export function failure(raw: unknown, secrets: readonly string[]) {
  const err = object(raw);
  const data = err.data && typeof err.data === "object" ? object(err.data) : err;
  const info = data.codexErrorInfo;
  const code =
    typeof info === "string"
      ? info
      : info && typeof info === "object"
        ? Object.keys(info)[0]
        : null;
  let message = typeof err.message === "string" ? err.message : "Codex rejected the request";
  for (const secret of secrets) if (secret) message = message.replaceAll(secret, "[redacted]");
  message = message
    .replace(
      /(?:Bearer\s+\S+|\b(?:sk-|ghp_)[\w-]+|(?:api[_-]?key|token|password)\s*[=:]\s*[^\s,;]+)/gi,
      "[redacted]",
    )
    .replace(/(?:[A-Za-z]:[\\/]|(?:^|\s)\/)[^\s,;]+/g, " [path]")
    .slice(0, 512);
  return new NativeError(
    code === "unauthorized"
      ? "notAuthenticated"
      : code === "usageLimitExceeded"
        ? "usageLimited"
        : "operationRejected",
    message,
    typeof err.code === "number" ? err.code : null,
    code === "usageLimitExceeded" ? unixSeconds(data.resetsAt) : null,
  );
}
export const codexTurnSchema = v.object({
  id: NativeRootTurnIdSchema,
  rootTurnId: v.optional(v.nullable(NativeRootTurnIdSchema)),
  startedAt: v.optional(v.unknown()),
  completedAt: v.optional(v.unknown()),
  status: v.string(),
  error: v.optional(v.unknown()),
});
export function parseTurn(value: unknown, secrets: readonly string[]) {
  const turn = v.parse(codexTurnSchema, value);
  let outcome: RoundEnd = {
    reason:
      turn.status === "completed"
        ? "completed"
        : turn.status === "interrupted"
          ? "stopped"
          : "unknown",
    nativeReason: turn.status,
  };
  if (turn.status === "failed") {
    const err = failure(turn.error ?? {}, secrets);
    const detail =
      err.reason === "notAuthenticated"
        ? ({ kind: "authentication", message: err.message } as const)
        : err.reason === "usageLimited"
          ? ({ kind: "usageLimit", resetAt: err.resetAt } as const)
          : ({ kind: "operationRejected", message: err.message } as const);
    outcome = { reason: "failed", failure: detail, nativeReason: err.message };
  }
  return { ...turn, outcome };
}
const address = { threadId: NativeSessionIdSchema, turnId: NativeRootTurnIdSchema };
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
const targeted = v.object(address);
export const codexItemSchema = v.variant("type", [
  v.object({
    type: v.literal("commandExecution"),
    id: NativeItemIdSchema,
    command: v.string(),
    cwd: v.optional(v.string()),
    status: v.optional(v.string()),
    truncated: v.optional(v.boolean()),
    aggregatedOutput: v.nullish(v.string(), null),
    exitCode: v.nullish(v.pipe(v.number(), v.integer()), null),
    durationMs: v.optional(v.nullable(v.number())),
  }),
  v.object({
    type: v.literal("fileChange"),
    id: NativeItemIdSchema,
    changes: v.array(
      v.object({
        path: v.string(),
        kind: v.variant("type", [
          v.object({ type: v.literal("add") }),
          v.object({ type: v.literal("delete") }),
          v.object({
            type: v.literal("update"),
            move_path: v.optional(v.nullable(v.string())),
            movePath: v.optional(v.nullable(v.string())),
          }),
        ]),
        diff: v.string(),
      }),
    ),
    status: v.optional(v.nullable(v.string())),
  }),
  v.object({
    type: v.literal("mcpToolCall"),
    id: NativeItemIdSchema,
    server: v.optional(v.nullable(v.string())),
    tool: v.optional(v.nullable(v.string())),
    status: v.optional(v.nullable(v.string())),
    arguments: v.optional(json),
    result: v.optional(json),
    error: v.optional(json),
    durationMs: v.optional(v.nullable(v.number())),
  }),
  v.object({
    type: v.literal("webSearch"),
    id: NativeItemIdSchema,
    query: v.optional(v.nullable(v.string())),
    action: v.optional(json),
    results: v.optional(v.nullable(v.array(json))),
  }),
  v.object({ type: v.literal("agentMessage"), id: NativeItemIdSchema, text: v.string() }),
  v.object({
    type: v.literal("userMessage"),
    id: NativeItemIdSchema,
    clientId: v.optional(v.nullable(v.string())),
  }),
  v.object({
    type: v.literal("reasoning"),
    id: NativeItemIdSchema,
    summary: v.optional(v.nullable(v.array(v.string()))),
    content: v.optional(v.nullable(v.array(v.string()))),
  }),
  v.object({
    type: v.literal("collabAgentToolCall"),
    id: NativeItemIdSchema,
    tool: v.string(),
    status: v.optional(v.nullable(v.string())),
    receiverThreadIds: v.optional(v.nullable(v.array(NativeSessionIdSchema))),
  }),
  v.object({
    type: v.literal("subAgentActivity"),
    id: NativeItemIdSchema,
    agentThreadId: NativeSessionIdSchema,
    agentPath: v.optional(v.nullable(v.string())),
    kind: v.optional(v.nullable(v.string())),
  }),
  v.object({
    type: v.literal("contextCompaction"),
    id: NativeItemIdSchema,
    summary: v.optional(v.nullable(v.string())),
    firstKeptEntryId: v.optional(v.nullable(v.string())),
  }),
]);
export const codexNoticeMethods = [
  "thread/tokenUsage/updated",
  "model/rerouted",
  "thread/compacted",
  "serverRequest/resolved",
  "turn/started",
  "turn/completed",
  "turn/plan/updated",
  "item/reasoning/summaryPartAdded",
  "item/agentMessage/delta",
  "item/commandExecution/outputDelta",
  "item/reasoning/summaryTextDelta",
  "item/reasoning/textDelta",
  "item/started",
  "item/completed",
] as const;
export function notification(method: string, raw: unknown, secrets: readonly string[]) {
  if (method === "thread/tokenUsage/updated") {
    const p = v.parse(
      v.object({
        ...address,
        tokenUsage: v.object({
          last: v.unknown(),
          total: v.unknown(),
          modelContextWindow: optionalField,
        }),
      }),
      raw,
    );
    return {
      method,
      threadId: p.threadId,
      turnId: p.turnId,
      last: normalizedTokens(p.tokenUsage.last),
      total: normalizedTokens(p.tokenUsage.total),
      window: nonnegative(p.tokenUsage.modelContextWindow),
    } as const;
  }
  if (method === "model/rerouted") {
    const p = v.parse(v.object({ ...address, fromModel: v.string(), toModel: v.string() }), raw);
    return { method, ...p } as const;
  }
  if (method === "thread/compacted") {
    const p = v.parse(v.object(address), raw);
    return { method, ...p } as const;
  }
  if (method === "serverRequest/resolved") {
    const p = v.parse(
      v.object({
        threadId: NativeSessionIdSchema,
        requestId: v.union([v.string(), v.pipe(v.number(), v.safeInteger())]),
      }),
      raw,
    );
    return { method, threadId: p.threadId, requestId: requestKey(p.requestId) } as const;
  }
  if (method === "turn/started" || method === "turn/completed") {
    const p = object(raw);
    return {
      method,
      threadId: v.parse(NativeSessionIdSchema, p.threadId),
      turn: parseTurn(p.turn, secrets),
    } as const;
  }
  if (method === "turn/plan/updated") {
    const p = v.parse(
      v.object({
        ...address,
        explanation: v.optional(v.nullable(v.string())),
        plan: v.array(v.object({ step: v.string(), status: v.string() })),
      }),
      raw,
    );
    return { method, ...p } as const;
  }
  if (method === "item/reasoning/summaryPartAdded") {
    const p = v.parse(
      v.object({
        ...address,
        itemId: NativeItemIdSchema,
        summaryIndex: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
      }),
      raw,
    );
    return { method, ...p } as const;
  }
  if (
    method === "item/agentMessage/delta" ||
    method === "item/commandExecution/outputDelta" ||
    method === "item/reasoning/summaryTextDelta" ||
    method === "item/reasoning/textDelta"
  ) {
    const p = v.parse(v.object({ ...address, itemId: NativeItemIdSchema, delta: v.string() }), raw);
    return { method, ...p } as const;
  }
  if (method === "item/started" || method === "item/completed") {
    const p = object(raw);
    const type = string(object(p.item).type);
    if (!codexItemSchema.options.some((option) => option.entries.type.literal === type))
      return null;
    return { method, ...v.parse(targeted, p), item: v.parse(codexItemSchema, p.item) } as const;
  }
  return null;
}
export type CodexNativeFrame = NonNullable<ReturnType<typeof notification>> | Callback;

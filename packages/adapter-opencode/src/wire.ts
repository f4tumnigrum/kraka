import * as v from "valibot";
import { NativeItemIdSchema, NativeSessionIdSchema } from "@kraka/protocol";
import type { AdapterJsonValue } from "@kraka/environment";
import type { OpenCodeEvent, OpenCodeHistoryRow, OpenCodeReceipt } from "./native";

const id = v.pipe(v.string(), v.minLength(1));
const count = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const location = v.object({ directory: v.string() });
const rules = v.array(v.object({ action: v.string(), resource: v.string(), effect: v.string() }));
export const sessionInfo = v.object({
  data: v.object({
    id: NativeSessionIdSchema,
    location,
    permissions: rules,
    projectID: v.optional(v.string()),
    parentID: v.optional(v.string()),
    time: v.optional(v.object({ created: v.optional(count) })),
    model: v.optional(v.object({ id: v.string(), variant: v.nullable(v.string()) })),
    revert: v.optional(v.nullable(v.object({ messageID: v.string() }))),
  }),
});
const file = v.object({ uri: v.string(), mime: v.optional(v.string()) });
const receiptSchema = v.object({
  id: NativeItemIdSchema,
  sessionID: NativeSessionIdSchema,
  type: v.literal("user"),
  delivery: v.picklist(["steer", "queue"]),
  payload: v.strictObject({
    text: v.string(),
    files: v.optional(v.array(file)),
    agents: v.optional(v.array(v.unknown())),
    skills: v.optional(v.array(v.unknown())),
  }),
});
export const nativeReceipt = (raw: unknown): OpenCodeReceipt | null => {
  const parsed = v.safeParse(receiptSchema, raw);
  return parsed.success ? parsed.output : null;
};
export const compactionReceipt = v.object({
  data: v.object({
    id,
    sessionID: NativeSessionIdSchema,
    type: v.literal("compaction"),
  }),
});
export const envelope = v.looseObject({
  id,
  type: id,
  data: v.record(v.string(), v.unknown()),
  created: v.optional(count),
  durable: v.optional(v.looseObject({ aggregateID: id })),
  location: v.optional(location),
});
export const json: v.GenericSchema<AdapterJsonValue> = v.lazy(() =>
  v.union([
    v.null(),
    v.boolean(),
    v.number(),
    v.string(),
    v.array(json),
    v.record(v.string(), json),
  ]),
);
const tokens = v.object({
  input: v.optional(count),
  output: v.optional(count),
  reasoning: v.optional(count),
  cache: v.optional(v.object({ read: v.optional(count), write: v.optional(count) })),
});
const eventFields = v.looseObject({
  sessionID: NativeSessionIdSchema,
  inboxID: v.optional(id),
  inputID: v.optional(id),
  requestID: v.optional(id),
  assistantMessageID: v.optional(NativeItemIdSchema),
  ordinal: v.optional(count),
  delta: v.optional(v.string()),
  text: v.optional(v.string()),
  reason: v.optional(v.string()),
  reply: v.optional(v.string()),
  name: v.optional(v.string()),
  id: v.optional(NativeItemIdSchema),
  input: v.optional(json),
  output: v.optional(json),
  content: v.optional(json),
  metadata: v.optional(v.record(v.string(), json)),
  action: v.optional(v.string()),
  resources: v.optional(v.array(v.string())),
  save: v.optional(v.array(v.string())),
  source: v.optional(
    v.object({
      type: v.string(),
      messageID: v.optional(NativeItemIdSchema),
      id: v.optional(v.string()),
    }),
  ),
  questions: v.optional(
    v.array(v.object({ key: id, text: v.string(), options: v.optional(v.array(v.string())) })),
  ),
  error: v.optional(
    v.object({
      type: v.string(),
      message: v.optional(v.string()),
      retryAfterMs: v.optional(count),
    }),
  ),
  tokens: v.optional(tokens),
  cost: v.optional(v.number()),
  files: v.optional(v.array(v.string())),
});
export function sessionEvent(frame: v.InferOutput<typeof envelope>): OpenCodeEvent | null {
  const parsed = v.safeParse(eventFields, frame.data);
  if (!parsed.success) return null;
  const { id, type, created, durable, location } = frame;
  return { id, type, created, durable, location, data: parsed.output };
}
// Only projected records from the session's native history may supply a relationship.
// User-provided metadata and prompt content are never interpreted as links.
const projection = v.object({
  id: NativeItemIdSchema,
  type: v.string(),
  parentID: v.optional(NativeItemIdSchema),
  sourceEventID: v.optional(id),
  sourceID: v.optional(id),
  executionID: v.optional(id),
  version: v.optional(count),
  text: v.optional(v.string()),
  summary: v.optional(v.string()),
  firstKeptID: v.optional(v.string()),
  reason: v.optional(v.string()),
  outcome: v.optional(v.string()),
  parts: v.optional(
    v.array(
      v.object({
        type: v.string(),
        ordinal: count,
        text: v.string(),
        final: v.optional(v.boolean()),
      }),
    ),
  ),
  time: v.optional(v.object({ created: v.optional(count), completed: v.optional(count) })),
});
export function historyRow(raw: unknown): OpenCodeHistoryRow | null {
  const parsed = v.safeParse(projection, raw);
  return parsed.success ? parsed.output : null;
}
export const page = v.object({
  data: v.array(v.unknown()),
  cursor: v.object({ next: v.optional(v.string()) }),
});
export const pendingPermission = v.object({
  id,
  sessionID: NativeSessionIdSchema,
  action: v.string(),
  resources: v.optional(v.array(v.string()), []),
  save: v.optional(v.array(v.string())),
  source: v.optional(
    v.object({
      type: v.string(),
      messageID: v.optional(NativeItemIdSchema),
      id: v.optional(v.string()),
    }),
  ),
});
export const pendingForm = v.object({
  id,
  sessionID: NativeSessionIdSchema,
  questions: v.array(
    v.object({ key: id, text: v.string(), options: v.optional(v.array(v.string())) }),
  ),
  source: v.optional(
    v.object({
      type: v.string(),
      messageID: v.optional(NativeItemIdSchema),
      id: v.optional(v.string()),
    }),
  ),
});
export const modelList = v.object({
  data: v.array(
    v.object({
      id,
      name: v.optional(v.string()),
      enabled: v.optional(v.boolean(), true),
      status: v.optional(v.string()),
      variants: v.optional(v.array(v.object({ id })), []),
      limit: v.optional(v.object({ context: v.optional(count) })),
    }),
  ),
});
export const diffList = v.object({
  data: v.array(
    v.object({
      path: v.string(),
      status: v.picklist(["added", "modified", "deleted", "renamed"]),
      destination: v.optional(v.string()),
      patch: v.optional(v.string()),
    }),
  ),
});
export async function* readSse(stream: ReadableStream<Uint8Array>) {
  let buffer = "",
    data: string[] = [],
    name = "message";
  const decoder = new TextDecoder();
  for await (const bytes of stream) {
    buffer += decoder.decode(bytes, { stream: true });
    for (;;) {
      const end = buffer.indexOf("\n");
      if (end < 0) break;
      const line = buffer.slice(0, end).replace(/\r$/, "");
      buffer = buffer.slice(end + 1);
      if (line === "") {
        if (name === "message" && data.length) yield v.parse(envelope, JSON.parse(data.join("\n")));
        data = [];
        name = "message";
        continue;
      }
      const colon = line.indexOf(":");
      const field = colon < 0 ? line : line.slice(0, colon),
        value = colon < 0 ? "" : line.slice(colon + 1).replace(/^ /, "");
      if (field === "event") name = value || "message";
      if (field === "data") data.push(value);
    }
  }
}

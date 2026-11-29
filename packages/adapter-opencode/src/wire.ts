import * as v from "valibot";
import { NativeItemIdSchema, NativeRootTurnIdSchema, NativeSessionIdSchema } from "@kraka/protocol";
import type { AdapterJsonValue } from "@kraka/environment";
import type { OpenCodeEvent, OpenCodeReceipt } from "./native";

const id = v.pipe(v.string(), v.minLength(1));
const count = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
export const location = v.object({ directory: v.string() });
export const rules = v.array(
  v.object({ action: v.string(), resource: v.string(), effect: v.string() }),
);
export const sessionInfo = v.object({
  data: v.object({ id: NativeSessionIdSchema, location, permissions: rules }),
});
export const created = v.object({ time: v.object({ created: count }) });
export const receiptSchema = v.object({
  id: NativeItemIdSchema,
  sessionID: NativeSessionIdSchema,
  type: v.literal("user"),
  delivery: v.literal("steer"),
  payload: v.strictObject({
    text: v.string(),
    files: v.optional(v.array(v.unknown())),
    agents: v.optional(v.array(v.unknown())),
    skills: v.optional(v.array(v.unknown())),
  }),
});
export const nativeReceipt = (raw: unknown): OpenCodeReceipt | null => {
  const parsed = v.safeParse(receiptSchema, raw);
  return parsed.success ? parsed.output : null;
};
export const envelope = v.looseObject({
  id,
  type: id,
  data: v.record(v.string(), v.unknown()),
  created: v.optional(count),
  durable: v.optional(v.looseObject({ aggregateID: id })),
  location: v.optional(location),
});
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
const eventFields = v.looseObject({
  sessionID: NativeSessionIdSchema,
  inboxID: v.optional(id),
  assistantMessageID: v.optional(NativeItemIdSchema),
  ordinal: v.optional(count),
  delta: v.optional(v.string()),
  text: v.optional(v.string()),
  reason: v.optional(v.string()),
  id: v.optional(NativeItemIdSchema),
  input: v.optional(json),
  output: v.optional(json),
});
export function sessionEvent(frame: v.InferOutput<typeof envelope>): OpenCodeEvent | null {
  const parsed = v.safeParse(eventFields, frame.data);
  return parsed.success ? { ...frame, data: parsed.output } : null;
}
// Only projected records from the session's native history may supply a relationship.
// User-provided metadata and prompt content are never interpreted as links.
export const projection = v.object({
  id: NativeItemIdSchema,
  type: v.picklist(["assistant", "idle"]),
  parentID: NativeItemIdSchema,
  sourceEventID: v.optional(id),
  sourceID: v.optional(id),
  executionID: v.optional(NativeRootTurnIdSchema),
});
export const page = v.object({
  data: v.array(v.unknown()),
  cursor: v.object({ next: v.optional(v.string()) }),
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

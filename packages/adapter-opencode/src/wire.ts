import * as v from "valibot";
import { NativeItemIdSchema, NativeSessionIdSchema, type NativeSessionId } from "@kraka/protocol";
import type { AdapterJsonValue } from "@kraka/environment";
import type { OpenCodeEvent, OpenCodeHistoryRow, OpenCodeReceipt } from "./native";

const id = v.pipe(v.string(), v.minLength(1));
const count = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const location = v.object({ directory: v.string() });
const rules = v.array(v.object({ action: v.string(), resource: v.string(), effect: v.string() }));
const legacyQuestion = v.object({
  key: id,
  text: v.string(),
  options: v.optional(v.array(v.string())),
});
const formField = v.looseObject({
  key: id,
  type: v.string(),
  title: v.optional(v.string()),
  description: v.optional(v.string()),
  custom: v.optional(v.boolean()),
  options: v.optional(
    v.array(
      v.object({
        value: v.string(),
        label: v.optional(v.string()),
        description: v.optional(v.string()),
      }),
    ),
  ),
});
const formInfo = v.looseObject({
  id,
  sessionID: NativeSessionIdSchema,
  title: v.optional(v.string()),
  metadata: v.optional(
    v.looseObject({
      tool: v.optional(v.object({ messageID: v.optional(NativeItemIdSchema), id: v.optional(id) })),
    }),
  ),
  fields: v.array(formField),
});
export type OpenCodeQuestion = NonNullable<OpenCodeEvent["data"]["questions"]>[number];
function formQuestions(fields: v.InferOutput<typeof formField>[]): OpenCodeQuestion[] | null {
  const questions: OpenCodeQuestion[] = [];
  for (const field of fields) {
    if (field.type !== "string") return null;
    const text = field.description ?? field.title;
    if (!text) return null;
    questions.push({
      key: field.key,
      text,
      ...(field.title !== undefined && field.description !== undefined && { header: field.title }),
      custom: field.custom ?? !field.options?.length,
      ...(field.options && {
        options: field.options.map((option) => ({
          value: option.value,
          label: option.label ?? option.value,
          description: option.description ?? null,
        })),
      }),
    });
  }
  return questions;
}
export type PendingForm = {
  id: string;
  sessionID: NativeSessionId;
  questions: OpenCodeQuestion[];
  source?: OpenCodeEvent["data"]["source"];
};
export function nativeForm(raw: unknown): PendingForm | null {
  const form = v.safeParse(formInfo, raw);
  if (form.success) {
    const questions = formQuestions(form.output.fields);
    const tool = form.output.metadata?.tool;
    return {
      id: form.output.id,
      sessionID: form.output.sessionID,
      questions: questions ?? [],
      ...(tool?.messageID && {
        source: { type: "tool", messageID: tool.messageID, ...(tool.id && { id: tool.id }) },
      }),
    };
  }
  const legacy = v.safeParse(
    v.object({
      id,
      sessionID: NativeSessionIdSchema,
      questions: v.array(legacyQuestion),
      source: v.optional(
        v.object({
          type: v.string(),
          messageID: v.optional(NativeItemIdSchema),
          id: v.optional(v.string()),
        }),
      ),
    }),
    raw,
  );
  if (!legacy.success) return null;
  return {
    ...legacy.output,
    questions: legacy.output.questions.map((q) => ({
      key: q.key,
      text: q.text,
      custom: !q.options?.length,
      ...(q.options && {
        options: q.options.map((label) => ({ value: label, label, description: null })),
      }),
    })),
  };
}

export const sessionInfo = v.object({
  data: v.object({
    id: NativeSessionIdSchema,
    location,
    permissions: v.optional(rules, []),
    projectID: v.optional(v.string()),
    parentID: v.optional(v.string()),
    time: v.optional(v.object({ created: v.optional(count) })),
    model: v.optional(
      v.object({
        id: v.string(),
        providerID: v.optional(v.string()),
        variant: v.nullish(v.string()),
      }),
    ),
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
export function modelRef(model: {
  id: string;
  providerID?: string | undefined;
  variant?: string | null | undefined;
}) {
  return {
    id: model.providerID ? model.providerID + "/" + model.id : model.id,
    variant: model.variant && model.variant !== "default" ? model.variant : null,
  };
}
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
  error: v.optional(
    v.looseObject({
      type: v.string(),
      message: v.optional(v.string()),
      status: v.optional(v.number()),
      retryAfterMs: v.optional(count),
    }),
  ),
  tokens: v.optional(tokens),
  cost: v.optional(v.number()),
  files: v.optional(v.array(v.string())),
});
export function sessionEvent(frame: v.InferOutput<typeof envelope>): OpenCodeEvent | null {
  const { id, type, created, durable, location } = frame;
  if (type === "form.created") {
    const form = nativeForm(frame.data.form ?? frame.data);
    if (!form) return null;
    return { id, type, created, durable, location, data: { ...form, id: form.id as never } };
  }
  const parsed = v.safeParse(eventFields, frame.data);
  if (!parsed.success) return null;
  return { id, type, created, durable, location, data: parsed.output };
}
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
  error: v.optional(
    v.looseObject({
      type: v.string(),
      message: v.optional(v.string()),
      retryAfterMs: v.optional(count),
    }),
  ),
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
  content: v.optional(v.array(v.looseObject({ type: v.string(), text: v.optional(v.string()) }))),
  time: v.optional(v.object({ created: v.optional(count), completed: v.optional(count) })),
});
export function historyRow(raw: unknown): OpenCodeHistoryRow | null {
  const parsed = v.safeParse(projection, raw);
  if (!parsed.success) return null;
  const { content, ...row } = parsed.output;
  if (row.parts || !content) return row;
  const counters = { text: 0, reasoning: 0 };
  const parts = content.flatMap((part) => {
    if ((part.type !== "text" && part.type !== "reasoning") || part.text === undefined) return [];
    return [{ type: part.type, ordinal: counters[part.type]++, text: part.text }];
  });
  return { ...row, parts };
}
export function linkRows(raw: readonly unknown[]) {
  const rows = raw.flatMap((value) => {
    const row = historyRow(value);
    return row ? [row] : [];
  });
  if (rows.some((row) => row.parentID || row.executionID)) return rows;
  const ordered = [...rows].sort(
    (a, b) => (a.time?.created ?? 0) - (b.time?.created ?? 0) || (a.id < b.id ? -1 : 1),
  );
  let execution: OpenCodeHistoryRow["id"] | null = null;
  return ordered.map((row) => {
    if (row.type === "user" && execution === null) {
      execution = row.id;
      return { ...row, executionID: row.id };
    }
    if (execution === null || row.type === "user") return row;
    const linked = { ...row, parentID: execution, executionID: execution };
    if (row.type !== "idle") return linked;
    execution = null;
    return {
      ...linked,
      time: { ...row.time, completed: row.time?.completed ?? row.time?.created },
    };
  });
}
export const page = v.object({
  data: v.array(v.unknown()),
  cursor: v.object({ next: v.nullish(v.string()) }),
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
export const modelList = v.object({
  data: v.array(
    v.object({
      id,
      name: v.optional(v.string()),
      enabled: v.optional(v.boolean(), true),
      status: v.optional(v.string()),
      providerID: v.optional(v.string()),
      variants: v.optional(v.array(v.object({ id })), []),
      limit: v.optional(v.object({ context: v.optional(count), output: v.optional(count) })),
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

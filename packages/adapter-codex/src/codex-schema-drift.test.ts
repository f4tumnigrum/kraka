import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as v from "valibot";
import { modelPageSchema } from "./discovery";
import { codexItemSchema, codexNoticeMethods, codexTurnSchema } from "./native";
import { codexApprovalSchema, codexQuestionSchema, codexServerRequests } from "./requests";

const legacy = {
  "thread/rollback": "used only when a Codex older than thread/revert is installed",
  "item commandExecution.truncated":
    "older Codex marked truncated output; absent now means not truncated",
  "item contextCompaction.summary":
    "older Codex reported a compaction summary; absent now means none",
  "item contextCompaction.firstKeptEntryId": "older Codex reported the first kept entry",
  "CommandExecutionRequestApprovalParams.availableDecisions":
    "older Codex narrowed the choices; absent now means every decision",
} as const;
const isLegacy = (key: string) => Object.hasOwn(legacy, key);
type Shape = {
  type?: string | string[];
  enum?: unknown[];
  const?: unknown;
  ref?: string;
  oneOf?: Shape[];
  properties?: Record<string, Shape | boolean>;
  required?: string[];
  items?: Shape | boolean;
};
const extract = JSON.parse(
  readFileSync(
    join(import.meta.dir, "../../../fixtures/executors/codex/app-server-schema.json"),
    "utf8",
  ),
) as {
  release: string;
  clientRequests: string[];
  serverRequests: string[];
  serverNotifications: string[];
  definitions: Record<string, Shape>;
  model: Shape;
  config: Record<string, Shape | null>;
};
const definition = (name: string) => {
  const found = extract.definitions[name];
  if (!found) throw Error(`The ${extract.release} schema has no ${name}`);
  return found;
};
const resolve = (shape: Shape | boolean | undefined): Shape =>
  typeof shape === "object" && shape.ref
    ? resolve(definition(shape.ref))
    : ((shape as Shape) ?? {});
type Schema = { type: string; entries?: Record<string, Schema>; wrapped?: Schema; item?: Schema };
function unwrap(schema: Schema) {
  let optional = false,
    current = schema;
  while (current.wrapped) {
    if (current.type !== "nullable") optional = true;
    current = current.wrapped;
  }
  return { optional, schema: current };
}
function compare(
  label: string,
  adapter: Schema,
  native: Shape,
  aliases: Record<string, string[]> = {},
): string[] {
  const problems: string[] = [];
  const properties = native.properties ?? {};
  const required = new Set(native.required ?? []);
  for (const [key, field] of Object.entries(adapter.entries ?? {})) {
    const names = aliases[key] ?? [key];
    const present = names.find((name) => name in properties);
    if (!present) {
      if (!unwrap(field).optional || !isLegacy(`${label}.${key}`))
        problems.push(`${label}.${key} is not in the schema`);
      continue;
    }
    if (!unwrap(field).optional && !required.has(present))
      problems.push(`${label}.${key} is required here but optional in the schema`);
  }
  return problems;
}
const itemVariants = Object.fromEntries(
  (resolve(definition("ThreadItem")).oneOf ?? []).map((variant) => [
    String(resolve(variant.properties?.type as Shape).enum?.[0]),
    variant,
  ]),
);

test("Every server request in the release schema has a deliberate answer", () => {
  expect(Object.keys(codexServerRequests).sort()).toEqual([...extract.serverRequests].sort());
}, 5000);

test("Every notification and client request the adapter uses exists in the release schema", () => {
  expect(codexNoticeMethods.filter((m) => !extract.serverNotifications.includes(m))).toEqual([]);
  const sources = readdirSync(import.meta.dir)
    .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"))
    .map((file) => readFileSync(join(import.meta.dir, file), "utf8"))
    .join("\n");
  const sent = new Set(
    [...sources.matchAll(/\b(?:request|reply)\(\s*"([a-zA-Z]+\/[a-zA-Z/]+)"/g)].map(
      (m) => m[1] ?? "",
    ),
  );
  for (const method of sources.matchAll(/"(thread\/(?:start|resume))"/g)) sent.add(method[1] ?? "");
  expect(
    [...sent].filter((m) => !extract.clientRequests.includes(m) && !isLegacy(m)).sort(),
  ).toEqual([]);
  expect(sent.size).toBeGreaterThan(15);
}, 5000);

test("Every item field the adapter reads has the same name and presence in the release schema", () => {
  const problems: string[] = [];
  for (const option of codexItemSchema.options) {
    const type = option.entries.type.literal;
    const native = itemVariants[type];
    if (!native) {
      problems.push(`item type ${type} is not in the schema`);
      continue;
    }
    problems.push(...compare(`item ${type}`, option as unknown as Schema, native));
  }
  const fileChange = codexItemSchema.options.find((o) => o.entries.type.literal === "fileChange");
  const change = unwrap(
    ((fileChange?.entries ?? {}) as unknown as Record<string, Schema>).changes ?? {
      type: "missing",
    },
  ).schema.item as Schema;
  problems.push(...compare("FileUpdateChange", change, resolve(definition("FileUpdateChange"))));
  const update = (resolve(definition("PatchChangeKind")).oneOf ?? []).find(
    (k) => resolve(k.properties?.type as Shape).enum?.[0] === "update",
  );
  const moves = Object.keys(update?.properties ?? {}).filter((k) => /move/i.test(k));
  expect(moves.length).toBe(1);
  const kinds = unwrap(change.entries?.kind ?? { type: "missing" }).schema as unknown as {
    options: { entries: Record<string, Schema> & { type: { literal: string } } }[];
  };
  const readUpdate = kinds.options.find((o) => o.entries.type.literal === "update");
  expect(Object.keys(readUpdate?.entries ?? {})).toContain(moves[0] ?? "");
  problems.push(
    ...compare("Turn", codexTurnSchema as unknown as Schema, resolve(definition("Turn"))),
  );
  expect(problems).toEqual([]);
}, 5000);

test("Statuses, token counters, plans, approvals, models and compaction settings match the release schema", () => {
  expect(resolve(definition("TurnStatus")).enum?.sort()).toEqual(
    ["completed", "failed", "inProgress", "interrupted"].sort(),
  );
  expect(resolve(definition("TurnPlanStepStatus")).enum?.sort()).toEqual(
    ["completed", "inProgress", "pending"].sort(),
  );
  expect(Object.keys(resolve(definition("TokenUsageBreakdown")).properties ?? {}).sort()).toEqual(
    [
      "cacheWriteInputTokens",
      "cachedInputTokens",
      "inputTokens",
      "outputTokens",
      "reasoningOutputTokens",
      "totalTokens",
    ].sort(),
  );
  expect(resolve(definition("ThreadTokenUsage")).properties).toHaveProperty("modelContextWindow");
  const approvals = [
    "CommandExecutionRequestApprovalParams",
    "FileChangeRequestApprovalParams",
  ].map((name) => resolve(definition(name)));
  const approvalFields = new Set(approvals.flatMap((a) => Object.keys(a.properties ?? {})));
  expect(
    Object.keys(codexApprovalSchema.entries).filter(
      (key) =>
        !approvalFields.has(key) && !isLegacy(`CommandExecutionRequestApprovalParams.${key}`),
    ),
  ).toEqual([]);
  const question = resolve(definition("ToolRequestUserInputParams"));
  expect(
    compare("ToolRequestUserInputParams", codexQuestionSchema as unknown as Schema, question, {
      isBlocking: ["isBlocking"],
    }),
  ).toEqual([]);
  const model = unwrap(
    (modelPageSchema.entries.data as unknown as Schema).wrapped ??
      (modelPageSchema.entries.data as unknown as Schema),
  ).schema.item as Schema;
  expect(
    compare("Model", model, resolve(extract.model), {
      serviceTiers: ["serviceTiers"],
      supportedServiceTiers: ["supportedServiceTiers", "serviceTiers"],
      unavailableReason: ["unavailableReason", "availabilityNux"],
    }),
  ).toEqual([]);
  for (const key of ["model_auto_compact_token_limit", "model_auto_compact_token_limit_scope"])
    expect(extract.config[key]).not.toBeNull();
}, 5000);

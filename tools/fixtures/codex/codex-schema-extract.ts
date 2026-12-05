import { join } from "node:path";
import * as v from "valibot";

const node = v.record(v.string(), v.unknown());
type Node = v.InferOutput<typeof node>;
const asNode = (raw: unknown): Node => v.parse(node, raw);

const extractedDefinitions = [
  "ThreadItem",
  "Turn",
  "TurnError",
  "ThreadTokenUsage",
  "TokenUsageBreakdown",
  "FileUpdateChange",
  "PatchChangeKind",
  "WebSearchAction",
  "TurnPlanStep",
  "TurnStatus",
  "TurnPlanStepStatus",
  "CommandExecutionRequestApprovalParams",
  "FileChangeRequestApprovalParams",
  "ToolRequestUserInputParams",
  "ToolRequestUserInputQuestion",
  "ToolRequestUserInputOption",
  "DynamicToolCallParams",
] as const;

function methods(schema: Node) {
  return v
    .parse(v.array(node), schema.oneOf)
    .flatMap((entry) => {
      const method = asNode(asNode(entry.properties).method);
      const values = Array.isArray(method.enum) ? method.enum : [method.const];
      const params = asNode(entry.properties).params;
      const ref =
        params && typeof params === "object" && "$ref" in params ? String(params.$ref) : null;
      return values.map((name) => [String(name), ref?.replace("#/definitions/", "") ?? null]);
    })
    .sort(([a], [b]) => String(a).localeCompare(String(b)));
}
function shape(raw: unknown): unknown {
  const n = asNode(raw);
  const choices = n.oneOf ?? n.anyOf;
  if (Array.isArray(choices)) return { oneOf: choices.map(shape) };
  if (typeof n.$ref === "string") return { ref: n.$ref.replace("#/definitions/", "") };
  if (Array.isArray(n.allOf) && n.allOf.length === 1) return shape(n.allOf[0]);
  const out: Node = {};
  if (n.type !== undefined) out.type = n.type;
  if (n.enum !== undefined) out.enum = n.enum;
  if (n.const !== undefined) out.const = n.const;
  if (n.properties && typeof n.properties === "object")
    out.properties = Object.fromEntries(
      Object.entries(asNode(n.properties))
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, value]) => [key, typeof value === "boolean" ? value : shape(value)]),
    );
  if (Array.isArray(n.required)) out.required = [...n.required].sort();
  if (n.items !== undefined) out.items = typeof n.items === "boolean" ? n.items : shape(n.items);
  return out;
}

export async function extractCodexSchema(directory: string, release: string, revision: string) {
  const read = async (file: string) => asNode(await Bun.file(join(directory, file)).json());
  const [clientRequests, serverRequests, serverNotifications, bundle] = await Promise.all([
    read("ClientRequest.json"),
    read("ServerRequest.json"),
    read("ServerNotification.json"),
    read("codex_app_server_protocol.v2.schemas.json"),
  ]);
  const definitions = {
    ...asNode(clientRequests.definitions),
    ...asNode(serverRequests.definitions),
    ...asNode(serverNotifications.definitions),
    ...asNode(bundle.definitions),
  };
  const notices = methods(serverNotifications);
  const named = new Set<string>(extractedDefinitions);
  for (const [, ref] of [...notices, ...methods(serverRequests)]) if (ref) named.add(ref);
  const config = asNode(asNode(definitions.Config).properties);
  const model = asNode(definitions.Model);
  return {
    release,
    sourceRevision: revision,
    source: "codex-rs/app-server-protocol/schema/json",
    clientRequests: methods(clientRequests).map(([name]) => name),
    serverRequests: methods(serverRequests).map(([name]) => name),
    serverNotifications: notices.map(([name]) => name),
    definitions: Object.fromEntries(
      [...named]
        .filter((name) => name in definitions)
        .sort()
        .map((name) => [name, shape(definitions[name])]),
    ),
    model: shape(model),
    config: Object.fromEntries(
      [
        "model_auto_compact_token_limit",
        "model_auto_compact_token_limit_scope",
        "model_context_window",
      ].map((key) => [key, config[key] === undefined ? null : shape(config[key])]),
    ),
  };
}

if (import.meta.main) {
  const [directory, release, revision, output] = process.argv.slice(2);
  if (!directory || !release || !revision || !output)
    throw Error("Usage: codex-schema-extract.ts SCHEMA_DIR RELEASE REVISION OUTPUT");
  await Bun.write(
    output,
    `${JSON.stringify(await extractCodexSchema(directory, release, revision), null, 2)}\n`,
  );
}

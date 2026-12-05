import { expect, test } from "bun:test";
import schema from "./acp-schema-v1.35.0.json" with { type: "json" };
import meta from "./acp-meta-v1.35.0.json" with { type: "json" };
import { acpUpdateKinds } from "../src/native";

export const vendored = {
  release: "schema-v1.35.0",
  tagCommit: "113475040e7bd277517bfb6807b60a1eb2dad139",
  source:
    "https://github.com/agentclientprotocol/agent-client-protocol/tree/schema-v1.35.0/schema/v1",
  fetchedAt: "2026-12-03",
} as const;

type Status = "handled" | "partial" | "ignored";
const h = (note: string) => ({ status: "handled" as Status, note });
const p = (note: string) => ({ status: "partial" as Status, note });
const i = (note: string) => ({ status: "ignored" as Status, note });

export const inventory: Readonly<Record<string, { status: Status; note: string }>> = {
  "agentMethod:initialize": h(
    "protocol version 1, capabilities, auth methods and agent info read tolerantly",
  ),
  "agentMethod:authenticate": i(
    "agent sign-in runs a browser or terminal flow the environment cannot observe; the sign-in command is shown instead",
  ),
  "agentMethod:session/new": h(
    "cwd, MCP tool bridge, additional directories, modes and config options",
  ),
  "agentMethod:session/load": h("resume when session/resume is absent, and history replay"),
  "agentMethod:session/set_mode": h("selects a profile's documented mode for ask, edits and open"),
  "agentMethod:session/set_config_option": h("model, model options and mode options"),
  "agentMethod:session/prompt": h(
    "text, image, resource and resource_link blocks; stop reasons; unstable usage",
  ),
  "agentMethod:session/cancel": h("stop"),
  "agentMethod:session/list": h("history discovery and the probe's signed-out check"),
  "agentMethod:session/delete": i("the environment never deletes an executor's sessions"),
  "agentMethod:session/resume": h("preferred for resume"),
  "agentMethod:session/close": h("sent on close when advertised"),
  "agentMethod:logout": i("signing out is left to the agent's own tools"),
  "clientMethod:session/request_permission": h(
    "all four option kinds, any tool kind, policy answers for edits and open",
  ),
  "clientMethod:session/update": h("every update kind; see sessionUpdate rows"),
  "clientMethod:fs/write_text_file": i(
    "not advertised: the agent writes with its own tools after asking permission, so every write stays inside its own sandbox rules",
  ),
  "clientMethod:fs/read_text_file": i(
    "not advertised: the environment holds no unsaved editor buffers to offer",
  ),
  "clientMethod:terminal/create": i(
    "not advertised: the contract has no client terminal the agent could drive",
  ),
  "clientMethod:terminal/output": i("not advertised with terminal/create"),
  "clientMethod:terminal/release": i("not advertised with terminal/create"),
  "clientMethod:terminal/wait_for_exit": i("not advertised with terminal/create"),
  "clientMethod:terminal/kill": i("not advertised with terminal/create"),
  "clientMethod:elicitation/create": i("not advertised: agents ask in message text instead"),
  "clientMethod:elicitation/complete": i("not advertised with elicitation/create"),
  "protocolMethod:$/cancel_request": p(
    "an agent's withdrawal of a permission request closes it; the client cancels prompts with session/cancel",
  ),
  "sessionUpdate:user_message_chunk": p("history replay only; live echoes are dropped"),
  "sessionUpdate:agent_message_chunk": h("contentDelta; non-text blocks become observations"),
  "sessionUpdate:agent_thought_chunk": h("reasoning contentDelta"),
  "sessionUpdate:tool_call": h("toolActivity with kind, input, locations, diffs and facts"),
  "sessionUpdate:tool_call_update": h(
    "toolActivity progress and end with output, exit code and patches",
  ),
  "sessionUpdate:plan": h("planChanged"),
  "sessionUpdate:plan_update": h("planChanged; a markdown plan is one item"),
  "sessionUpdate:plan_removed": h("planChanged without the plan"),
  "sessionUpdate:available_commands_update": p(
    "kept for compaction planning; not shown as commands",
  ),
  "sessionUpdate:current_mode_update": p(
    "observation; the adapter's own mode stays the selected one",
  ),
  "sessionUpdate:config_option_update": h("feeds the model catalog"),
  "sessionUpdate:session_info_update": p("title as an observation; updatedAt dropped"),
  "sessionUpdate:usage_update": h("contextUpdated and cumulative session cost"),
  "sessionUpdate:notice": h("observation"),
  "sessionUpdate:compaction_update": h("automatic and requested compaction"),
  "sessionUpdate:compaction_summary_chunk": h("compaction summary"),
  "sessionUpdate:subagent_update": p("not negotiated; observation if sent"),
  "sessionUpdate:session_message": p("not negotiated; observation if sent"),
  "sessionUpdate:session_message_chunk": p("not negotiated; observation if sent"),
  "contentBlock:text": h("both directions"),
  "contentBlock:image": p("sent when advertised; an agent image becomes an observation"),
  "contentBlock:audio": i("never sent; an agent audio block becomes an observation"),
  "contentBlock:resource_link": h("attachments by path; agent links become markdown text"),
  "contentBlock:resource": h("embedded attachments; agent text resources become text"),
  "toolCallContent:content": h("tool output text"),
  "toolCallContent:diff": h("attributed patches on completion; paths in approvals"),
  "toolCallContent:terminal": i("refers to client terminals, which are not advertised"),
  "toolCallContent:session": i("subagent references, which are not negotiated"),
  "toolKind:read": h("read"),
  "toolKind:edit": h("edit; file approval"),
  "toolKind:delete": h("edit; file approval"),
  "toolKind:move": h("edit; file approval"),
  "toolKind:search": h("search"),
  "toolKind:execute": h("command; command approval"),
  "toolKind:think": h("other"),
  "toolKind:fetch": h("fetch"),
  "toolKind:switch_mode": h("plan"),
  "toolKind:other": h("other"),
  "toolCallStatus:pending": h("started"),
  "toolCallStatus:in_progress": h("progress"),
  "toolCallStatus:completed": h("ended, completed"),
  "toolCallStatus:failed": h("ended, failed"),
  "stopReason:end_turn": h("completed"),
  "stopReason:max_tokens": h("failed with a message"),
  "stopReason:max_turn_requests": h("failed with a message"),
  "stopReason:refusal": h("failed with a message"),
  "stopReason:cancelled": h("stopped"),
  "permissionOptionKind:allow_once": h("allow once"),
  "permissionOptionKind:allow_always": h("allow, session scope"),
  "permissionOptionKind:reject_once": h("deny once"),
  "permissionOptionKind:reject_always": h("deny, session scope"),
  "authMethod:terminal": h("names the sign-in command"),
  "authMethod:agent": p("listed; the agent's own flow is not started"),
  "planEntryStatus:pending": h("pending"),
  "planEntryStatus:in_progress": h("active"),
  "planEntryStatus:completed": h("complete"),
  "configOptionType:select": h("enum options and models, flat or grouped"),
  "configOptionType:boolean": h("boolean options"),
  "configCategory:mode": h("mode selection"),
  "configCategory:model": h("model catalog"),
  "configCategory:model_config": h("model options"),
  "configCategory:thought_level": h("model options"),
  "configCategory:other": h("model options"),
  "errorCode:-32700": p("failed round"),
  "errorCode:-32600": p("failed round"),
  "errorCode:-32601": h("narrows the capability on this session"),
  "errorCode:-32602": p("failed round or rejected operation"),
  "errorCode:-32603": p("failed round; usage words make it a usage limit"),
  "errorCode:-32800": h("stopped after a cancel"),
  "errorCode:-32000": h("signed out with the sign-in command"),
  "errorCode:-32002": h("unknown session on resume"),
  "errorCode:Other": p("failed round; usage words make it a usage limit"),
  "mcpServer:stdio": h("the environment's tool bridge"),
  "mcpServer:http": i("the tool bridge runs over stdio"),
  "mcpServer:sse": i("the tool bridge runs over stdio"),
  "agentCapability:loadSession": h("resume and history"),
  "agentCapability:promptCapabilities": h("image and embeddedContext"),
  "agentCapability:mcpCapabilities": i("only stdio MCP servers are offered"),
  "agentCapability:sessionCapabilities": h("list, resume, close and additionalDirectories"),
  "agentCapability:auth": i("logout is not used"),
  "promptCapability:image": h("image input"),
  "promptCapability:audio": i("no audio input"),
  "promptCapability:embeddedContext": h("embedded attachments"),
  "sessionCapability:list": h("history"),
  "sessionCapability:delete": i("never deletes"),
  "sessionCapability:additionalDirectories": h("passed when the setup names some"),
  "sessionCapability:systemPrompt": i("the environment adds no system prompt"),
  "sessionCapability:resume": h("resume"),
  "sessionCapability:close": h("close"),
  "clientCapability:fs": h("advertised false"),
  "clientCapability:terminal": h("advertised false"),
  "clientCapability:session": h("compaction and notices"),
  "clientCapability:subagents": i("not advertised"),
  "clientCapability:plan": h("advertised for plan_update and plan_removed"),
  "clientCapability:auth": i("terminal auth is not advertised; the command is shown instead"),
  "clientCapability:elicitation": i("not advertised"),
  "clientSessionCapability:compaction": h("advertised"),
  "clientSessionCapability:configOptions": i("boolean options are read without advertising"),
  "clientSessionCapability:notices": h("advertised"),
  "compactionStatus:in_progress": h("activity"),
  "compactionStatus:completed": h("completed"),
  "compactionStatus:failed": h("failed"),
  "compactionStatus:cancelled": h("failed with reason cancelled"),
  "compactionStatus:other": i("an open-ended status this client cannot place is skipped"),
  "noticeSeverity:info": h("observation"),
  "noticeSeverity:warning": h("observation"),
  "noticeSeverity:error": h("observation"),
  "noticeSeverity:other": h("observation that names the severity as sent"),
};

type Def = {
  oneOf?: Def[];
  anyOf?: Def[];
  properties?: Record<string, Def & { const?: unknown }>;
  const?: unknown;
  enum?: unknown[];
  title?: string;
};
const defs = (schema as unknown as { $defs: Record<string, Def> }).$defs;
function variants(name: string, key?: string): string[] {
  const def = defs[name];
  if (!def) throw Error(`The schema has no ${name}`);
  if (def.enum) return def.enum.map(String);
  return (def.oneOf ?? def.anyOf ?? []).flatMap((entry) => {
    const value = key ? entry.properties?.[key]?.const : (entry.const ?? entry.title);
    return value === undefined ? [] : [String(value)];
  });
}
const properties = (name: string) =>
  Object.keys(defs[name]?.properties ?? {}).filter((key) => key !== "_meta");

function classified(): string[] {
  return [
    ...Object.values(meta.agentMethods).map((m) => `agentMethod:${m}`),
    ...Object.values(meta.clientMethods).map((m) => `clientMethod:${m}`),
    ...Object.values(meta.protocolMethods).map((m) => `protocolMethod:${m}`),
    ...variants("SessionUpdate", "sessionUpdate").map((k) => `sessionUpdate:${k}`),
    ...variants("ContentBlock", "type").map((k) => `contentBlock:${k}`),
    ...variants("ToolCallContent", "type").map((k) => `toolCallContent:${k}`),
    ...variants("ToolKind").map((k) => `toolKind:${k}`),
    ...variants("ToolCallStatus").map((k) => `toolCallStatus:${k}`),
    ...variants("StopReason").map((k) => `stopReason:${k}`),
    ...variants("PermissionOptionKind").map((k) => `permissionOptionKind:${k}`),
    ...variants("AuthMethod", "type").map((k) => `authMethod:${k}`),
    "authMethod:agent",
    ...variants("PlanEntryStatus").map((k) => `planEntryStatus:${k}`),
    ...variants("SessionConfigOption", "type").map((k) => `configOptionType:${k}`),
    ...variants("SessionConfigOptionCategory").map((k) => `configCategory:${k}`),
    ...variants("ErrorCode").map((k) => `errorCode:${k}`),
    ...variants("McpServer", "type").map((k) => `mcpServer:${k}`),
    "mcpServer:stdio",
    ...properties("AgentCapabilities").map((k) => `agentCapability:${k}`),
    ...properties("PromptCapabilities").map((k) => `promptCapability:${k}`),
    ...properties("SessionCapabilities").map((k) => `sessionCapability:${k}`),
    ...properties("ClientCapabilities").map((k) => `clientCapability:${k}`),
    ...properties("ClientSessionCapabilities").map((k) => `clientSessionCapability:${k}`),
    ...variants("CompactionStatus").map((k) => `compactionStatus:${k}`),
    ...variants("NoticeSeverity").map((k) => `noticeSeverity:${k}`),
  ];
}

test("Every method, update, block, kind, code and capability in the vendored schema is classified", () => {
  expect(meta.version).toBe(1);
  const items = [...new Set(classified())];
  expect(items.length).toBeGreaterThan(120);
  expect(items.filter((item) => !(item in inventory))).toEqual([]);
  expect(Object.keys(inventory).filter((item) => !items.includes(item))).toEqual([]);
}, 30000);

test("The decoder knows exactly the schema's session update kinds", () => {
  expect([...acpUpdateKinds].sort() as string[]).toEqual(
    variants("SessionUpdate", "sessionUpdate").sort(),
  );
}, 30000);

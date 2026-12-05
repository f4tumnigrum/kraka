import { appendFileSync } from "node:fs";

const scenario = process.argv[2] ?? "full";
const log = process.env.ACP_MOCK_LOG;
type Frame = {
  id?: number | string;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: unknown;
};
const write = (frame: object) =>
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...frame }) + "\n");
const update = (sessionId: string, body: object) =>
  write({ method: "session/update", params: { sessionId, update: body } });
const waiting = new Map<number | string, (frame: Frame) => void>();
let next = 100;
function ask(method: string, params: object) {
  const id = next++;
  const reply = new Promise<Frame>((resolve) => waiting.set(id, resolve));
  write({ id, method, params });
  return { id, reply };
}
let cancelled: (() => void) | null = null;
let steered: (() => void) | null = null;
let mode = "default";
const options = (model: string, thought: string) => [
  {
    id: "model",
    name: "Model",
    category: "model",
    type: "select",
    currentValue: model,
    options: [
      { value: "m-fast", name: "Fast" },
      { group: "deep", name: "Deep", options: [{ value: "m-deep", name: "Deep" }] },
    ],
  },
  {
    id: "thinking",
    name: "Thinking level",
    category: "thought_level",
    type: "select",
    currentValue: thought,
    options: [
      { value: "low", name: "Low" },
      { value: "high", name: "High" },
    ],
  },
  { id: "verbose", name: "Verbose", type: "boolean", currentValue: false },
  { id: "broken", name: "Broken", type: "select", currentValue: 3 },
];
const state = { model: "m-fast", thought: "low" };
const modes = () => ({
  currentModeId: mode,
  availableModes: [
    { id: "default", name: "Default" },
    { id: "accept-edits", name: "Accept edits" },
    { id: "auto", name: "Auto" },
  ],
});
const text = (value: string) => ({ type: "text", text: value });

async function everything(sessionId: string) {
  update(sessionId, { sessionUpdate: "user_message_chunk", content: text("echo") });
  update(sessionId, { sessionUpdate: "agent_thought_chunk", content: text("thinking") });
  update(sessionId, {
    sessionUpdate: "agent_message_chunk",
    content: text("Hello "),
    messageId: "m1",
  });
  update(sessionId, {
    sessionUpdate: "agent_message_chunk",
    content: { type: "resource_link", uri: "file:///w/a.ts", name: "a.ts" },
    messageId: "m1",
  });
  update(sessionId, {
    sessionUpdate: "agent_message_chunk",
    content: { type: "audio", data: "AA==", mimeType: "audio/wav" },
  });
  update(sessionId, {
    sessionUpdate: "plan",
    entries: [{ content: "Edit a.ts", priority: "high", status: "in_progress" }],
  });
  update(sessionId, {
    sessionUpdate: "tool_call",
    toolCallId: "edit-1",
    title: "Edit a.ts",
    kind: "edit",
    status: "pending",
    locations: [{ path: "/w/a.ts", line: 1 }],
    content: [{ type: "diff", path: "/w/a.ts", oldText: "a\n", newText: "b\n" }],
    _meta: { vendor: { ignored: true } },
    extraField: "ignored",
  });
  const permission = ask("session/request_permission", {
    sessionId,
    toolCall: {
      toolCallId: "edit-1",
      kind: "edit",
      title: "Edit a.ts",
      locations: [{ path: "/w/a.ts" }],
    },
    options: [
      { optionId: "once", kind: "allow_once", name: "Allow" },
      { optionId: "always", kind: "allow_always", name: "Always" },
      { optionId: "no", kind: "reject_once", name: "No" },
      { optionId: "never", kind: "reject_always", name: "Never" },
    ],
  });
  const answer = await permission.reply;
  const chosen = (answer.result as { outcome?: { optionId?: string } } | undefined)?.outcome
    ?.optionId;
  update(sessionId, {
    sessionUpdate: "tool_call_update",
    toolCallId: "edit-1",
    status: chosen === "once" || chosen === "always" ? "completed" : "failed",
  });
  update(sessionId, {
    sessionUpdate: "tool_call",
    toolCallId: "run-1",
    title: "printf ok",
    kind: "execute",
    status: "pending",
    rawInput: { command: ["printf", "ok"], cwd: "/w" },
  });
  update(sessionId, {
    sessionUpdate: "tool_call_update",
    toolCallId: "run-1",
    status: "in_progress",
    content: [{ type: "content", content: text("o") }],
  });
  update(sessionId, {
    sessionUpdate: "tool_call_update",
    toolCallId: "run-1",
    status: "completed",
    content: [
      { type: "content", content: text("ok") },
      { type: "terminal", terminalId: "t1" },
    ],
    rawOutput: { exitCode: 0, stdout: "ok", stderr: "" },
  });
  update(sessionId, {
    sessionUpdate: "plan_update",
    plan: {
      type: "items",
      planId: "p",
      entries: [{ content: "Verify", priority: "low", status: "pending" }],
    },
  });
  update(sessionId, { sessionUpdate: "plan_removed", planId: "p" });
  update(sessionId, {
    sessionUpdate: "available_commands_update",
    availableCommands: [{ name: "compact", description: "Compact", input: { hint: "focus" } }],
  });
  update(sessionId, { sessionUpdate: "current_mode_update", currentModeId: "auto" });
  update(sessionId, {
    sessionUpdate: "config_option_update",
    configOptions: options("m-deep", "high"),
  });
  update(sessionId, {
    sessionUpdate: "session_info_update",
    title: "Mock work",
    updatedAt: "2026-12-03T00:00:00Z",
  });
  update(sessionId, {
    sessionUpdate: "usage_update",
    used: 900,
    size: 100000,
    cost: { amount: 0.5, currency: "credits" },
  });
  update(sessionId, { sessionUpdate: "notice", severity: "info", title: "Heads up" });
  update(sessionId, {
    sessionUpdate: "compaction_update",
    compactionId: "c1",
    status: "in_progress",
  });
  update(sessionId, {
    sessionUpdate: "compaction_summary_chunk",
    compactionId: "c1",
    content: text("Sum"),
  });
  update(sessionId, {
    sessionUpdate: "compaction_update",
    compactionId: "c1",
    status: "completed",
    summary: [text("Summary")],
  });
  update(sessionId, {
    sessionUpdate: "subagent_update",
    sessionId: "child-1",
    state: { state: "running" },
  });
  update(sessionId, { sessionUpdate: "session_message", messageId: "sm1", content: [text("hi")] });
  update(sessionId, {
    sessionUpdate: "session_message_chunk",
    messageId: "sm1",
    content: text("!"),
  });
  update(sessionId, { sessionUpdate: "not_in_v1", value: 1 });
  update("other-session", { sessionUpdate: "agent_message_chunk", content: text("foreign") });
  write({ method: "_vendor/notice", params: { anything: true } });
}

async function prompt(frame: Frame) {
  const sessionId = String(frame.params?.sessionId);
  const prompt = frame.params?.prompt as { text?: string }[] | undefined;
  const said = prompt?.map((p) => p.text ?? "").join(" ") ?? "";
  const done = (stopReason: string, extra: object = {}) =>
    write({ id: frame.id, result: { stopReason, ...extra } });
  if (steered) {
    steered();
    steered = null;
    return done("end_turn");
  }
  if (said.includes("everything")) {
    await everything(sessionId);
    return done("end_turn", {
      usage: { totalTokens: 30, inputTokens: 10, outputTokens: 15, thoughtTokens: 5 },
    });
  }
  if (said.includes("edit please")) {
    const permission = ask("session/request_permission", {
      sessionId,
      toolCall: { toolCallId: "e", kind: "edit", title: "Edit" },
      options: [{ optionId: "ok", kind: "allow_once", name: "Allow" }],
    });
    const answer = await permission.reply;
    update(sessionId, {
      sessionUpdate: "agent_message_chunk",
      content: text(JSON.stringify(answer.result)),
    });
    return done("end_turn");
  }
  if (said.includes("cancel me")) {
    const permission = ask("session/request_permission", {
      sessionId,
      toolCall: { toolCallId: "x", kind: "execute", title: "rm" },
      options: [{ optionId: "ok", kind: "allow_once", name: "Allow" }],
    });
    write({ method: "$/cancel_request", params: { requestId: permission.id } });
    await permission.reply;
    return done("end_turn");
  }
  if (said.includes("wait")) {
    update(sessionId, { sessionUpdate: "agent_message_chunk", content: text("waiting") });
    await new Promise<void>((resolve) => (cancelled = resolve));
    return done("cancelled");
  }
  if (said.includes("steer")) {
    update(sessionId, { sessionUpdate: "agent_message_chunk", content: text("first ") });
    await new Promise<void>((resolve) => (steered = resolve));
    update(sessionId, { sessionUpdate: "agent_message_chunk", content: text("steered") });
    return done("end_turn");
  }
  if (said.includes("crash")) {
    update(sessionId, { sessionUpdate: "agent_message_chunk", content: text("bye") });
    setTimeout(() => process.exit(3), 20);
    return;
  }
  if (said.includes("quota"))
    return write({
      id: frame.id,
      error: { code: -32603, message: "RESOURCE_EXHAUSTED", data: { reason: "quota exceeded" } },
    });
  update(sessionId, { sessionUpdate: "agent_message_chunk", content: text(`echo: ${said}`) });
  return done("end_turn");
}

function handle(frame: Frame) {
  if (log) appendFileSync(log, JSON.stringify(frame) + "\n");
  if (frame.method === undefined && frame.id !== undefined) {
    waiting.get(frame.id)?.(frame);
    waiting.delete(frame.id);
    return;
  }
  const reply = (result: unknown) => write({ id: frame.id, result });
  const fail = (code: number, message: string) => write({ id: frame.id, error: { code, message } });
  switch (frame.method) {
    case "initialize":
      if (scenario === "silent") return;
      return reply({
        protocolVersion: scenario === "version2" ? 2 : 1,
        agentCapabilities: {
          loadSession: true,
          promptCapabilities: { image: true, audio: "maybe", embeddedContext: true },
          sessionCapabilities: {
            list: {},
            resume: {},
            close: {},
            additionalDirectories: {},
            future: {},
          },
          mcpCapabilities: { http: true },
          _meta: { vendor: 1 },
        },
        agentInfo: { name: "mock-agent", version: "9.9.9" },
        authMethods: [
          { id: "browser", name: "Browser" },
          {
            id: "terminal",
            name: "Terminal",
            type: "terminal",
            args: ["--login"],
            env: { MOCK: "1" },
          },
          { id: 5 },
          { id: "env", name: "Env", type: "env_var" },
        ],
        extra: "ignored",
      });
    case "session/new":
      if (scenario === "auth") return fail(-32000, "Authentication required");
      return reply({
        sessionId: "mock-1",
        modes: modes(),
        configOptions: options(state.model, state.thought),
      });
    case "session/list":
      if (scenario === "auth") return fail(-32000, "Authentication required");
      return reply({
        sessions: [{ sessionId: "old-1", cwd: process.cwd(), title: "Old" }, { bogus: true }],
        nextCursor: null,
      });
    case "session/load":
      update("old-1", {
        sessionUpdate: "user_message_chunk",
        content: text("question"),
        messageId: null,
      });
      update("old-1", {
        sessionUpdate: "agent_message_chunk",
        content: text("answer"),
        messageId: "a1",
      });
      update("old-1", {
        sessionUpdate: "tool_call",
        toolCallId: "t-old",
        title: "old tool",
        status: "completed",
      });
      return reply({ modes: modes(), configOptions: options(state.model, state.thought) });
    case "session/resume":
      return frame.params?.sessionId === "missing" ? fail(-32002, "Session not found") : reply({});
    case "session/set_mode":
      mode = String(frame.params?.modeId);
      update(String(frame.params?.sessionId), {
        sessionUpdate: "current_mode_update",
        currentModeId: mode,
      });
      return reply({});
    case "session/set_config_option":
      if (frame.params?.configId === "model") state.model = String(frame.params.value);
      if (frame.params?.configId === "thinking") state.thought = String(frame.params.value);
      return reply({ configOptions: options(state.model, state.thought) });
    case "session/prompt":
      void prompt(frame);
      return;
    case "session/cancel":
      cancelled?.();
      cancelled = null;
      return;
    case "session/close":
      return reply({});
    default:
      if (frame.id !== undefined) fail(-32601, "Method not found");
  }
}

let buffer = "";
for await (const chunk of Bun.stdin.stream()) {
  buffer += new TextDecoder().decode(chunk);
  for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
    const line = buffer.slice(0, end);
    buffer = buffer.slice(end + 1);
    if (line.trim()) handle(JSON.parse(line));
  }
}

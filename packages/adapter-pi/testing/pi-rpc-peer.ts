import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { join, isAbsolute } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import * as v from "valibot";
import { closePeerOutput } from "./pi-peer-output";
import errorRecording from "../../../fixtures/executors/pi/error.jsonl" with { type: "text" };
import compactRecording from "../../../fixtures/executors/pi/compact.jsonl" with { type: "text" };

const args = process.argv.slice(2);
const option = (flag: string) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
const ledger = process.env.KRAKA_PI_LEDGER;
const control = process.env.KRAKA_PI_CONTROL;
const pid = process.pid;
function diagnostic(message: string) {
  const line = `Pi fixture PID ${pid}: ${message}\n`;
  if (ledger) appendFileSync(`${ledger}.${pid}.stderr`, line);
  writeSync(2, line);
}
process.on("uncaughtExceptionMonitor", (error) => diagnostic(error.message));
let epoch = 0,
  position = 0;
function record(event: string, details: object = {}) {
  const row = { event, pid, epoch, ...details };
  if (ledger) appendFileSync(ledger, `${JSON.stringify(row)}\n`);
  return row;
}
/** A held signal returns when the test releases it. The reply may carry a directive for this step. */
const directive = v.object({
  drop: v.optional(v.boolean()),
  times: v.optional(v.number()),
  cancelled: v.optional(v.boolean()),
  automatic: v.optional(v.boolean()),
});
async function signal(event: string, details: object = {}) {
  const row = record(event, details);
  if (!control) return {};
  const response = await fetch(control, { method: "POST", body: JSON.stringify(row) });
  if (!response.ok) throw Error("Fixture signal failed");
  const body = await response.text();
  return body ? v.parse(directive, JSON.parse(body)) : {};
}
record("launch", { args, cwd: process.cwd(), account: process.env.PI_CODING_AGENT_DIR });
if (args.includes("--version")) {
  console.log("1.6.0");
  process.exit(0);
}
if (args[0] === "auth" && args[1] === "check") {
  console.log(JSON.stringify({ status: "ready" }));
  process.exit(0);
}
if (option("--mode") !== "rpc") process.exit(2);
const dir = option("--session-dir");
if (!dir || !process.env.PI_CODING_AGENT_DIR) throw Error("Missing isolated Pi directories");
mkdirSync(dir, { recursive: true });
const sessionDirectory = dir;

// The session file is a header line and then a tree of entries in append order.
const entrySchema = v.looseObject({
  type: v.string(),
  id: v.string(),
  parentId: v.optional(v.nullable(v.string()), null),
});
type Entry = v.InferOutput<typeof entrySchema>;
const headerSchema = v.object({ id: v.pipe(v.string(), v.uuid()) });
const catalog = [
  {
    provider: "sample-provider",
    id: "sample-chat",
    name: "Sample Chat",
    reasoning: false,
    levels: ["off"],
  },
  ...(process.env.KRAKA_PI_SECOND_MODEL
    ? [
        {
          provider: "other-provider",
          id: "sample-reasoner",
          name: "Sample Reasoner",
          reasoning: true,
          levels: ["off", "low", "high"],
        },
      ]
    : []),
];
const firstModel = catalog[0];
if (!firstModel) throw Error("Empty fixture catalog");
function load(file: string) {
  const [head, ...rest] = readFileSync(file, "utf8").split("\n");
  const entries: Entry[] = [];
  for (const line of rest) {
    // A line Pi cannot decode is not part of the tree.
    try {
      const entry = v.safeParse(entrySchema, JSON.parse(line));
      if (entry.success) entries.push(entry.output);
    } catch {}
  }
  return { id: v.parse(headerSchema, JSON.parse(head ?? "")).id, entries };
}
const resume = option("--session");
const resumed =
  resume && isAbsolute(resume)
    ? resume
    : resume
      ? join(
          sessionDirectory,
          readdirSync(sessionDirectory).find((f) => f.endsWith(`_${resume}.jsonl`)) ??
            `fixture_${resume}.jsonl`,
        )
      : null;
if (resumed && !existsSync(resumed)) throw Error("Missing fixture session");
const opened = resumed ? load(resumed) : null;
const session = {
  id: opened?.id ?? resume ?? crypto.randomUUID(),
  file: resumed ?? "",
  entries: opened?.entries ?? [],
  leaf: opened?.entries.at(-1)?.id ?? null,
};
if (!session.file) session.file = join(sessionDirectory, `fixture_${session.id}.jsonl`);
// A resumed file keeps the model it last recorded.
const lastModel = session.entries.filter((e) => e.type === "model_change").at(-1);
let model =
  catalog.find((m) => m.provider === lastModel?.provider && m.id === lastModel.modelId) ??
  catalog.find((m) => m.provider === option("--provider") && m.id === option("--model")) ??
  firstModel;
let thinkingLevel = "off";
/** Native writes by action and target. A test reads the count of each from the ledger. */
const writes: Record<string, number> = {};
function wrote(action: string, target: string | null) {
  const key = `${action}:${target ?? ""}`;
  writes[key] = (writes[key] ?? 0) + 1;
  record("nativeWrite", { action, target, count: writes[key] });
}
function ensureFile() {
  if (!existsSync(session.file))
    writeFileSync(
      session.file,
      `${JSON.stringify({ type: "session", version: 3, id: session.id, cwd: process.cwd() })}\n`,
    );
}
function append(entry: { type: string } & Record<string, unknown>, id?: string) {
  ensureFile();
  const stored = v.parse(entrySchema, {
    id: id ?? crypto.randomUUID().slice(0, 8),
    parentId: session.leaf,
    timestamp: new Date().toISOString(),
    ...entry,
  });
  session.entries.push(stored);
  session.leaf = stored.id;
  appendFileSync(session.file, `${JSON.stringify(stored)}\n`);
  return stored;
}
function branch(leaf: string | null) {
  const path: Entry[] = [];
  for (let id = leaf; id !== null; ) {
    const entry = session.entries.find((e) => e.id === id);
    if (!entry) throw Error("Broken fixture tree");
    path.unshift(entry);
    id = entry.parentId;
  }
  return path;
}
/** Starts another session file from a path of this one and makes it the active session. */
function switchTo(entries: Entry[]) {
  const id = crypto.randomUUID();
  session.id = id;
  session.file = join(sessionDirectory, `fixture_${id}.jsonl`);
  session.entries = entries;
  session.leaf = entries.at(-1)?.id ?? null;
  ensureFile();
  for (const entry of entries) appendFileSync(session.file, `${JSON.stringify(entry)}\n`);
  record("sessionSwitched", { session: id, file: session.file, leaf: session.leaf });
}
// A narrowed binary: no thinking-level or statistics query, and an extension API without tools.
const narrow = !!process.env.KRAKA_PI_NARROW;
const replyFrame = v.object({ type: v.literal("response"), id: v.string(), command: v.string() });
const commands: { name: string; source: string }[] = [];
type ToolHook = (
  e: { toolName: string; input: object },
  ctx: { ui: { confirm: (title: string, message: string) => Promise<boolean> } },
) => Promise<{ block: boolean } | undefined>;
type RegisteredTool = {
  name: string;
  execute: (
    id: string,
    params: unknown,
    signal: undefined,
    update: undefined,
    ctx: { ui: { input: (title: string, placeholder: string) => Promise<string | undefined> } },
  ) => Promise<{ content: { type: string; text: string }[] }>;
};
let hook: ToolHook | undefined;
const tools: RegisteredTool[] = [];
if (!process.env.KRAKA_PI_MISSING_BRIDGE) {
  const path = option("--extension");
  if (path) {
    const extension = await import(pathToFileURL(path).href);
    extension.default({
      registerCommand(name: string) {
        commands.push({ name, source: "extension" });
      },
      ...(!narrow && {
        registerTool(tool: RegisteredTool) {
          tools.push(tool);
        },
      }),
      on(event: string, listener: ToolHook) {
        if (event === "tool_call") hook = listener;
      },
    });
  }
}
function frame(data: object) {
  // A pipe can take fewer bytes than offered. The line is complete only when all of it is written.
  const bytes = Buffer.from(`${JSON.stringify(data)}\n`);
  for (let sent = 0; sent < bytes.length; ) sent += writeSync(1, bytes, sent);
  // The ledger shows the last reply this process finished writing, next to the last frame it read.
  const reply = v.safeParse(replyFrame, data);
  if (reply.success) record("replyWritten", { id: reply.output.id, command: reply.output.command });
}
function assistant(stopReason: string, content: object[] = []) {
  return { role: "assistant", stopReason, content };
}
const fromExecutor = (recording: string) =>
  recording
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line))
    .filter((row) => row.direction === "fromExecutor")
    .map((row) => row.frame);
const recording = fromExecutor(errorRecording);
const compactFrames = fromExecutor(compactRecording);
let historyRead = 0;
let scenario = "",
  questions = 0,
  streaming = false;
const approval: { resolve?: (allow: boolean) => void } = {};
const inputs = new Map<string, (value: string | undefined) => void>();
const ui = (id: string, method: string, title: string, extra: object = {}) => {
  frame({ type: "extension_ui_request", id, method, title, ...extra });
  return signal("uiRequest", { id });
};
function settle() {
  frame({ type: "message_end", message: assistant("stop") });
  frame({ type: "agent_settled", aborted: false });
}
const userMessage = (text: string) => ({ role: "user", content: [{ type: "text", text }] });
/** A full turn in the shape of the recordings: the user entry, one answer with its usage, then the settlement. */
function answer(text: string, sentWith = model) {
  const usage = {
    input: 18,
    output: 5,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 23,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.0004 },
  };
  const message = {
    role: "assistant",
    content: [{ type: "text", text }],
    provider: sentWith.provider,
    model: sentWith.id,
    usage,
    stopReason: "stop",
  };
  frame({ type: "message_start", message: { ...message, content: [], stopReason: "pending" } });
  frame({
    type: "message_update",
    assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: text },
  });
  frame({
    type: "message_update",
    assistantMessageEvent: { type: "text_end", contentIndex: 0, content: text },
  });
  frame({ type: "message_end", message });
  append({ type: "message", message });
  frame({ type: "agent_settled", aborted: false });
  streaming = false;
}
async function runPrompt(text: string, images: unknown, reply: (data: object) => void) {
  scenario = text;
  // A request in flight keeps the model it was sent with.
  const sentWith = model;
  ensureFile();
  if (text === "handled") {
    reply({ disposition: "handled" });
    return;
  }
  if (text === "queued") {
    frame({ type: "queue_update", steering: [], followUp: [text] });
    reply({ disposition: "queued" });
  } else reply({ disposition: "started" });
  streaming = true;
  frame({ type: "agent_start" });
  if (text === "queued") {
    await signal("queued");
    frame({ type: "queue_update", steering: [], followUp: [] });
    frame({ type: "message_start", message: { role: "user", content: [{ type: "text", text }] } });
  }
  // The input is a child of the leaf this process started from, whatever the scenario does next.
  const input = append({ type: "message", message: userMessage(text) });
  await signal("agentStarted", { attempt: text, entry: input.id, images });
  const [kind, ...rest] = text.split(" ");
  switch (kind) {
    case "error":
    case "retry":
      for (const event of recording) {
        if (!["response", "agent_start", "agent_settled"].includes(event.type)) frame(event);
      }
      if (text === "retry") {
        frame({ type: "auto_retry_start" });
        frame({ type: "turn_start" });
        frame({ type: "message_end", message: assistant("stop") });
      }
      frame({ type: "agent_settled", aborted: false });
      streaming = false;
      return;
    case "questions":
      questions = 1;
      await ui("question-1", "select", "Pick a color", { options: ["jade", "ochre"] });
      return;
    case "pipe": {
      await ui("pipe-question", "input", "Reply before disconnect");
      await signal("beforePipeClose");
      const output = await closePeerOutput();
      diagnostic(output);
      await signal("pipeClosed", { output });
      return;
    }
    case "observe":
      frame({
        type: "tool_execution_start",
        toolCallId: "call-7",
        toolName: "read",
        args: { path: "private" },
      });
      await signal("beforeHistoryLink");
      frame({
        type: "message_end",
        message: assistant("toolUse", [{ type: "toolCall", id: "call-7" }]),
      });
      return;
    case "policy": {
      if (!hook) throw Error("Policy hook unavailable");
      const result = await hook(
        { toolName: "bash", input: { command: "fixture operation" } },
        {
          ui: {
            confirm: (title, message) => {
              const result = Promise.withResolvers<boolean>();
              approval.resolve = result.resolve;
              void ui("approval", "confirm", title, { message });
              return result.promise;
            },
          },
        },
      );
      await signal("toolDecision", { blocked: result?.block ?? false });
      settle();
      streaming = false;
      return;
    }
    case "turn":
    case "hold": {
      frame({ type: "message_start", message: userMessage(text) });
      frame({ type: "message_end", message: userMessage(text) });
      // A held turn stays open for a steer, a compact or a model change until the test ends it.
      if (kind === "hold") await signal("turnHeld", { entry: input.id });
      answer(rest.join(" ") || "Done.", sentWith);
      return;
    }
    case "files": {
      // The built-in edit names its patch. A write only names the path and content.
      frame({ type: "message_start", message: userMessage(text) });
      frame({ type: "message_end", message: userMessage(text) });
      for (const [toolName, path] of [
        ["edit", "kept.txt"],
        ["write", "made.txt"],
        ["bash", "ignored.txt"],
      ] as const) {
        const toolCallId = `call-${toolName}`;
        frame({ type: "tool_execution_start", toolCallId, toolName, args: { path } });
        if (toolName === "write") {
          await signal("beforeWrite");
          writeFileSync(join(process.cwd(), path), "made");
        }
        frame({
          type: "tool_execution_end",
          toolCallId,
          toolName,
          isError: false,
          result: toolName === "edit" ? { details: { diff: "-old\n+new" } } : {},
        });
      }
      answer("Changed two files.");
      return;
    }
    case "tool": {
      // The model calls the tool the trusted extension registered. The extension asks its host.
      frame({ type: "message_start", message: userMessage(text) });
      frame({ type: "message_end", message: userMessage(text) });
      const [tool] = tools;
      if (!tool) throw Error("No registered extension tool");
      let outcome: object;
      try {
        const result = await tool.execute(
          "call-bridge",
          JSON.parse(rest.join(" ")),
          undefined,
          undefined,
          {
            ui: {
              input: (title, placeholder) => {
                const id = `bridge-${crypto.randomUUID()}`;
                const value = Promise.withResolvers<string | undefined>();
                inputs.set(id, value.resolve);
                frame({ type: "extension_ui_request", id, method: "input", title, placeholder });
                return value.promise;
              },
            },
          },
        );
        outcome = { text: result.content[0]?.text };
      } catch (error) {
        outcome = { error: error instanceof Error ? error.message : String(error) };
      }
      await signal("toolResult", { tool: tool.name, ...outcome });
      answer("Called the tool.");
      return;
    }
    default:
      settle();
      streaming = false;
  }
}
/** The recording's manual result. The summary entry is stored before either proof is released. */
function compact(id: string, instructions: unknown) {
  const end = compactFrames.find((f) => f.type === "compaction_end");
  if (!end) throw Error("Missing compact recording");
  const result = end.result;
  wrote("compact", session.id);
  const entry = append({
    type: "compaction",
    summary: result.summary,
    firstKeptEntryId: result.firstKeptEntryId,
    tokensBefore: result.tokensBefore,
  });
  record("compactStored", { entry: entry.id, instructions });
  const event = signal("compactEvent").then((step) => {
    if (step.drop) return;
    if (step.automatic)
      frame({
        type: "compaction_end",
        reason: "threshold",
        result: { ...result, summary: "An automatic summary.", firstKeptEntryId: "auto0001" },
        aborted: false,
        willRetry: false,
      });
    else {
      frame({ type: "compaction_start", reason: "manual" });
      for (let i = 0; i < (step.times ?? 1); i++) frame(end);
    }
    return signal("compactEventWritten");
  });
  const reply = signal("compactReply").then((step) => {
    if (step.drop) return;
    for (let i = 0; i < (step.times ?? 1); i++)
      frame({ id, type: "response", command: "compact", success: true, data: result });
  });
  return Promise.all([event, reply]);
}
function fail(error: unknown) {
  diagnostic(error instanceof Error ? error.message : String(error));
  process.exit(3);
}
const commandSchema = v.looseObject({ id: v.string(), type: v.string() });
for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  const cmd = v.parse(commandSchema, JSON.parse(line));
  const match = /^pi-(\d+)-\d+$/.exec(cmd.id);
  if (match) epoch = Number(match[1]);
  await signal("frameRead", { position: ++position, frame: cmd });
  const reply = (data: object) =>
    frame({ id: cmd.id, type: "response", command: cmd.type, success: true, data });
  const refuse = (error: string) =>
    frame({ id: cmd.id, type: "response", command: cmd.type, success: false, error });
  switch (cmd.type) {
    case "get_state":
      reply({
        sessionId: session.id,
        sessionFile: session.file,
        model,
        thinkingLevel,
        isStreaming: false,
        isCompacting: false,
        messageCount: branch(session.leaf).filter((e) => e.type === "message").length,
        pendingMessageCount: 0,
      });
      break;
    case "get_commands":
      reply({ commands });
      break;
    case "get_available_models":
      reply({ models: catalog.map(({ levels, ...listed }) => listed) });
      break;
    case "set_model": {
      const next = catalog.find((m) => m.provider === cmd.provider && m.id === cmd.modelId);
      if (!next) {
        refuse("Model not found");
        break;
      }
      model = next;
      if (!model.levels.includes(thinkingLevel)) thinkingLevel = "off";
      append({ type: "model_change", provider: next.provider, modelId: next.id });
      reply({ provider: next.provider, id: next.id, name: next.name });
      break;
    }
    case "get_available_thinking_levels":
      if (narrow) refuse("Unknown command");
      else reply({ levels: model.levels });
      break;
    case "set_thinking_level":
      if (typeof cmd.level !== "string" || !model.levels.includes(cmd.level)) {
        refuse("Thinking level not available");
        break;
      }
      thinkingLevel = cmd.level;
      reply({});
      break;
    case "prompt":
      void runPrompt(v.parse(v.string(), cmd.message), cmd.images ?? null, reply).catch(fail);
      break;
    case "steer":
    case "follow_up": {
      const text = v.parse(v.string(), cmd.message);
      const queue = (entries: string[]) =>
        cmd.type === "steer"
          ? { steering: entries, followUp: [] }
          : { steering: [], followUp: entries };
      // The queue lists the entry before the command is answered.
      frame({ type: "queue_update", ...queue([text]) });
      reply({ disposition: "queued" });
      void signal("steerQueued", { command: cmd.type, images: cmd.images ?? null })
        .then(() => {
          frame({ type: "queue_update", ...queue([]) });
          frame({ type: "message_start", message: userMessage(text) });
          frame({ type: "message_end", message: userMessage(text) });
          append({ type: "message", message: userMessage(text) });
          return signal("steerRead");
        })
        .catch(fail);
      break;
    }
    case "extension_ui_response": {
      const waiting = inputs.get(cmd.id);
      if (waiting) {
        inputs.delete(cmd.id);
        waiting(typeof cmd.value === "string" ? cmd.value : undefined);
      }
      if (approval.resolve && cmd.id === "approval") {
        approval.resolve(cmd.confirmed === true);
        delete approval.resolve;
      }
      if (scenario === "questions" && cmd.id === "question-1" && questions === 1) {
        questions++;
        await ui("question-2", "input", "Next answer");
      }
      break;
    }
    case "get_entries": {
      if (scenario !== "observe") {
        reply({ entries: session.entries, leafId: session.leaf });
        break;
      }
      historyRead++;
      const entry = historyRead === 3 ? "conflicting-native-item" : "assistant-native-8";
      await signal(historyRead === 1 ? "historyRead" : `historyReplay${historyRead}`);
      const message = assistant("toolUse", [{ type: "toolCall", id: "call-7" }]);
      reply({ entries: [{ type: "message", id: entry, parentId: null, message }], leafId: entry });
      if (historyRead < 3) frame({ type: "message_end", message });
      else frame({ type: "tool_execution_start", toolCallId: "proofs-drained" });
      break;
    }
    case "get_messages":
      reply({
        messages: branch(session.leaf).flatMap((e) => (e.type === "message" ? [e.message] : [])),
      });
      break;
    case "get_session_stats":
      if (narrow) {
        refuse("Unknown command");
        break;
      }
      reply({
        sessionId: session.id,
        sessionFile: session.file,
        tokens: { input: 18, output: 5, cacheRead: 0, cacheWrite: 0, total: 23 },
        cost: 0.0004,
      });
      break;
    case "compact":
      void compact(cmd.id, cmd.customInstructions ?? null).catch(fail);
      break;
    case "new_session": {
      const prior = session.id;
      // Other commands are still answered while the reset waits.
      void signal("newSession")
        .then((step) => {
          wrote("clear", prior);
          if (!step.cancelled) switchTo([]);
          // A dropped reply leaves the reset in place. Only its proof is lost.
          if (!step.drop) reply({ cancelled: step.cancelled === true });
        })
        .catch(fail);
      break;
    }
    case "fork": {
      const at = session.entries.find((e) => e.id === cmd.entryId);
      const source = { session: session.id, file: session.file, leaf: session.leaf };
      const step = await signal("forkRead", { entry: cmd.entryId, ...source });
      wrote("fork", typeof cmd.entryId === "string" ? cmd.entryId : null);
      if (!at || step.cancelled) {
        reply({ cancelled: true });
        break;
      }
      switchTo(branch(at.parentId));
      reply({ cancelled: false, text: "" });
      break;
    }
    case "clone":
      await signal("cloneRead", { session: session.id, file: session.file, leaf: session.leaf });
      wrote("clone", session.leaf);
      switchTo(branch(session.leaf));
      reply({ cancelled: false });
      break;
    case "abort":
      reply({});
      if (scenario === "observe") {
        for (let i = 0; i < 42; i++)
          frame({ type: "tool_execution_start", toolCallId: `older-window-${i}` });
      }
      frame({ type: "agent_settled", aborted: true });
      streaming = false;
      break;
    default:
      refuse("Unknown fixture command");
  }
}
// The fixture may already have stopped listening. The ledger row is written either way.
await signal("stdinClosed", { writes, streaming, session: session.id }).catch(() => {});

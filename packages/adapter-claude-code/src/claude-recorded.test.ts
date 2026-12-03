import { test, expect } from "bun:test";
import { join } from "node:path";
import * as v from "valibot";
import { AttemptIdSchema, DeliveryIdSchema, NativeSessionIdSchema } from "@kraka/protocol";
import type { AdapterEventPayload } from "@kraka/environment";
import type { ModelInfo, PermissionResult } from "@anthropic-ai/claude-agent-sdk";
import { ClaudeApprovals } from "./approvals";
import { claudeModelRows } from "./instance-services";
import { decodeClaudeCodeFrame, decodeClaudeSessionFrame, nativeInputIds } from "./native";
import {
  claudeSignInStartup,
  emptyClaudeTasks,
  linkClaudeTask,
  translateClaudeCodeFrame,
  translateClaudeTask,
  type ClaudeTurnState,
} from "./translate";

const folder = join(import.meta.dir, "../../../fixtures/executors/claude-code");
const recorded = [...new Bun.Glob("recorded-*.jsonl").scanSync({ cwd: folder })].sort();
type Row = { direction: string; frame: Record<string, unknown> };
async function rows(name: string): Promise<Row[]> {
  const text = await Bun.file(join(folder, `recorded-${name}.jsonl`)).text();
  return text
    .trim()
    .split("\n")
    .slice(1)
    .map((line) => JSON.parse(line));
}
const attemptId = v.parse(AttemptIdSchema, "attempt-recorded");
const native = (r: Row) =>
  r.direction === "fromExecutor" &&
  !("control" in r.frame) &&
  !("canUseTool" in r.frame) &&
  !("sdkError" in r.frame);
async function replay(name: string, steers: number[] = []) {
  const all = await rows(name);
  const events: AdapterEventPayload[] = [];
  const ends: AdapterEventPayload[] = [];
  let state = null as ClaudeTurnState | null,
    session = "",
    inputs = 0;
  const sent = all.filter((r) => r.direction === "toExecutor");
  for (const [seq, r] of all.entries()) {
    if (r.direction === "toExecutor") {
      const index = sent.indexOf(r);
      if (steers.includes(index) && state) {
        state = {
          ...state,
          steers: new Map(state.steers).set(String(r.frame.uuid), String(r.frame.uuid) as never),
        };
        continue;
      }
      const message = r.frame.message as { content: unknown };
      inputs++;
      state = {
        sessionId: v.parse(NativeSessionIdSchema, session || "pending"),
        attemptId,
        deliveryId: v.parse(DeliveryIdSchema, "delivery-" + inputs),
        input: {
          ...nativeInputIds(String(r.frame.uuid)),
          text: typeof message.content === "string" ? message.content : "",
        },
        received: false,
        answered: false,
        ended: false,
        blocks: new Map(),
        tools: new Map(),
        tasks: emptyClaudeTasks,
        account: "account-key",
        fresh: inputs === 1 && name !== "resume" && name !== "fork",
      };
      continue;
    }
    if (!native(r) || !state) continue;
    const observedAt = 1000 + seq;
    if (typeof r.frame.session_id === "string" && r.frame.session_id && !session) {
      session = r.frame.session_id;
      state = { ...state, sessionId: v.parse(NativeSessionIdSchema, session) };
    }
    const own = decodeClaudeSessionFrame(r.frame, observedAt);
    if (own) {
      if (own.kind === "task" && !state.ended) {
        const next = translateClaudeTask(own, state.tasks, { attemptId, root: state.input.root });
        const linked = linkClaudeTask(own, { ...state, tasks: next.tasks });
        state = linked.state;
        events.push(...next.events, ...linked.events);
      }
      continue;
    }
    const frame = decodeClaudeCodeFrame(r.frame, observedAt);
    if (!frame || frame.payload.kind === "init") continue;
    const next = translateClaudeCodeFrame(frame, state);
    state = next.state;
    events.push(...next.events);
    ends.push(...next.events.filter((e) => e.kind === "roundEnded"));
  }
  return { all, events, ends };
}
const of = <K extends AdapterEventPayload["kind"]>(events: AdapterEventPayload[], kind: K) =>
  events.filter((e): e is Extract<AdapterEventPayload, { kind: K }> => e.kind === kind);
const tools = (events: AdapterEventPayload[], phase: "started" | "progress" | "ended") =>
  of(events, "toolActivity").filter((e) => e.phase === phase);

test("every recorded Claude session decodes and every turn it answered ends", async () => {
  expect(recorded.length).toBe(22);
  for (const file of recorded) {
    const name = file.slice("recorded-".length, -".jsonl".length);
    const { all, ends } = await replay(name, name === "steer" ? [1] : []);
    const results = all.filter(
      (r) => native(r) && r.frame.type === "result" && r.frame.user_message_uuids !== undefined,
    );
    if (name === "unknown") continue;
    expect({ name, ends: ends.length }).toEqual({
      name,
      ends: name === "context" ? 2 : name === "interrupt" ? 2 : name === "agent" ? 1 : 1,
    });
    expect(results.length).toBeGreaterThanOrEqual(ends.length);
  }
}, 10000);

test("a block's final text keeps the item its deltas streamed into when the CLI sends one message per block", async () => {
  for (const name of ["thinking", "sessionrule", "tools", "shellodd"]) {
    const { events } = await replay(name);
    const deltas = of(events, "contentDelta");
    const finals = deltas.filter((d) => d.finalText !== null);
    expect(finals.length).toBeGreaterThan(0);
    for (const final of finals) {
      const streamed = deltas.filter((d) => d.itemId === final.itemId && d.finalText === null);
      if (streamed.length) expect(streamed.map((d) => d.text).join("")).toBe(final.finalText ?? "");
      expect(streamed.every((d) => d.role === final.role)).toBe(true);
    }
    expect(new Set(finals.map((f) => f.itemId)).size).toBe(finals.length);
  }
  const { events } = await replay("thinking");
  expect(of(events, "contentDelta").filter((d) => d.finalText !== null)).toEqual([
    {
      kind: "contentDelta",
      attemptId,
      itemId: "msg_011ChfNitD31G6VcGF49erqj/1" as never,
      role: "assistant",
      text: "",
      finalText: "391",
    },
  ]);
  const summarized = await replay("sessionrule");
  const reasoning = of(summarized.events, "contentDelta").filter((d) => d.role === "reasoning");
  expect(reasoning.some((d) => d.text.length > 0)).toBe(true);
  expect(reasoning.find((d) => d.finalText !== null)?.finalText).toContain("Both touch calls");
}, 10000);

test("text, thinking and tool calls arrive in the order the model produced them", async () => {
  const { events } = await replay("tools");
  const order = events.flatMap((e) =>
    e.kind === "toolActivity" && e.phase === "started"
      ? [e.tool?.name ?? ""]
      : e.kind === "contentDelta" && e.finalText !== null
        ? [e.role]
        : [],
  );
  expect(order).toEqual([
    "Bash",
    "Read",
    "Edit",
    "Write",
    "Glob",
    "Bash",
    "ToolSearch",
    "Bash",
    "assistant",
  ]);
}, 10000);

test("one usage step per model request and the round total are both reported", async () => {
  const { events } = await replay("thinking");
  const usage = of(events, "usageUpdated");
  expect(usage.map((u) => [u.scope, u.sourceId])).toEqual([
    ["step", "msg_011ChfNitD31G6VcGF49erqj"],
    ["round", "52632332-047a-474c-bffe-a6974e7d7400"],
  ]);
  expect(usage[0]).toMatchObject({
    model: "claude-haiku-5-5",
    counters: { uncachedInput: 2, cacheWrite: 16544, output: 112, reasoning: 109 },
  });
  expect(usage[1]).toMatchObject({
    counters: { reasoning: 109 },
    sessionCost: { total: 0.0034933000000000004, fresh: true },
  });
  const tools = await replay("tools");
  const steps = of(tools.events, "usageUpdated").filter((u) => u.scope === "step");
  expect(new Set(steps.map((s) => s.sourceId)).size).toBe(steps.length);
  expect(steps.length).toBe(9);
}, 10000);

test("a rate-limit event reports each subscription window as a quota row", async () => {
  const { events } = await replay("thinking");
  expect(of(events, "quotaUpdated")[0]).toEqual({
    kind: "quotaUpdated",
    attemptId,
    account: "account-key",
    windows: [
      {
        id: "five_hour",
        kind: "five_hour",
        unit: "percent",
        durationMinutes: 300,
        used: 1,
        remaining: 99,
        resetAt: 1796344800000,
      },
      {
        id: "seven_day",
        kind: "seven_day",
        unit: "percent",
        durationMinutes: 10080,
        used: 64,
        remaining: 36,
        resetAt: 1796464800000,
      },
    ],
  });
  const warned = decodeClaudeCodeFrame(
    {
      type: "rate_limit_event",
      uuid: "00000000-0000-4000-8000-0000000000a1",
      session_id: "00000000-0000-4000-8000-0000000000a2",
      rate_limit_info: {
        status: "allowed_warning",
        rateLimitType: "seven_day",
        utilization: 0.91,
        resetsAt: 1796464800,
        surpassedThreshold: 0.9,
      },
    },
    5,
  );
  expect(warned?.payload).toMatchObject({
    kind: "limit",
    warning: true,
    refused: false,
    windows: [{ id: "seven_day", used: 91, resetAt: 1796464800000 }],
  });
}, 10000);

test("built-in tools report their exit codes, files, counts and failures", async () => {
  const { events } = await replay("tools");
  const ended = tools(events, "ended");
  expect(ended.map((e) => [e.tool?.name, (e.output as { status: string }).status])).toEqual([
    ["Bash", "failed"],
    ["Read", "completed"],
    ["Edit", "completed"],
    ["Write", "completed"],
    ["Glob", "failed"],
    ["Bash", "completed"],
    ["ToolSearch", "completed"],
    ["Bash", "completed"],
  ]);
  expect(ended[0]?.output).toMatchObject({ exitCode: 3, text: "Exit code 3\nout\nerr" });
  expect(ended[5]?.output).toMatchObject({ exitCode: 0 });
  expect(ended[1]?.facts).toEqual({ startLine: 1, lineCount: 4 });
  expect(ended[2]?.changes).toEqual([
    {
      path: "/workspace/sample/notes.txt",
      change: "modified",
      destination: null,
      patch:
        "--- a/workspace/sample/notes.txt\n+++ b/workspace/sample/notes.txt\n@@ -1,3 +1,3 @@\n alpha\n-beta\n+BETA\n gamma\n",
    },
  ]);
  expect(ended[3]?.changes?.[0]).toMatchObject({
    change: "created",
    path: "/workspace/sample/new.txt",
  });
}, 10000);

test("bytes that are not UTF-8 and a line too long for the transcript stay bounded", async () => {
  const { events } = await replay("shellodd");
  const ended = tools(events, "ended");
  expect(ended.length).toBe(2);
  const [odd, long] = ended.map((e) => e.output as { text: string; truncated?: boolean });
  expect(odd?.text).toBe("a��b");
  expect(long?.truncated).toBe(true);
  expect(long?.text.length).toBeLessThan(4000);
}, 10000);

test("a background or foreground shell is not a child agent and its completion is noted", async () => {
  const { events } = await replay("background");
  expect(of(events, "childChanged")).toEqual([]);
  expect(tools(events, "progress").filter((e) => e.facts?.taskId)).toEqual([]);
  expect(tools(events, "ended")[0]?.facts).toMatchObject({ background: true });
  expect(
    of(events, "sessionObservation")
      .filter((e) => e.category === "toolActivity")
      .map((e) => e.redactedSummary),
  ).toEqual([
    'Background command "Run tick loop in background" completed (exit code 0)',
    "Wait 8 seconds",
  ]);
}, 10000);

test("a sub-agent is a child and its calls carry the call that started it", async () => {
  const { events } = await replay("web");
  expect(of(events, "childChanged").map((e) => [e.origin, e.state])).toEqual([
    ["nativeTask", "started"],
    ["nativeTask", "active"],
    ["nativeTask", "completed"],
  ]);
  const agent = tools(events, "started").find((e) => e.tool?.name === "Agent");
  const fetch = tools(events, "started").find((e) => e.tool?.name === "WebFetch");
  expect(fetch?.parentCallId).toBe(agent?.callId);
  const search = tools(events, "ended").find((e) => e.tool?.name === "WebSearch");
  expect(search?.facts?.sources?.length).toBeGreaterThan(0);
  expect(search?.parentCallId).toBeUndefined();
  const background = await replay("agent");
  expect(of(background.events, "childChanged")[0]).toMatchObject({ state: "started" });
}, 10000);

test("a notebook edit, an MCP tool and an image turn are recorded", async () => {
  const notebook = await replay("notebook");
  const edit = tools(notebook.events, "ended").find((e) => e.tool?.name === "NotebookEdit");
  expect(edit?.changes?.[0]?.patch).toContain("-print(1)\n+print(2)");
  const mcp = await replay("mcp");
  const add = tools(mcp.events, "ended").find((e) => e.tool?.name === "mcp__probe__add");
  expect(add?.output).toMatchObject({ text: "5", status: "completed" });
  const image = await replay("image");
  expect(of(image.ends, "roundEnded")[0]?.outcome.reason).toBe("completed");
}, 10000);

test("an interrupted turn stops and the next turn in the session completes", async () => {
  const { ends } = await replay("interrupt");
  expect(of(ends, "roundEnded").map((e) => e.outcome)).toEqual([
    { reason: "stopped", nativeReason: "aborted_tools" },
    { reason: "completed", nativeReason: "completed" },
  ]);
  for (const name of ["resume", "fork"]) {
    const resumed = await replay(name);
    expect(of(resumed.ends, "roundEnded")[0]?.outcome.reason).toBe("completed");
  }
}, 10000);

test("a message written while a tool runs is read by the same turn", async () => {
  const { events } = await replay("steer", [1]);
  expect(of(events, "steerRead").length).toBe(1);
  expect(of(events, "roundEnded").length).toBe(1);
}, 10000);

test("errors name their own evidence", async () => {
  const model = await replay("errors");
  expect(of(model.ends, "roundEnded")[0]?.outcome).toMatchObject({
    reason: "failed",
    nativeReason: "api_error",
    failure: { kind: "operationRejected" },
  });
  expect(of(model.events, "contextUpdated").filter((e) => e.usedTokens !== undefined)).toEqual([]);
  const turns = await replay("maxturns");
  expect(of(turns.ends, "roundEnded")[0]?.outcome).toEqual({
    reason: "failed",
    nativeReason: "max_turns",
    failure: { kind: "operationRejected", message: "Reached maximum number of turns (1)" },
  });
  const unknown = (await rows("unknown")).find((r) => native(r) && r.frame.type === "result");
  const frame = decodeClaudeCodeFrame(unknown?.frame, 1);
  expect(frame?.payload).toMatchObject({
    kind: "result",
    startup_failure_reason: "resume_target_not_found",
    errors: ["No conversation found with session ID: 00000000-0000-4000-8000-0000000000ff"],
  });
  expect(claudeSignInStartup("resume_target_not_found")).toBe(false);
  expect(claudeSignInStartup("gateway_signin_required")).toBe(true);
}, 10000);

test("manual compaction, a model switch and clear are read from the session", async () => {
  const all = (await rows("context")).filter(native);
  const own = all.flatMap((r) => {
    const frame = decodeClaudeSessionFrame(r.frame, 1);
    return frame ? [frame] : [];
  });
  expect(own.map((f) => f.kind)).toEqual(["boundary", "command", "reset", "command"]);
  expect(own[0]).toMatchObject({ manual: true, beforeTokens: 16396, afterTokens: 4345 });
  expect(own[2]).toMatchObject({
    cleared: true,
    nativeSessionId: "b113a01d-2512-40ed-9642-13ee8622280e",
  });
  const control = (await rows("context")).flatMap((r) =>
    r.frame.control === "contextBefore" ? [r.frame.reply] : [],
  );
  expect(control[0]).toMatchObject({ maxTokens: 1000000, autoCompactThreshold: 967000 });
}, 10000);

test("the model catalogue offers each model's effort levels", async () => {
  const reply = (await rows("effort")).find((r) => r.frame.control === "models")?.frame
    .reply as ModelInfo[];
  const rows_ = claudeModelRows(reply, "haiku");
  expect(rows_.find((m) => m.id === "default")).toMatchObject({
    slug: "claude-opus-5-5",
    options: { effort: { kind: "enum", values: ["low", "medium", "high", "xhigh", "max"] } },
  });
  expect(rows_.find((m) => m.id === "haiku")?.isDefault).toBe(true);
}, 10000);

function approvals(ceiling: string) {
  const published: AdapterEventPayload[] = [];
  const binding = {
    family: "claude-code" as const,
    instanceId: "claude" as never,
    nativeSessionId: v.parse(NativeSessionIdSchema, "00000000-0000-4000-8000-0000000000b1"),
    epoch: 1,
  };
  return {
    published,
    binding,
    gate: new ClaudeApprovals(binding, attemptId, (_, e) => published.push(e), ceiling),
  };
}
async function asked(name: string, tool: string) {
  const row = (await rows(name)).find(
    (r) => (r.frame.canUseTool as { name?: string } | undefined)?.name === tool,
  );
  return row?.frame.canUseTool as {
    name: string;
    input: Record<string, unknown>;
    opts: Record<string, unknown>;
  };
}

test("an edit offers allow for the session only within the ceiling and applies it natively", async () => {
  const call = await asked("approval", "Write");
  const open = (ceiling: string) => {
    const a = approvals(ceiling);
    const answer = a.gate.open(call.name, call.input, {
      ...(call.opts as { requestId: string; toolUseID: string }),
      signal: new AbortController().signal,
    });
    return { ...a, answer };
  };
  const low = open("ask");
  const lowBody = of(low.published, "requestOpened")[0]?.body;
  expect(lowBody?.kind === "approval" && lowBody.choices.map((c) => c.key)).toEqual([
    "allow",
    "deny",
  ]);
  const high = open("edits");
  const opened = of(high.published, "requestOpened")[0];
  expect(opened?.body.kind === "approval" && opened.body.choices.map((c) => c.scope)).toEqual([
    "once",
    "session",
    "once",
  ]);
  expect(
    high.gate.resolveTool({
      binding: high.binding,
      requestId: opened!.requestId,
      toolUseId: opened!.nativeNode!,
      deliveryId: v.parse(DeliveryIdSchema, "delivery-session"),
      answer: { kind: "approval", decision: "allow", choiceKey: "allowSession", scope: "session" },
    }).kind,
  ).toBe("ok");
  expect(await high.answer).toEqual({
    behavior: "allow",
    updatedInput: call.input,
    updatedPermissions: [{ type: "setMode", mode: "acceptEdits", destination: "session" }],
  } satisfies PermissionResult);
  expect(of(high.published, "permissionApplied")[0]).toMatchObject({ mode: "edits" });
}, 10000);

test("a question with a multi-select and a rejected plan travel as the CLI asked them", async () => {
  const question = await asked("ask", "AskUserQuestion");
  const a = approvals("ask");
  const answer = a.gate.open(question.name, question.input, {
    ...(question.opts as { requestId: string; toolUseID: string }),
    signal: new AbortController().signal,
  });
  const opened = of(a.published, "requestOpened")[0];
  expect(opened?.body.kind === "question" && opened.body.questions.map((q) => q.multiple)).toEqual([
    false,
    true,
  ]);
  a.gate.resolveTool({
    binding: a.binding,
    requestId: opened!.requestId,
    toolUseId: opened!.nativeNode!,
    deliveryId: v.parse(DeliveryIdSchema, "delivery-question"),
    answer: {
      kind: "question",
      answers: [
        { questionKey: "1", answer: "blue" },
        { questionKey: "2", answer: "S, L" },
      ],
    },
  });
  expect(await answer).toMatchObject({
    behavior: "allow",
    updatedInput: { answers: { "Colour?": "blue", "Sizes?": "S, L" } },
  });
  const plan = await asked("plan", "ExitPlanMode");
  const p = approvals("ask");
  void p.gate.open(plan.name, plan.input, {
    ...(plan.opts as { requestId: string; toolUseID: string }),
    signal: new AbortController().signal,
  });
  const body = of(p.published, "requestOpened")[0]?.body;
  expect(body?.kind === "approval" && body.tool).toBe("other");
  expect(body?.kind === "approval" && body.detail?.plan).toContain("# Plan: Create hello.txt");
}, 10000);

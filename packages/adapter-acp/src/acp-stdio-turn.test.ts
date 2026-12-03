import { expect, test } from "bun:test";
import * as v from "valibot";
import {
  AttemptIdSchema,
  DeliveryIdSchema,
  NativeRootTurnIdSchema,
  NativeSessionIdSchema,
  NativeItemIdSchema,
} from "@kraka/protocol";
import type { AcpTransport, AcpConnection } from "./acp";
import { AcpDuplex } from "./rpc";
import { reversePermission, sessionUpdate } from "./native";
import { emptyLive, translateAcpFrame, translateAcpUpdate, type AcpLiveState } from "./translate";
import { decodeAcpLines } from "./transport";
import { settled } from "../../../tools/fixtures/shared/settled";

test("Two directions may use the same RPC ID", async () => {
  let input!: ReadableStreamDefaultController<unknown>;
  const inbox = new ReadableStream<unknown>({
    start(controller) {
      input = controller;
    },
  });
  const conn = { connection: {} };
  const sent: unknown[] = [];
  const transport: AcpTransport<AcpConnection> = {
    open: async () => ({ kind: "ok", value: conn }),
    send: async (_c, f) => {
      sent.push(f);
      return { kind: "ok", value: undefined };
    },
    async *frames() {
      let n = 0;
      for await (const frame of inbox) yield { cursor: String(++n), frame };
    },
    close: async () => {
      input.close();
      return { kind: "ok", value: undefined };
    },
  };
  const rpc = new AcpDuplex(transport, conn);
  const reverse = Promise.withResolvers<void>();
  rpc.onCall = (c) => {
    void rpc.reply(c.id, { result: { selected: "once" } }).then(reverse.resolve, reverse.reject);
    return true;
  };
  const numeric = rpc.request("numeric", {}, { id: 3 });
  const string = rpc.request("string", {}, { id: "3" });
  input.enqueue({ jsonrpc: "2.0", method: "reverse", params: {}, id: 3 });
  await reverse.promise;
  input.enqueue({ jsonrpc: "2.0", result: "string reply", id: "3" });
  input.enqueue({ jsonrpc: "2.0", result: "numeric reply", id: 3 });
  expect(await numeric.reply).toMatchObject({ id: 3, result: "numeric reply" });
  expect(await string.reply).toMatchObject({ id: "3", result: "string reply" });
  expect(sent[2]).toEqual({ jsonrpc: "2.0", id: 3, result: { selected: "once" } });
  await rpc.close();
  await rpc.reader;
}, 30000);
test("A late prompt result keeps the start time absent", () => {
  const sessionId = v.parse(NativeSessionIdSchema, "session");
  const state = {
    sessionId,
    root: v.parse(NativeRootTurnIdSchema, "root"),
    itemId: v.parse(NativeItemIdSchema, "input"),
    attemptId: v.parse(AttemptIdSchema, "attempt"),
    deliveryId: v.parse(DeliveryIdSchema, "delivery"),
    cancelled: false,
    ended: false,
  };
  const first = translateAcpFrame({ stopReason: "end_turn", observedAt: 123 }, state);
  const again = translateAcpFrame({ stopReason: "end_turn", observedAt: 127 }, first.state);
  expect([...first.events, ...again.events].map((e) => e.kind)).toEqual([
    "deliveryReceived",
    "roundEnded",
  ]);
  expect(first.events[1]).toMatchObject({
    endedAt: 123,
    endTimeEvidence: { source: "environmentObserved", environmentObservedAt: 123 },
    outcome: { reason: "completed" },
  });
}, 30000);
test("A partial final line reports a protocol failure", async () => {
  const bytes = Buffer.from('"苔"\r\n{"partial"');
  async function* chunks() {
    yield bytes.subarray(0, 2);
    yield bytes.subarray(2);
  }
  const reader = decodeAcpLines(chunks());
  expect(await reader.next()).toEqual({ value: "苔", done: false });
  expect(await settled(reader.next())).toThrow("Partial final ACP frame");
}, 30000);

const attempt = v.parse(AttemptIdSchema, "attempt");
const turnRoot = v.parse(NativeRootTurnIdSchema, "root");
function play(updates: readonly Record<string, unknown>[], start?: AcpLiveState) {
  let state = start ?? { ...emptyLive(attempt, "key"), root: turnRoot };
  const events = updates.flatMap((body, index) => {
    const decoded = sessionUpdate({ sessionId: "session", update: body });
    const out = translateAcpUpdate(decoded.update, state, { cursor: String(index), observedAt: 5 });
    state = out.state;
    return out.events;
  });
  return { events, state };
}

test("A tool call names its title and category, streams its output and keeps its name", () => {
  const text = (value: string) => ({ type: "content", content: { type: "text", text: value } });
  const { events } = play([
    {
      sessionUpdate: "tool_call",
      toolCallId: "call",
      status: "pending",
      title: "Read the notes",
      kind: "read",
      locations: [{ path: "notes/outline.md", line: 3 }, { line: 4 }],
    },
    {
      sessionUpdate: "tool_call_update",
      toolCallId: "call",
      status: "in_progress",
      content: [text("a")],
    },
    { sessionUpdate: "tool_call_update", toolCallId: "call", content: [text("a"), text("b")] },
    { sessionUpdate: "tool_call_update", toolCallId: "call", status: "completed" },
  ]);
  expect(events).toMatchObject([
    {
      kind: "toolActivity",
      phase: "started",
      tool: { name: "Read the notes", hint: "read" },
      facts: { startLine: 3 },
      input: { command: "Read the notes", paths: ["notes/outline.md"] },
      output: null,
    },
    { phase: "progress", tool: { name: "Read the notes", hint: "read" }, output: { text: "a" } },
    { phase: "progress", output: { text: "b" } },
    { phase: "ended", output: { text: "ab", status: "completed" } },
  ]);
}, 30000);

test("Every ACP tool kind maps to a tool kind and unknown kinds fall back to other", () => {
  const kinds = [
    "read",
    "edit",
    "delete",
    "move",
    "search",
    "execute",
    "think",
    "fetch",
    "switch_mode",
    "other",
    "novel",
  ];
  const hints = kinds.map((kind) => {
    const { events } = play([
      { sessionUpdate: "tool_call", toolCallId: kind, title: "t", kind, status: "pending" },
    ]);
    return (events[0] as { tool?: { hint?: string } }).tool?.hint;
  });
  expect(hints).toEqual([
    "read",
    "edit",
    "edit",
    "edit",
    "search",
    "command",
    "other",
    "fetch",
    "plan",
    "other",
    "other",
  ]);
}, 30000);

test("A completed edit carries its diff as an attributed patch, and a command its exit code and streams", () => {
  const { events } = play([
    {
      sessionUpdate: "tool_call",
      toolCallId: "edit",
      title: "Edit a.ts",
      kind: "edit",
      status: "pending",
      content: [
        { type: "diff", path: "/w/a.ts", oldText: "one\ntwo\nthree\n", newText: "one\n2\nthree\n" },
      ],
    },
    { sessionUpdate: "tool_call_update", toolCallId: "edit", status: "completed" },
    {
      sessionUpdate: "tool_call",
      toolCallId: "new",
      title: "Write b.ts",
      kind: "edit",
      status: "pending",
    },
    {
      sessionUpdate: "tool_call_update",
      toolCallId: "new",
      status: "completed",
      content: [{ type: "diff", path: "/w/b.ts", oldText: null, newText: "x\n" }],
    },
    {
      sessionUpdate: "tool_call",
      toolCallId: "run",
      title: "bun test",
      kind: "execute",
      status: "pending",
      rawInput: { command: "bun test", cwd: "/w" },
    },
    {
      sessionUpdate: "tool_call_update",
      toolCallId: "run",
      status: "failed",
      rawOutput: { exitCode: 1, stdout: "1 fail", stderr: "boom" },
    },
  ]);
  expect(events[0]).not.toHaveProperty("changes");
  expect(events[1]).toMatchObject({
    phase: "ended",
    changes: [
      {
        path: "/w/a.ts",
        change: "modified",
        destination: null,
        patch: "--- a//w/a.ts\n+++ b//w/a.ts\n@@ -1,3 +1,3 @@\n one\n-two\n+2\n three\n",
      },
    ],
  });
  expect(events[3]).toMatchObject({
    changes: [
      {
        path: "/w/b.ts",
        change: "created",
        patch: "--- /dev/null\n+++ b//w/b.ts\n@@ -0,0 +1,1 @@\n+x\n",
      },
    ],
  });
  expect(events[4]).toMatchObject({
    facts: { cwd: "/w" },
    input: { command: "bun test", cwd: "/w" },
  });
  expect(events[5]).toMatchObject({
    phase: "ended",
    facts: { streams: { stdout: "1 fail", stderr: "boom" } },
    output: { status: "failed", exitCode: 1 },
  });
}, 30000);

test("Plans, usage, cost, notices, modes, titles and unknown kinds become events in arrival order", () => {
  const { events } = play([
    {
      sessionUpdate: "plan",
      entries: [
        { content: "Read", priority: "high", status: "completed" },
        { content: "Fix", priority: "low", status: "in_progress" },
      ],
    },
    { sessionUpdate: "plan_update", plan: { type: "markdown", planId: "p2", content: "# Plan" } },
    { sessionUpdate: "plan_removed", planId: "plan" },
    { sessionUpdate: "plan_removed", planId: "never" },
    {
      sessionUpdate: "usage_update",
      used: 1200,
      size: 200000,
      cost: { amount: 0.25, currency: "USD" },
    },
    { sessionUpdate: "usage_update", used: 1300, size: 200000 },
    {
      sessionUpdate: "notice",
      severity: "warning",
      title: "Slow network",
      description: "Retrying",
    },
    { sessionUpdate: "current_mode_update", currentModeId: "plan" },
    { sessionUpdate: "session_info_update", title: "Fix the build" },
    {
      sessionUpdate: "agent_message_chunk",
      content: { type: "image", data: "AA==", mimeType: "image/png" },
    },
    { sessionUpdate: "future_kind", anything: true },
    { sessionUpdate: "usage_update", used: "many" },
  ]);
  expect(events.map((e) => e.kind)).toEqual([
    "planChanged",
    "planChanged",
    "planChanged",
    "contextUpdated",
    "usageUpdated",
    "contextUpdated",
    "sessionObservation",
    "sessionObservation",
    "sessionObservation",
    "sessionObservation",
    "sessionObservation",
    "sessionObservation",
  ]);
  expect(events[0]).toMatchObject({
    items: [
      { id: "plan:0", text: "Read", state: "complete" },
      { id: "plan:1", text: "Fix", state: "active" },
    ],
  });
  expect(events[2]).toMatchObject({ items: [{ id: "p2:markdown", text: "# Plan" }] });
  expect(events[3]).toMatchObject({ usedTokens: 1200, windowTokens: 200000 });
  expect(events[4]).toMatchObject({
    scope: "session",
    cost: null,
    currency: "USD",
    priceSource: "reported",
    sessionCost: { total: 0.25, fresh: false },
  });
  expect(events.slice(6).map((e) => (e as { redactedSummary: string }).redactedSummary)).toEqual([
    "warning: Slow network. Retrying",
    'The agent is now in its "plan" mode.',
    'The agent titled the session "Fix the build".',
    "The agent sent image content (image/png) that is not shown as text.",
    'The agent sent a session update of kind "future_kind" that this client does not recognise; the turn continues.',
    'The agent sent a "usage_update" update this client could not read; it was skipped and the turn continues.',
  ]);
}, 30000);

test("Messages and tools outside a live prompt are not attributed to a round", () => {
  const idle = emptyLive(attempt, "key");
  const { events } = play(
    [
      { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "late" } },
      { sessionUpdate: "tool_call", toolCallId: "late", title: "t", status: "pending" },
      { sessionUpdate: "user_message_chunk", content: { type: "text", text: "echo" } },
      { sessionUpdate: "usage_update", used: 1, size: 2 },
    ],
    idle,
  );
  expect(events.map((e) => e.kind)).toEqual(["contextUpdated"]);
}, 30000);

test("A prompt result's usage is counted for the round and its stop reasons are classified", () => {
  const state = {
    sessionId: v.parse(NativeSessionIdSchema, "session"),
    root: turnRoot,
    itemId: v.parse(NativeItemIdSchema, "input"),
    attemptId: attempt,
    deliveryId: v.parse(DeliveryIdSchema, "delivery"),
    cancelled: false,
    ended: false,
  };
  const usage = {
    total: 30,
    input: 10,
    output: 15,
    thought: 5,
    cachedRead: null,
    cachedWrite: null,
  };
  const done = translateAcpFrame(
    { stopReason: "end_turn", observedAt: 1, usage, sourceId: "u" },
    state,
  );
  expect(done.events[0]).toMatchObject({
    kind: "usageUpdated",
    scope: "round",
    counters: { uncachedInput: 10, output: 15, reasoning: 5, total: 30 },
  });
  const outcome = (frame: Parameters<typeof translateAcpFrame>[0]) =>
    (translateAcpFrame(frame, state).events.at(-1) as { outcome: unknown }).outcome;
  expect(outcome({ stopReason: "refusal", observedAt: 1 })).toMatchObject({
    reason: "failed",
    nativeReason: "refusal",
  });
  expect(outcome({ stopReason: "max_tokens", observedAt: 1 })).toMatchObject({ reason: "failed" });
  expect(outcome({ stopReason: "novel", observedAt: 1 })).toMatchObject({ reason: "unknown" });
  expect(
    outcome({
      code: -32603,
      observedAt: 1,
      safeMessage: "x",
      detail: "RESOURCE_EXHAUSTED: quota exceeded",
    }),
  ).toMatchObject({ failure: { kind: "usageLimit", resetAt: null } });
  expect(outcome({ code: -32000, observedAt: 1, safeMessage: "sign in" })).toMatchObject({
    failure: { kind: "authentication" },
  });
  expect(
    outcome({ code: -32603, observedAt: 1, safeMessage: "x", detail: "disk full" }),
  ).toMatchObject({
    failure: { kind: "operationRejected" },
  });
}, 30000);

test("Permission options of all four kinds map to scopes, and any tool kind is asked", () => {
  const options = [
    { optionId: "yes", kind: "allow_once", name: "Allow" },
    { optionId: "always", kind: "allow_always", name: "Always" },
    { optionId: "no", kind: "reject_once", name: "Reject" },
    { optionId: "never", kind: "reject_always", name: "Never" },
    { optionId: "odd", kind: "future", name: "Odd" },
  ];
  const asked = (toolCall: Record<string, unknown>, list: unknown[] = options) =>
    reversePermission(
      { sessionId: "session", toolCall: { toolCallId: "call", ...toolCall }, options: list },
      7,
    );
  expect(
    asked({ kind: "execute", title: "Run", rawInput: { command: ["bun", "test"], cwd: "/repo" } }),
  ).toMatchObject({
    allowOnce: "yes",
    choices: [
      { choiceKey: "yes", decision: "allow", scope: "once" },
      { choiceKey: "always", decision: "allow", scope: "session" },
      { choiceKey: "no", decision: "deny", scope: "once" },
      { choiceKey: "never", decision: "deny", scope: "session" },
    ],
    payload: {
      body: { kind: "approval", tool: "command", detail: { command: "bun test", cwd: "/repo" } },
      approval: { permission: "term.input" },
    },
  });
  expect(
    asked({
      kind: "edit",
      locations: [{ path: "a.ts" }, { path: "" }, { path: 3 }],
      content: [{ type: "diff", path: "b.ts", oldText: "x", newText: "y" }],
    })?.payload,
  ).toMatchObject({ body: { tool: "file", detail: { command: null, paths: ["a.ts", "b.ts"] } } });
  expect(asked({ kind: "fetch", title: "Fetch a page" })?.payload).toMatchObject({
    body: { tool: "other", detail: { title: "Fetch a page" } },
    approval: { permission: "workspace.change" },
  });
  expect(asked({})?.payload?.body).toMatchObject({ tool: "other" });
  expect(
    asked({ kind: "edit" }, [{ optionId: "odd", kind: "future", name: "Odd" }])?.payload,
  ).toBeNull();
}, 30000);

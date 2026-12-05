import { expect, test } from "bun:test";
import * as v from "valibot";
import type { AdapterEventPayload } from "@kraka/environment";
import {
  AttemptIdSchema,
  ExecutorInstanceIdSchema,
  NativeItemIdSchema,
  NativeRootTurnIdSchema,
  NativeSessionIdSchema,
} from "@kraka/protocol";
import tools from "../../../fixtures/executors/pi/recorded-tools.jsonl" with { type: "text" };
import approval from "../../../fixtures/executors/pi/recorded-approval-steer.jsonl" with {
  type: "text",
};
import errors from "../../../fixtures/executors/pi/recorded-errors.jsonl" with { type: "text" };
import compact from "../../../fixtures/executors/pi/recorded-compact.jsonl" with { type: "text" };
import { compactionSchema, parsePiLine, statsSchema } from "../src/native";
import {
  classifyPiError,
  joinPiCompaction,
  translatePiFrame,
  type PiState,
} from "../src/translate";
import { parsePiVersion, piThinkingLevels } from "../src/discovery";

type Row = { kind: string; direction?: string; frame?: { type?: string; message?: string } };
const attemptId = v.parse(AttemptIdSchema, "attempt");
function replay(recording: string, approvalTitle = "Kraka marker") {
  const rows = recording
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Row);
  let state: PiState = {
    binding: {
      family: "pi",
      instanceId: v.parse(ExecutorInstanceIdSchema, "pi"),
      nativeSessionId: v.parse(NativeSessionIdSchema, "session"),
      epoch: 1,
    },
    prompt: null,
    root: null,
    lastAssistantReason: null,
    contextWindow: 64000,
    messagePosition: null,
    approvalTitle,
    displayId: (message, block) => v.parse(NativeItemIdSchema, `pi:1:${message}:${block}`),
  };
  const events: AdapterEventPayload[] = [];
  let rounds = 0,
    position = 0;
  for (const row of rows) {
    if (row.kind !== "frame" || !row.frame) continue;
    position++;
    if (row.direction === "toExecutor") {
      if (row.frame.type === "prompt" && !state.prompt)
        state = {
          ...state,
          prompt: {
            attemptId,
            rootId: v.parse(NativeRootTurnIdSchema, `root-${++rounds}`),
            disposition: "started",
            text: row.frame.message ?? "",
            queue: "unseen",
            beganAt: null,
          },
        };
      continue;
    }
    const event = parsePiLine(JSON.stringify(row.frame));
    if (!event || event.type === "response") continue;
    const written =
      event.type === "tool_execution_start" && event.toolName === "write" ? false : undefined;
    const result = translatePiFrame(
      {
        event,
        position,
        observedAt: 1_000 * position,
        ...(written === false ? { fileExisted: false } : {}),
      },
      state,
    );
    state = result.state;
    events.push(...result.events);
  }
  return events;
}
const of = <K extends AdapterEventPayload["kind"]>(events: AdapterEventPayload[], kind: K) =>
  events.filter((p): p is Extract<AdapterEventPayload, { kind: K }> => p.kind === kind);

test("Recorded Pi 1.8.0 tools become tool activities with exit codes, patches and truncation", () => {
  const events = replay(tools);
  expect(of(events, "sessionObservation")).toEqual([]);
  const ended = of(events, "toolActivity").filter((p) => p.phase === "ended");
  const byCall = Object.fromEntries(ended.map((p) => [p.callId, p]));
  expect(ended.map((p) => p.tool?.name)).toEqual([
    "ls",
    "bash",
    "find",
    "read",
    "grep",
    "write",
    "edit",
    "bash",
  ]);
  expect(byCall.call_1_0?.output).toEqual({
    text: "out\nerr\n\n\nCommand exited with code 3",
    status: "failed",
    exitCode: 3,
  });
  expect(byCall.call_1_0?.tool).toEqual({ name: "bash", hint: "command" });
  expect(byCall.call_2_2?.output).toMatchObject({ status: "failed" });
  expect(byCall.call_3_0?.changes).toEqual([
    {
      path: "notes.txt",
      change: "modified",
      destination: null,
      patch: "--- notes.txt\n+++ notes.txt\n@@ -1,2 +1,2 @@\n alpha\n-beta\n+gamma\n",
    },
  ]);
  expect(byCall.call_3_1?.changes).toEqual([
    { path: "new.txt", change: "created", destination: null, patch: null },
  ]);
  expect(byCall.call_4_0?.output).toMatchObject({
    status: "completed",
    exitCode: 0,
    truncated: true,
    fullOutputPath: expect.stringMatching(/^\/tmp\/pi-bash-[0-9a-f]+\.log$/),
  });
  expect(byCall.call_1_0?.facts).toEqual({ durationMs: 8 });
  const progress = of(events, "toolActivity").filter(
    (p) => p.phase === "progress" && p.callId === "call_1_0",
  );
  expect(progress.at(-1)?.output).toEqual({ text: "out\nerr\n" });
  const started = of(events, "toolActivity").filter((p) => p.phase === "started");
  expect(started[0]).toMatchObject({ callId: "call_1_0", input: { command: expect.any(String) } });
  expect(of(events, "fileChanged")).toEqual([]);
  expect(of(events, "contentDelta").some((p) => p.role === "reasoning")).toBe(true);
  expect(of(events, "usageUpdated")[0]).toMatchObject({
    model: "stub/stub-model",
    counters: { uncachedInput: 1001, cacheRead: 200, output: 40, reasoning: 7, total: 1241 },
    priceSource: "estimated",
    currency: "USD",
  });
  expect(of(events, "contextUpdated")[0]).toMatchObject({ usedTokens: 1241, windowTokens: 64000 });
  expect(of(events, "roundEnded").map((p) => p.outcome)).toEqual([
    { reason: "completed", nativeReason: "stop" },
  ]);
}, 10_000);

test("Native order is kept: text before the tool calls of the same step", () => {
  const kinds = replay(tools).flatMap((p) =>
    p.kind === "contentDelta"
      ? [`text:${p.role}`]
      : p.kind === "toolActivity"
        ? [`tool:${p.phase}`]
        : [],
  );
  const firstTool = kinds.indexOf("tool:started");
  expect(kinds.slice(0, firstTool).every((k) => k.startsWith("text:"))).toBe(true);
  expect(kinds.lastIndexOf("text:assistant")).toBeGreaterThan(kinds.lastIndexOf("tool:ended"));
}, 10_000);

test("A recorded policy confirmation opens an approval and the queued inputs keep one round", () => {
  const events = replay(approval);
  expect(of(events, "requestOpened")).toMatchObject([
    {
      body: { kind: "approval", tool: "command", detail: { command: "sleep 1; echo slow" } },
      approval: { permission: "term.input" },
    },
  ]);
  expect(of(events, "roundEnded").map((p) => p.outcome.reason)).toEqual(["completed"]);
}, 10_000);

test("Recorded aborts and provider errors end rounds with classified failures", () => {
  const outcomes = of(replay(errors), "roundEnded").map((p) => ({
    outcome: p.outcome,
    endedAt: p.endedAt,
  }));
  expect(outcomes.map((o) => o.outcome.reason)).toEqual([
    "stopped",
    "completed",
    "failed",
    "failed",
    "failed",
  ]);
  const [, , rate, auth, overflow] = outcomes;
  expect(rate?.outcome).toMatchObject({
    failure: { kind: "usageLimit", resetAt: (rate?.endedAt ?? 0) + 20_000 },
  });
  expect(auth?.outcome).toMatchObject({ failure: { kind: "authentication" } });
  expect(overflow?.outcome).toMatchObject({
    failure: { kind: "operationRejected", message: expect.stringContaining("Context overflow") },
  });
}, 10_000);

test("A recorded manual compaction carries its token counts, and statistics their context fill", () => {
  const rows = compact
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { frame?: { command?: string; data?: unknown } });
  const reply = rows.find((r) => r.frame?.command === "compact")?.frame?.data;
  const result = v.parse(compactionSchema, reply);
  expect(joinPiCompaction({ reply: result, event: result, stored: null }, 5)).toEqual({
    kind: "completed",
    completedAt: 5,
    summary: "## Goal\nSummary of the work.",
    firstKeptEntryId: "4284a3ea",
    beforeTokens: 1242,
    afterTokens: 1913,
  });
  const stats = rows
    .filter((r) => r.frame?.command === "get_session_stats")
    .map((r) => v.parse(statsSchema, r.frame?.data));
  expect(stats.map((s) => s.contextUsage)).toEqual([
    { tokens: null, contextWindow: 64000, percent: null },
    { tokens: 1244, contextWindow: 64000, percent: 1.94375 },
  ]);
}, 10_000);

test("Pi records the adapter cannot read are surfaced without ending the session", () => {
  expect(parsePiLine("not json")).toEqual({
    type: "unrecognized",
    nativeType: null,
    malformed: true,
  });
  expect(parsePiLine('{"type":"brand_new_event","x":1}')).toEqual({
    type: "unrecognized",
    nativeType: "brand_new_event",
    malformed: false,
  });
  expect(parsePiLine('{"type":"tool_execution_start"}')).toEqual({
    type: "unrecognized",
    nativeType: "tool_execution_start",
    malformed: true,
  });
  expect(parsePiLine('{"type":"turn_start"}')).toBeNull();
  expect(
    parsePiLine('{"type":"extension_ui_request","id":"n","method":"notify","message":"hi"}'),
  ).toBeNull();
  expect(
    parsePiLine('{"type":"response","command":"parse","success":false,"error":"Failed to parse"}'),
  ).toMatchObject({ type: "response", success: false, error: "Failed to parse" });
}, 5_000);

test("Pi error text is classified into failure kinds", () => {
  expect(classifyPiError("401: invalid key", 0)).toMatchObject({ kind: "authentication" });
  expect(classifyPiError("429: Rate limit reached, retry after 2m", 10)).toEqual({
    kind: "usageLimit",
    resetAt: 120_010,
  });
  expect(classifyPiError("429: Too many requests", 0)).toMatchObject({ kind: "operationRejected" });
  expect(classifyPiError("insufficient_quota", 0)).toEqual({ kind: "usageLimit", resetAt: null });
  expect(classifyPiError("fetch failed: ECONNREFUSED", 0)).toMatchObject({
    kind: "transportError",
  });
  expect(classifyPiError("404: model_not_found", 0)).toMatchObject({ kind: "operationRejected" });
  expect(classifyPiError("something odd", 0)).toEqual({
    kind: "unknown",
    message: "something odd",
  });
}, 5_000);

test("Pi versions and thinking levels follow Pi's own rules", () => {
  expect(parsePiVersion("1.8.0\n")).toBe("1.8.0");
  expect(parsePiVersion("pi v1.8.0")).toBe("1.8.0");
  expect(parsePiVersion("Pi is great")).toBeNull();
  expect(piThinkingLevels({ reasoning: false })).toEqual([]);
  expect(piThinkingLevels({ reasoning: true })).toEqual([
    "off",
    "minimal",
    "low",
    "medium",
    "high",
  ]);
  expect(
    piThinkingLevels({ reasoning: true, thinkingLevelMap: { minimal: null, max: "max" } }),
  ).toEqual(["off", "low", "medium", "high", "max"]);
}, 5_000);

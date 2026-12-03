import { expect, test } from "bun:test";
import * as v from "valibot";
import {
  NativeItemIdSchema,
  NativeRootTurnIdSchema,
  NativeSessionIdSchema,
  AttemptIdSchema,
  DeliveryIdSchema,
} from "@kraka/protocol";
import { notification } from "./native";
import { readLines } from "./stdio";
import { type CodexTurnState, translateCodexFrame } from "./translate";
import { settled } from "../../../tools/fixtures/shared/settled";
const sessionId = v.parse(NativeSessionIdSchema, "thread"),
  root = v.parse(NativeRootTurnIdSchema, "root");
function initial(): CodexTurnState {
  return {
    sessionId,
    root,
    attemptId: v.parse(AttemptIdSchema, "attempt"),
    deliveryId: v.parse(DeliveryIdSchema, "delivery"),
    startedAt: null,
    received: false,
    ended: false,
    finals: new Set(),
    tools: new Set(),
    terminal: null,
  };
}
function run(method: string, params: unknown, state = initial(), clock: number | null = null) {
  const frame = notification(method, params, []);
  if (!frame) throw new Error("Missing native frame");
  return translateCodexFrame(frame, state, clock);
}
const target = { threadId: sessionId, turnId: root };
const complete = (time: unknown, id: string = root, threadId: string = sessionId) => ({
  threadId,
  turn: { id, rootTurnId: id, status: "completed", completedAt: time },
});
test("a response alone cannot start a round; receipt needs this delivery and a native user item", () => {
  expect(notification("turn/start", { turn: { id: root } }, [])).toBeNull();
  const user = { type: "userMessage", id: "item", clientId: null };
  expect(run("item/started", { ...target, item: user }).events).toBeEmpty();
  const received = run("item/completed", { ...target, item: { ...user, clientId: "delivery" } });
  expect(received.events).toMatchObject([
    { kind: "deliveryReceived", deliveryId: "delivery", receipt: { sessionId, itemId: "item" } },
  ]);
  expect(
    run("item/completed", { ...target, item: { ...user, clientId: "delivery" } }, received.state)
      .events,
  ).toBeEmpty();
}, 30000);
test("a repeated final replaces fragments exactly once, and a foreign root or thread cannot settle", () => {
  const final = { ...target, item: { type: "agentMessage", id: "msg", text: "a b" } };
  const first = run("item/completed", final);
  expect(first.events).toMatchObject([{ kind: "contentDelta", text: "", finalText: "a b" }]);
  expect(run("item/completed", final, first.state).events).toBeEmpty();
  expect(run("turn/completed", complete(123, "other")).events).toBeEmpty();
  expect(run("turn/completed", complete(123, root, "elsewhere")).events).toBeEmpty();
}, 30000);
test("invalid native end holds the matching terminal for history and preserves its independently observed time", () => {
  for (const observed of [null, 1777777777777]) {
    for (const time of [undefined, null, -1, 1e19, 0.00001]) {
      const held = run("turn/completed", complete(time), initial(), observed);
      expect(held.lookup).toBe(true);
      expect(held.events).toBeEmpty();
      expect(run("turn/completed", complete(100, "foreign"), held.state).events).toBeEmpty();
      const ended = run("turn/completed", complete(1767225603), held.state, 1999999999999);
      expect(ended.events).toMatchObject([
        {
          kind: "roundEnded",
          endedAt: 1767225603000,
          endTimeEvidence: {
            source: "executorReported",
            executorEndedAt: 1767225603000,
            environmentObservedAt: observed,
          },
        },
      ]);
      expect(run("turn/completed", complete(2000000000), ended.state).events).toBeEmpty();
    }
  }
}, 30000);
test("command and agent items name their native tool and its category", () => {
  const command = {
    type: "commandExecution",
    id: "cmd",
    command: "bun test",
    cwd: "/work",
    aggregatedOutput: null,
    exitCode: null,
  };
  const started = run("item/started", { ...target, item: command });
  expect(started.events).toMatchObject([
    {
      kind: "toolActivity",
      attemptId: started.state.attemptId,
      callId: "cmd",
      relationship: { kind: "root", nativeRootTurnId: root },
      tool: { name: "commandExecution", hint: "command" },
      phase: "started",
      input: { command: "bun test", cwd: "/work" },
      output: null,
    },
  ]);
  const progress = run(
    "item/commandExecution/outputDelta",
    { ...target, itemId: "cmd", delta: "ok" },
    started.state,
  );
  expect(progress.events).toMatchObject([
    { phase: "progress", tool: { name: "commandExecution", hint: "command" } },
  ]);
  const ended = run(
    "item/completed",
    { ...target, item: { ...command, aggregatedOutput: "ok", exitCode: 0 } },
    started.state,
  );
  expect(ended.events).toMatchObject([
    { phase: "ended", tool: { name: "commandExecution", hint: "command" } },
  ]);
  const agent = { type: "collabAgentToolCall", id: "spawn", tool: "spawnAgent" };
  expect(run("item/started", { ...target, item: agent }).events).toMatchObject([
    { kind: "toolActivity", callId: "spawn", tool: { name: "spawnAgent", hint: "agent" } },
  ]);
  const activity = { type: "subAgentActivity", id: "sub", agentThreadId: "child" };
  expect(run("item/started", { ...target, item: activity }).events).toMatchObject([
    { kind: "toolActivity", callId: "sub", tool: { name: "subAgentActivity", hint: "agent" } },
  ]);
}, 30000);
test("a patch, a web search and an MCP call are tool calls, and a patch still reports its files", () => {
  const changes = [
    { path: "/work/a.ts", kind: { type: "update" }, diff: "@@ -1,2 +1,2 @@\n one\n-two\n+2" },
    { path: "new.txt", kind: { type: "add" }, diff: "one\ntwo\n" },
    { path: "old.txt", kind: { type: "delete" }, diff: "gone" },
    {
      path: "b.ts",
      kind: { type: "update", movePath: "c.ts" },
      diff: "--- a/b.ts\n+++ b/c.ts\n@@ -1 +1 @@\n-b\n+c\n",
    },
    { path: "empty.txt", kind: { type: "add" }, diff: "" },
  ];
  const patch = { type: "fileChange", id: "patch", changes, status: "inProgress" };
  const started = run("item/started", { ...target, item: patch });
  expect(started.events).toEqual([
    {
      kind: "toolActivity",
      attemptId: started.state.attemptId,
      callId: v.parse(NativeItemIdSchema, "patch"),
      relationship: { kind: "root", nativeRootTurnId: root },
      tool: { name: "apply_patch", hint: "edit" },
      phase: "started",
      input: { paths: ["/work/a.ts", "new.txt", "old.txt", "b.ts", "empty.txt"] },
      output: null,
    },
  ]);
  expect(run("item/started", { ...target, item: patch }, started.state).events).toBeEmpty();
  const applied = run(
    "item/completed",
    { ...target, item: { ...patch, status: "completed" } },
    started.state,
  );
  expect(applied.events.slice(0, 5)).toEqual(
    run("item/completed", {
      ...target,
      item: { type: "fileChange", id: "patch", changes },
    }).events.slice(0, 5),
  );
  expect(applied.events.slice(0, 5)).toMatchObject([
    {
      kind: "fileChanged",
      itemId: "patch",
      path: "/work/a.ts",
      change: "modified",
      patch: changes[0]?.diff,
    },
    { kind: "fileChanged", path: "new.txt", change: "created", patch: "one\ntwo\n" },
    { kind: "fileChanged", path: "old.txt", change: "deleted", patch: "gone" },
    { kind: "fileChanged", path: "b.ts", change: "moved", destination: "c.ts" },
    { kind: "fileChanged", path: "empty.txt", change: "created", patch: "" },
  ]);
  expect(applied.events.slice(5)).toEqual([
    {
      kind: "toolActivity",
      attemptId: started.state.attemptId,
      callId: v.parse(NativeItemIdSchema, "patch"),
      relationship: { kind: "root", nativeRootTurnId: root },
      tool: { name: "apply_patch", hint: "edit" },
      phase: "ended",
      input: { paths: ["/work/a.ts", "new.txt", "old.txt", "b.ts", "empty.txt"] },
      output: { text: null, status: "completed" },
      changes: [
        {
          path: "/work/a.ts",
          change: "modified",
          destination: null,
          patch: "--- a/work/a.ts\n+++ b/work/a.ts\n@@ -1,2 +1,2 @@\n one\n-two\n+2\n",
        },
        {
          path: "new.txt",
          change: "created",
          destination: null,
          patch: "--- /dev/null\n+++ b/new.txt\n@@ -0,0 +1,2 @@\n+one\n+two\n",
        },
        {
          path: "old.txt",
          change: "deleted",
          destination: null,
          patch: "--- a/old.txt\n+++ /dev/null\n@@ -1,1 +0,0 @@\n-gone\n",
        },
        {
          path: "b.ts",
          change: "moved",
          destination: "c.ts",
          patch: "--- a/b.ts\n+++ b/c.ts\n@@ -1 +1 @@\n-b\n+c\n",
        },
        {
          path: "empty.txt",
          change: "created",
          destination: null,
          patch: "--- /dev/null\n+++ b/empty.txt\n",
        },
      ],
    },
  ]);
  expect(applied.state.tools.has("patch")).toBe(false);
  const declined = run("item/completed", { ...target, item: { ...patch, status: "declined" } });
  expect(declined.events.at(-1)).toMatchObject({ phase: "ended", output: { status: "failed" } });
  expect(declined.events.at(-1)).not.toHaveProperty("changes");

  const search = { type: "webSearch", id: "search", query: "" };
  expect(run("item/started", { ...target, item: search }).events).toMatchObject([
    {
      callId: "search",
      tool: { name: "webSearch", hint: "webSearch" },
      phase: "started",
      input: null,
    },
  ]);
  expect(
    run("item/completed", {
      ...target,
      item: { ...search, query: "bun sqlite", action: { type: "search", query: "bun sqlite" } },
    }).events,
  ).toMatchObject([
    { phase: "ended", input: { query: "bun sqlite" }, output: { text: null, status: "completed" } },
  ]);
  expect(
    run("item/completed", {
      ...target,
      item: { ...search, action: { type: "findInPage", url: "https://bun.sh/", pattern: "wal" } },
    }).events,
  ).toMatchObject([{ input: { url: "https://bun.sh/", pattern: "wal" } }]);

  const call = { type: "mcpToolCall", id: "mcp", server: "notes", tool: "add" };
  expect(
    run("item/started", {
      ...target,
      item: { ...call, status: "inProgress", arguments: { text: "t" } },
    }).events,
  ).toMatchObject([
    {
      callId: "mcp",
      tool: { name: "mcp__notes__add", hint: "other" },
      phase: "started",
      input: { text: "t" },
      output: null,
    },
  ]);
  const returned = run("item/completed", {
    ...target,
    item: {
      ...call,
      status: "completed",
      arguments: { text: "t" },
      result: {
        content: [
          { type: "text", text: "saved" },
          { type: "text", text: "twice" },
        ],
      },
      durationMs: 31,
    },
  });
  expect(returned.events).toMatchObject([
    {
      phase: "ended",
      output: { text: "saved\ntwice", status: "completed" },
      facts: { durationMs: 31 },
    },
  ]);
  expect(
    run("item/completed", {
      ...target,
      item: { ...call, status: "failed", error: { message: "refused" } },
    }).events,
  ).toMatchObject([{ phase: "ended", output: { text: "refused", status: "failed" } }]);
  expect(
    run("item/completed", {
      ...target,
      item: { ...call, result: { content: [{ type: "image", data: "x" }] } },
    }).events,
  ).toMatchObject([{ output: { text: '{"content":[{"type":"image","data":"x"}]}' } }]);
  expect(
    notification("item/started", { ...target, item: { type: "imageView", id: "i" } }, []),
  ).toBeNull();

  const command = {
    type: "commandExecution",
    id: "cmd",
    command: "ls",
    aggregatedOutput: null,
    exitCode: null,
  };
  const running = run("item/started", { ...target, item: command });
  expect(
    run(
      "item/completed",
      { ...target, item: { ...command, aggregatedOutput: "", exitCode: 0, durationMs: 12 } },
      running.state,
    ).events,
  ).toMatchObject([{ phase: "ended", facts: { durationMs: 12 } }]);
}, 30000);
test("stdio handles split UTF-8 and multiple complete lines and rejects incomplete EOF", async () => {
  const bytes = new TextEncoder().encode("一\n2\n3\n");
  const stream = (parts: Uint8Array[]) =>
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const p of parts) controller.enqueue(p);
        controller.close();
      },
    });
  const lines: string[] = [];
  await readLines(stream([bytes.slice(0, 1), bytes.slice(1)]), (s) => lines.push(s));
  expect(lines).toEqual(["一", "2", "3"]);
  expect(await settled(readLines(stream([bytes.slice(0, -1)]), () => {}))).toThrow("Incomplete");
}, 30000);

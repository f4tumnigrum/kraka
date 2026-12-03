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
import { reversePermission, sessionUpdate, toolOutput } from "./native";
import { translateAcpFrame } from "./translate";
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

test("A tool call names its title and category, and a permission states what the agent sent", () => {
  const update = (fields: Record<string, unknown>) =>
    sessionUpdate({ sessionId: "session", update: { toolCallId: "call", ...fields } });
  expect(
    update({
      sessionUpdate: "tool_call",
      status: "pending",
      title: "Read the notes",
      kind: "read",
      locations: [{ path: "notes/outline.md" }, { line: 3 }],
    }),
  ).toMatchObject({
    kind: "tool",
    phase: "started",
    tool: { name: "Read the notes", hint: "read" },
    input: { command: "Read the notes", paths: ["notes/outline.md"] },
  });
  expect(
    update({ sessionUpdate: "tool_call_update", status: "in_progress", kind: "execute" }),
  ).toMatchObject({ phase: "progress", tool: { name: "execute", hint: "command" }, input: null });
  expect(
    update({
      sessionUpdate: "tool_call_update",
      status: "completed",
      title: "Think",
      kind: "think",
    }),
  ).toMatchObject({ phase: "ended", tool: { name: "Think", hint: "other" } });
  expect(update({ sessionUpdate: "tool_call_update", status: "failed" })).toMatchObject({
    phase: "ended",
    tool: null,
    input: null,
  });

  const raw = { command: ["bun", "test"], cwd: "/repo" };
  expect(
    update({
      sessionUpdate: "tool_call",
      status: "pending",
      title: "Run",
      kind: "execute",
      rawInput: raw,
    }),
  ).toMatchObject({ tool: { name: "Run", hint: "command" }, input: raw, status: "pending" });
  for (const rawInput of [{}, "bun test", ["bun"], null])
    expect(
      update({ sessionUpdate: "tool_call", status: "pending", title: "Run", rawInput }),
    ).toMatchObject({ input: { command: "Run" } });

  const text = (value: string) => ({ type: "content", content: { type: "text", text: value } });
  const told = (status: string, content?: readonly string[], sent = "") => {
    const decoded = update({
      sessionUpdate: "tool_call_update",
      status,
      ...(content ? { content: content.map(text) } : {}),
    });
    if (decoded?.kind !== "tool") throw Error("Missing tool update");
    return toolOutput(decoded, sent);
  };
  expect(told("pending", ["a"])).toEqual({ output: { text: "a" }, sent: "" });
  expect(told("in_progress", ["a"])).toEqual({ output: { text: "a" }, sent: "a" });
  expect(told("in_progress", ["a", "b"], "a")).toEqual({ output: { text: "b" }, sent: "ab" });
  expect(told("in_progress", ["ab"], "ab")).toEqual({ output: null, sent: "ab" });
  expect(told("in_progress", ["other"], "ab")).toEqual({ output: null, sent: "ab" });
  expect(told("in_progress", undefined, "ab")).toEqual({ output: null, sent: "ab" });
  expect(told("completed", ["abc"], "ab")).toEqual({
    output: { text: "abc", status: "completed" },
    sent: "",
  });
  expect(told("completed", undefined, "ab")).toEqual({
    output: { text: "ab", status: "completed" },
    sent: "",
  });
  expect(told("failed")).toEqual({ output: { text: null, status: "failed" }, sent: "" });

  const options = [
    { optionId: "yes", kind: "allow_once", name: "Allow" },
    { optionId: "no", kind: "reject_once", name: "Reject" },
  ];
  const asked = (toolCall: Record<string, unknown>) =>
    reversePermission(
      { sessionId: "session", toolCall: { toolCallId: "call", ...toolCall }, options },
      7,
    )?.payload.body;
  expect(
    asked({
      kind: "execute",
      title: "Run the tests",
      rawInput: { command: ["bun", "test"], cwd: "/repo" },
    }),
  ).toMatchObject({
    kind: "approval",
    tool: "command",
    detail: { title: "Run the tests", command: "bun test", cwd: "/repo", paths: [], reason: null },
  });
  expect(
    asked({
      kind: "edit",
      rawInput: { command: "not a command for a file" },
      locations: [{ path: "a.ts" }, { path: "" }, { path: 3 }],
    }),
  ).toMatchObject({
    tool: "file",
    detail: { title: null, command: null, cwd: null, paths: ["a.ts"], reason: null },
  });
  expect(asked({ kind: "execute" })).toMatchObject({
    detail: { title: null, command: null, cwd: null, paths: [], reason: null },
  });
}, 30000);

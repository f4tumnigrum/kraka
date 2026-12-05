import { expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import {
  AttemptIdSchema,
  CAPABILITY_IDS,
  DeliveryIdSchema,
  ExecutorInstanceIdSchema,
  MessageIdSchema,
  NativeRootTurnIdSchema,
  NativeSessionIdSchema,
} from "@kraka/protocol";
import type { AdapterEventPayload } from "@kraka/environment";
import { codexFamily } from "./family";
import { notification } from "./native";
import { codexRefusal, codexServerRequests } from "./requests";
import { CodexSessionHandle } from "./session-handle";
import { CodexConnection } from "./stdio";
import { autoCompactAt, type CodexTurnState, translateCodexFrame } from "./translate";

const session = v.parse(NativeSessionIdSchema, "thread-main"),
  root = v.parse(NativeRootTurnIdSchema, "turn-root"),
  attemptId = v.parse(AttemptIdSchema, "attempt"),
  deliveryId = v.parse(DeliveryIdSchema, "delivery");
const policy = {
  approvalsReviewer: "user",
  approvalPolicy: "untrusted",
  sandbox: { type: "readOnly", networkAccess: false },
} as const;
const usage = (total: number) => ({
  totalTokens: total,
  inputTokens: total - 10,
  cachedInputTokens: 0,
  cacheWriteInputTokens: 0,
  outputTokens: 10,
  reasoningOutputTokens: 0,
});

function fakeTurn(extra: Record<string, (params: Record<string, unknown>) => unknown> = {}) {
  const replies: { id: string | number; body: object }[] = [];
  const rpc = {
    clock: () => 1767225600000,
    onNotice: (_m: string, _p: unknown, _o: number, _a: number | null) => {},
    onRequest: (_m: string, _p: unknown, _i: string | number, _o: number) => false,
    onLost: () => {},
    refuse(method: string, id: string | number) {
      const refusal = codexRefusal(method);
      replies.push({ id, body: "error" in refusal ? { error: refusal.error } : refusal.result });
      return refusal;
    },
    async respond(id: string | number, body: object) {
      replies.push({ id, body });
    },
    async request(method: string, params: Record<string, unknown>) {
      const answer = extra[method];
      if (answer) return answer(params);
      if (method === "turn/start") return { turn: { id: root, rootTurnId: root } };
      throw Error("Unexpected native method " + method);
    },
  };
  const handle = new CodexSessionHandle(
    rpc as unknown as CodexConnection,
    { family: "codex", instanceId: v.parse(ExecutorInstanceIdSchema, "codex-test") },
    session,
    1,
    attemptId,
    [],
    policy,
    Object.fromEntries(CAPABILITY_IDS.map((key) => [key, { kind: "native" }])) as never,
    null,
    null,
    "ask",
    "gpt-test",
  );
  let ordinal = 0;
  const notice = (method: string, params: unknown) =>
    rpc.onNotice(method, params, ++ordinal, 1767225600000 + ordinal);
  const request = (method: string, params: unknown, id: string | number) =>
    rpc.onRequest(method, params, id, ++ordinal);
  const deliver = () =>
    handle.deliver(
      {
        kind: "deliverInput",
        capability: "submitTextInput",
        attemptId,
        deliveryId,
        input: {
          id: v.parse(MessageIdSchema, "message"),
          text: "hello",
          attachments: [],
          references: [],
        },
      },
      { id: "gpt-test", options: {} },
    );
  const start = {
    threadId: session,
    turn: { id: root, status: "inProgress", startedAt: 1767225601 },
  };
  const end = {
    threadId: session,
    turn: { id: root, status: "completed", startedAt: 1767225601, completedAt: 1767225609 },
  };
  async function drain() {
    const out: AdapterEventPayload[] = [];
    for await (const event of handle.stream(null)) out.push(event.payload);
    return out;
  }
  return { handle, replies, notice, request, deliver, start, end, drain };
}

test("Server requests that no turn can show are declined in their own protocol, never with -32601", async () => {
  const t = fakeTurn();
  expect(await t.deliver()).toMatchObject({ kind: "ok" });
  t.notice("turn/started", t.start);
  const approval = { threadId: "thread-child", turnId: "turn-child", itemId: "call-1" };
  expect(t.request("item/commandExecution/requestApproval", approval, 11)).toBe(true);
  expect(t.request("item/permissions/requestApproval", { ...approval, cwd: "/w" }, 12)).toBe(true);
  expect(t.request("mcpServer/elicitation/request", { threadId: session }, "e-1")).toBe(true);
  expect(t.request("execCommandApproval", { conversationId: session }, 13)).toBe(true);
  expect(
    t.request(
      "item/fileChange/requestApproval",
      { ...approval, threadId: session, turnId: "turn-other" },
      14,
    ),
  ).toBe(true);
  expect(t.request("item/commandExecution/requestApproval", { broken: true }, 15)).toBe(true);
  expect(t.request("future/request", {}, 16)).toBe(true);
  t.notice("turn/completed", t.end);
  expect(t.replies).toEqual([
    { id: 11, body: { decision: "decline" } },
    { id: 12, body: { permissions: {}, scope: "turn" } },
    { id: "e-1", body: { action: "decline", content: null } },
    { id: 13, body: codexServerRequests.execCommandApproval.result },
    { id: 14, body: { decision: "decline" } },
    { id: 15, body: { decision: "decline" } },
    { id: 16, body: { error: { code: -32601, message: "Method not supported by this client" } } },
  ]);
  const events = await t.drain();
  const observed = events.filter((e) => e.kind === "sessionObservation");
  expect(observed).toHaveLength(7);
  expect(observed.every((e) => e.kind === "sessionObservation" && e.category === "request")).toBe(
    true,
  );
  expect(events.at(-1)).toMatchObject({ kind: "roundEnded" });
}, 30000);

test("A connection survives a non-JSON line and a handler that throws, and still refuses requests it was not given", async () => {
  const directory = mkdtempSync(join(tmpdir(), "kraka-codex-noise-"));
  try {
    const peer = join(directory, "peer.ts"),
      replies = join(directory, "replies.jsonl"),
      program = join(directory, "codex");
    writeFileSync(
      peer,
      `import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";
const out = (f) => process.stdout.write(JSON.stringify(f) + "\\n");
let ping = null, answered = 0;
for await (const line of createInterface({ input: process.stdin })) {
  const f = JSON.parse(line);
  if (f.method === "initialize") out({ id: f.id, result: { userAgent: "peer/1", codexHome: null } });
  else if (f.method === "initialized") {
    process.stdout.write("warning: this is not JSON\\n");
    out({ method: "thread/started", params: { threadId: 7 } });
    out({ id: "q", method: "mcpServer/elicitation/request", params: {} });
    out({ id: 9, method: "attestation/generate", params: {} });
  } else if (f.method === "ping") ping = f.id;
  else {
    appendFileSync(${JSON.stringify(replies)}, line + "\\n");
    answered++;
  }
  if (ping !== null && answered === 2) out({ id: ping, result: { pong: true } });
}
`,
    );
    writeFileSync(program, `#!/bin/sh\nexec "${process.execPath}" "${peer}"\n`);
    chmodSync(program, 0o755);
    const rpc = new CodexConnection({ executable: program, cwd: directory, env: {} });
    rpc.onNotice = () => {
      throw Error("A handler that cannot read the notice");
    };
    try {
      await rpc.initialize();
      expect(await rpc.request("ping", {}, 10000)).toEqual({ pong: true });
      expect(rpc.unreadable).toBe(2);
      const lines = readFileSync(replies, "utf8")
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l));
      expect(lines).toEqual([
        { id: "q", result: { action: "decline", content: null } },
        { id: 9, error: { code: -32000, message: "Kraka does not provide client attestation" } },
      ]);
    } finally {
      await rpc.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}, 30000);

test("A changed field in a known item skips that frame with a notice and keeps the turn", async () => {
  const t = fakeTurn();
  await t.deliver();
  t.notice("turn/started", t.start);
  const item = (body: object) => ({ threadId: session, turnId: root, item: body });
  t.notice("item/completed", item({ type: "commandExecution", id: "cmd", command: 5 }));
  t.notice("item/completed", item({ type: "commandExecution", id: "cmd2", command: { argv: [] } }));
  t.notice("item/completed", item({ type: "agentMessage", id: "msg", text: "still here" }));
  t.notice("turn/completed", t.end);
  const events = await t.drain();
  expect(events.map((e) => e.kind)).toEqual([
    "roundStarted",
    "sessionObservation",
    "contentDelta",
    "roundEnded",
  ]);
  expect(events[1]).toMatchObject({ category: "toolActivity" });
  expect(events[2]).toMatchObject({ finalText: "still here" });
}, 30000);

test("A reader that starts late or reads slowly sees every event of a long turn", async () => {
  const t = fakeTurn();
  await t.deliver();
  t.notice("turn/started", t.start);
  for (let i = 0; i < 3000; i++)
    t.notice("item/agentMessage/delta", {
      threadId: session,
      turnId: root,
      itemId: "msg",
      delta: "x",
    });
  const reader = t.handle.stream(null)[Symbol.asyncIterator]();
  const first = await reader.next();
  expect(first.value?.payload.kind).toBe("roundStarted");
  for (let i = 0; i < 2000; i++)
    t.notice("item/agentMessage/delta", {
      threadId: session,
      turnId: root,
      itemId: "msg",
      delta: "y",
    });
  t.notice("turn/completed", t.end);
  let count = 1;
  for (let next = await reader.next(); !next.done; next = await reader.next()) count++;
  expect(count).toBe(5002);
  expect((await t.drain()).length).toBe(5002);
  const middle = t.handle.events[2500]?.eventId ?? "";
  let after = 0;
  for await (const _ of t.handle.stream(middle)) after++;
  expect(after).toBe(5002 - 2501);
}, 30000);

test("Usage names its model, follows a reroute, and context reports the automatic compaction point", async () => {
  const t = fakeTurn();
  t.handle.limits = { contextWindow: 700000, limit: null, scope: null };
  await t.deliver();
  t.notice("turn/started", t.start);
  const tokens = (total: number) => ({
    threadId: session,
    turnId: root,
    tokenUsage: { last: usage(total), total: usage(total), modelContextWindow: 665000 },
  });
  t.notice("thread/tokenUsage/updated", tokens(1000));
  t.notice("model/rerouted", {
    threadId: session,
    turnId: root,
    fromModel: "gpt-test",
    toModel: "gpt-safe",
    reason: "highRiskCyberActivity",
  });
  t.notice("thread/tokenUsage/updated", tokens(2000));
  t.notice("turn/completed", t.end);
  const events = await t.drain();
  const models = events.flatMap((e) => (e.kind === "usageUpdated" ? [e.model] : []));
  expect(models).toEqual(["gpt-test", "gpt-test", "gpt-safe", "gpt-safe"]);
  expect(events.filter((e) => e.kind === "contextUpdated")).toEqual([
    {
      kind: "contextUpdated",
      attemptId,
      usedTokens: 1000,
      windowTokens: 665000,
      autoCompactAt: 630000,
    },
    {
      kind: "contextUpdated",
      attemptId,
      usedTokens: 2000,
      windowTokens: 665000,
      autoCompactAt: 630000,
    },
  ]);
  expect(autoCompactAt(undefined, 665000)).toBe(630000);
  expect(autoCompactAt({ contextWindow: 700000, limit: 200000, scope: "total" }, 665000)).toBe(
    200000,
  );
  expect(autoCompactAt({ contextWindow: 700000, limit: 900000, scope: null }, null)).toBe(630000);
  expect(
    autoCompactAt({ contextWindow: null, limit: 50000, scope: "body_after_prefix" }, 665000),
  ).toBeNull();
  expect(autoCompactAt(undefined, null)).toBeNull();
}, 30000);

test("A round carries the session cost Codex reports, before the round ends", async () => {
  const t = fakeTurn({
    "account/usage/read": (p) => {
      expect(p.threadId).toBe(session);
      return { threadUsage: { nativeUsageUsdMicros: 125000, estimatedUsageUsdMicros: 130000 } };
    },
  });
  t.handle.sessionFees = true;
  t.handle.fresh = true;
  await t.deliver();
  t.notice("turn/started", t.start);
  t.notice("thread/tokenUsage/updated", {
    threadId: session,
    turnId: root,
    tokenUsage: { last: usage(500), total: usage(500), modelContextWindow: null },
  });
  t.notice("turn/completed", t.end);
  const events = await t.drain();
  expect(events.slice(-2)).toMatchObject([
    {
      kind: "usageUpdated",
      scope: "round",
      sourceId: root,
      model: "gpt-test",
      counters: { total: 500 },
      cost: null,
      currency: "USD",
      priceSource: "reported",
      sessionCost: { total: 0.125, fresh: true },
    },
    { kind: "roundEnded" },
  ]);
  const quiet = fakeTurn({
    "account/usage/read": () => {
      throw Error("chatgpt authentication required to read token usage");
    },
  });
  quiet.handle.sessionFees = true;
  await quiet.deliver();
  quiet.notice("turn/started", quiet.start);
  quiet.notice("turn/completed", quiet.end);
  expect((await quiet.drain()).map((e) => e.kind)).toEqual(["roundStarted", "roundEnded"]);
}, 30000);

test("Automatic compaction inside the turn is reported once, from the item or the older notice", () => {
  const state: CodexTurnState = {
    sessionId: session,
    root,
    attemptId,
    deliveryId,
    startedAt: null,
    received: false,
    ended: false,
    finals: new Set(),
    tools: new Set(),
    terminal: null,
  };
  const run = (s: CodexTurnState, method: string, params: unknown) => {
    const frame = notification(method, params, []);
    if (!frame) throw Error("Missing frame " + method);
    return translateCodexFrame(frame, s, 5);
  };
  const item = { threadId: session, turnId: root, item: { type: "contextCompaction", id: "c-1" } };
  const first = run(state, "item/completed", item);
  expect(first.events).toEqual([
    {
      kind: "sessionObservation",
      sourceId: session,
      category: "history",
      observedAt: 5,
      redactedSummary: "Codex compacted the conversation automatically to stay within its context",
    },
  ]);
  expect(run(first.state, "item/completed", item).events).toEqual([]);
  expect(run(first.state, "thread/compacted", { threadId: session, turnId: root }).events).toEqual(
    [],
  );
  const legacy = run(state, "thread/compacted", { threadId: session, turnId: root });
  expect(legacy.events.map((e) => e.kind)).toEqual(["sessionObservation"]);
  expect(run(legacy.state, "item/completed", item).events).toEqual([]);
}, 5000);

test("Web search reports its sources and a rename reported as move_path stays a move", () => {
  const state: CodexTurnState = {
    sessionId: session,
    root,
    attemptId,
    deliveryId,
    startedAt: null,
    received: false,
    ended: false,
    finals: new Set(),
    tools: new Set(["search", "patch"]),
    terminal: null,
  };
  const run = (params: unknown) => {
    const frame = notification("item/completed", params, []);
    if (!frame) throw Error("Missing frame");
    return translateCodexFrame(frame, state).events;
  };
  const search = run({
    threadId: session,
    turnId: root,
    item: {
      type: "webSearch",
      id: "search",
      query: "bun release",
      action: { type: "openPage", url: "https://bun.sh/blog" },
      results: [
        { url: "https://bun.sh/blog", title: "Bun Blog" },
        { url: "https://example.com/a", title: "  " },
        { url: "javascript:alert(1)", title: "bad" },
        "opaque",
      ],
    },
  });
  expect(search[0]).toMatchObject({
    kind: "toolActivity",
    phase: "ended",
    facts: {
      sources: [
        { url: "https://bun.sh/blog", title: "Bun Blog" },
        { url: "https://example.com/a", title: null },
      ],
    },
  });
  const moved = run({
    threadId: session,
    turnId: root,
    item: {
      type: "fileChange",
      id: "patch",
      status: "completed",
      changes: [
        {
          path: "a.txt",
          kind: { type: "update", move_path: "b.txt" },
          diff: "@@ -1 +1 @@\n-a\n+b\n",
        },
      ],
    },
  });
  expect(moved.find((e) => e.kind === "fileChanged")).toMatchObject({
    change: "moved",
    destination: "b.txt",
  });
  expect(moved.find((e) => e.kind === "toolActivity")).toMatchObject({
    changes: [{ change: "moved", destination: "b.txt" }],
  });
}, 5000);

test("Codex names a setup command for every way it is installed", () => {
  const setup = codexFamily.setup;
  expect(setup?.install).toBe("curl -fsSL https://chatgpt.com/codex/install.sh | sh");
  expect(setup?.update).toEqual({
    npm: "npm install -g @openai/codex@latest",
    homebrew: "brew upgrade --cask codex",
    bun: "bun add -g @openai/codex@latest",
    standalone: "curl -fsSL https://chatgpt.com/codex/install.sh | sh",
  });
}, 5000);

test("An MCP tool approval sent as an elicitation becomes a real approval and is answered in elicitation form", async () => {
  const t = fakeTurn();
  await t.deliver();
  t.notice("turn/started", t.start);
  const ask = {
    threadId: session,
    turnId: root,
    serverName: "cua_repl",
    mode: "form",
    message: 'Allow Computer Use to use "Google Chrome"?',
    requestedSchema: { type: "object", properties: {} },
    _meta: {
      callId: "call-mcp",
      codex_approval_kind: "mcp_tool_call",
      connector_name: "Computer Use",
      tool_name: "get_app_state",
      subtitle: "This app can act on your computer.",
    },
  };
  expect(t.request("mcpServer/elicitation/request", ask, 0)).toBe(true);
  expect(
    t.request(
      "mcpServer/elicitation/request",
      { ...ask, requestedSchema: { type: "object", properties: { name: { type: "string" } } } },
      1,
    ),
  ).toBe(true);
  expect(t.replies).toEqual([{ id: 1, body: { action: "decline", content: null } }]);
  const opened = t.handle.events.find((e) => e.payload.kind === "requestOpened")?.payload;
  expect(opened).toMatchObject({
    kind: "requestOpened",
    requestId: "0",
    body: {
      kind: "approval",
      tool: "other",
      detail: {
        title: 'Allow Computer Use to use "Google Chrome"?',
        command: "Computer Use get_app_state",
        reason: "This app can act on your computer.",
      },
      choices: [
        { key: "accept", scope: "once", allowsEdit: false },
        { key: "decline", scope: "once", allowsEdit: false },
      ],
    },
  });
  const written: { id: string | number; result: object }[] = [];
  const answer = await t.handle.callbacks.replyToNative(
    {
      kind: "deliverAnswer",
      attemptId,
      deliveryId,
      requestId: "0",
      answer: { attemptId, deliveryId, content: { kind: "message" } },
      reply: { kind: "approval", choiceKey: "accept", decision: "allow", scope: "once" },
    } as never,
    async (id, result) => {
      written.push({ id, result });
    },
  );
  expect(answer.kind).toBe("ok");
  expect(written).toEqual([{ id: 0, result: { action: "accept", content: {} } }]);
}, 30000);

import { test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import {
  AttachmentIdSchema,
  AttemptIdSchema,
  DeliveryIdSchema,
  MessageIdSchema,
  NativeSessionIdSchema,
  ObjectVersionSchema,
} from "@kraka/protocol";
import type { AdapterAttachment, AdapterEventEnvelope } from "@kraka/environment";
import {
  buildClaudeAdapterPeer,
  claudeAdapterSite,
  delivery,
  instance,
  permit,
} from "../testing/claude-adapter-site";
import { ClaudeApprovals } from "./approvals";
import { decodeClaudeCodeFrame, decodeClaudeSessionFrame, nativeInputIds } from "./native";
import {
  emptyClaudeTasks,
  linkClaudeTask,
  translateClaudeCodeFrame,
  type ClaudeTurnState,
} from "./translate";
import { removeFixtureState } from "../../../tools/fixtures/shared/replay-process";
import { settled } from "../../../tools/fixtures/shared/settled";

let dir: string, executable: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "kraka-claude-rows-"));
  executable = await buildClaudeAdapterPeer(dir);
}, 60000);
afterAll(async () => {
  if (dir) await removeFixtureState(dir);
}, 60000);
const site = () => claudeAdapterSite(executable, dir, "history");
type Site = Awaited<ReturnType<typeof site>>;
type Query = Awaited<ReturnType<Site["open"]>>;
const sha = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
async function attach(s: Site, kind: "image" | "file" | "text", name: string, bytes: Uint8Array) {
  const path = join(s.cwd, name);
  await writeFile(path, bytes);
  const carrier: AdapterAttachment = {
    reference: {
      kind,
      id: v.parse(AttachmentIdSchema, crypto.randomUUID()),
      version: v.parse(ObjectVersionSchema, "1"),
    },
    path,
    mediaType: kind === "image" ? "image/png" : kind === "text" ? "text/plain" : "application/pdf",
    byteLength: bytes.length,
    digest: sha(bytes),
  };
  return carrier;
}
function steer(
  q: Query,
  mode: "insertCurrent" | "queueNext" | "restartCurrent",
  text: string,
  carriers: readonly AdapterAttachment[] = [],
  id = v.parse(MessageIdSchema, crypto.randomUUID()),
  deliveryId = delivery(),
) {
  const capability = carriers.length
    ? "steerCurrentWithAttachments"
    : mode === "queueNext"
      ? "queueNextInput"
      : "steerCurrentRound";
  const result = q.adapter.invoke(q.session, permit(capability), {
    kind: "steer",
    capability,
    mode,
    attemptId: q.attemptId,
    deliveryId,
    input: { id, text, references: [], attachments: carriers.map((c) => c.reference) },
    ...(carriers.length && { carriers }),
  });
  return { id, deliveryId, result };
}
const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
const utf8 = (text: string) => new TextEncoder().encode(text);

test("An image, a file and a text file travel as what their bytes still are", async () => {
  const s = await site();
  try {
    const image = await attach(s, "image", "shot.png", png),
      file = await attach(s, "file", "spec.pdf", utf8("%PDF-fixture")),
      note = await attach(s, "text", "note.txt", utf8("Keep the second heading"));
    const q = await s.open(),
      root = await q.send("Describe these [hold]", [image, file]);
    expect((await s.control.waitFor("input", q.native, root)).detail).toEqual({
      priority: null,
      blocks: [
        { type: "image", mediaType: "image/png", digest: image.digest },
        {
          type: "text",
          text: `Attached file ${file.path} (application/pdf, ${file.byteLength} bytes)`,
        },
        { type: "text", text: "Describe these [hold]" },
      ],
    });
    await s.control.waitFor("ready", q.native, root);
    await q.wait("roundStarted");
    const sent = steer(q, "insertCurrent", "Use this note", [note]);
    expect(await sent.result).toEqual({
      kind: "ok",
      value: { kind: "written", deliveryId: sent.deliveryId },
    });
    expect((await s.control.waitFor("steer", q.native, sent.id)).detail).toEqual({
      priority: "next",
      blocks: [
        { type: "text", text: "Keep the second heading" },
        { type: "text", text: "Use this note" },
      ],
    });
    expect(await q.wait("steerRead")).toMatchObject({ messageId: sent.id });
    s.control.command(q.native, "finish");
    await q.wait("roundEnded");
    await q.close();
    await writeFile(image.path, utf8("replaced"));
    const stale = await s.open(q.native);
    expect(await settled(stale.send("Describe it again", [image]))).toThrow("invalidState");
    await stale.close();
    expect(s.control.countFor("input", q.native)).toBe(1);
  } finally {
    await s.close();
  }
}, 60000);

test("A message is read inside the round or waits behind it", async () => {
  const s = await site();
  try {
    const q = await s.open(),
      root = await q.send("Start [hold]");
    await s.control.waitFor("ready", q.native, root);
    await q.wait("roundStarted");
    const inserted = steer(q, "insertCurrent", "Also cover the tests");
    expect((await inserted.result).kind).toBe("ok");
    await s.control.waitFor("steer", q.native, inserted.id);
    expect(await q.wait("steerRead")).toEqual({
      kind: "steerRead",
      attemptId: q.attemptId,
      messageId: inserted.id,
    });
    expect(
      await steer(q, "insertCurrent", "Also cover the tests", [], inserted.id, inserted.deliveryId)
        .result,
    ).toEqual({ kind: "ok", value: { kind: "written", deliveryId: inserted.deliveryId } });
    expect(
      await steer(q, "insertCurrent", "Also cover the tests", [], inserted.id).result,
    ).toMatchObject({ reason: "idConflict" });
    const queued = steer(q, "queueNext", "Then write the summary");
    expect(await queued.result).toMatchObject({ kind: "ok" });
    expect((await s.control.waitFor("queued", q.native, queued.id)).detail).toMatchObject({
      priority: "later",
    });
    expect(await steer(q, "restartCurrent", "Start over").result).toMatchObject({
      kind: "rejected",
      reason: "unsupported",
    });
    s.control.command(q.native, "finish");
    expect(await q.wait("roundEnded")).toMatchObject({
      nativeRootTurnId: root,
      outcome: { reason: "completed" },
    });
    expect(q.events.items.filter((p) => p.kind === "steerRead")).toHaveLength(1);
    expect(s.control.countFor("steer", q.native)).toBe(1);
  } finally {
    await s.close();
  }
}, 60000);

test("Reasoning, the plan, usage and the cost estimate are reported", async () => {
  const s = await site();
  try {
    const q = await s.open();
    await q.send("[think] [plan] Outline the notes");
    await q.wait("roundEnded");
    expect(q.events.items).toContainEqual(
      expect.objectContaining({
        kind: "contentDelta",
        role: "reasoning",
        finalText: "Weighing two outlines",
      }),
    );
    expect(
      q.events.items.flatMap((p) =>
        p.kind === "toolActivity" && p.tool?.name === "TodoWrite" ? [p.phase] : [],
      ),
    ).toEqual(["started", "ended"]);
    expect(q.events.items.filter((p) => p.kind === "planChanged")).toEqual([
      {
        kind: "planChanged",
        attemptId: q.attemptId,
        items: [
          { id: "1", text: "Draft the outline", state: "complete" },
          { id: "2", text: "Review the notes", state: "active" },
          { id: "3", text: "Publish", state: "pending" },
        ],
      },
    ]);
    const counters = {
      uncachedInput: 114,
      cacheRead: 7,
      cacheWrite: 0,
      output: 19,
      reasoning: 5,
      total: null,
    };
    expect(q.events.items.filter((p) => p.kind === "usageUpdated")).toMatchObject([
      {
        scope: "round",
        attemptId: q.attemptId,
        counters,
        cost: null,
        currency: "USD",
        priceSource: "estimated",
        sessionCost: { total: 0.0004, fresh: true },
      },
    ]);
    const context = q.events.items.filter((p) => p.kind === "contextUpdated");
    expect(context.length).toBeGreaterThan(1);
    expect(context.at(-2)).toEqual({
      kind: "contextUpdated",
      attemptId: q.attemptId,
      usedTokens: 115,
    });
    expect(context.at(-1)).toEqual({
      kind: "contextUpdated",
      attemptId: q.attemptId,
      windowTokens: 200000,
    });
    const usage: unknown = await q.adapter.invoke(q.session, permit("reportTokenUsage"), {
      kind: "service",
      capability: "reportTokenUsage",
      deliveryId: delivery(),
      request: { kind: "usage", scope: "round" },
    });
    const cost: unknown = await q.adapter.invoke(q.session, permit("reportCost"), {
      kind: "service",
      capability: "reportCost",
      deliveryId: delivery(),
      request: { kind: "cost", scope: "session" },
    });
    expect(usage).toEqual({
      kind: "ok",
      value: { kind: "service", result: { scope: "round", nativeSessionId: q.native, counters } },
    });
    expect(cost).toEqual({
      kind: "ok",
      value: {
        kind: "service",
        result: {
          scope: "session",
          nativeSessionId: q.native,
          amounts: [{ amount: 0.0004, currency: "USD", priceSource: "providerEstimated" }],
        },
      },
    });
  } finally {
    await s.close();
  }
}, 60000);

test("A permission request states its command or path, the CLI's title and its reason", async () => {
  const s = await site();
  try {
    const q = await s.open();
    const published: AdapterEventEnvelope["payload"][] = [];
    const approvals = new ClaudeApprovals(q.handle.binding, q.attemptId, (_source, event) =>
      published.push(event),
    );
    const signal = new AbortController().signal;
    void approvals.open(
      "Bash",
      { command: "rm -rf build" },
      {
        requestId: "request-command",
        toolUseID: "toolu_command",
        signal,
        title: "Claude wants to run rm -rf build",
        decisionReason: "The command removes files",
        blockedPath: "/outside",
      },
    );
    void approvals.open(
      "Edit",
      { file_path: "notes/outline.md" },
      { requestId: "request-file", toolUseID: "toolu_file", signal },
    );
    void approvals.open(
      "ExitPlanMode",
      { plan: "1. Read the limiter\n2. Make refill fractional" },
      { requestId: "request-plan", toolUseID: "toolu_plan", signal },
    );
    expect(published[2]).toMatchObject({
      kind: "requestOpened",
      body: {
        kind: "approval",
        tool: "other",
        requestedTool: { id: "toolu_plan", target: "ExitPlanMode" },
        detail: { paths: [], plan: "1. Read the limiter\n2. Make refill fractional" },
      },
    });
    expect(published.slice(0, 2)).toMatchObject([
      {
        kind: "requestOpened",
        body: {
          kind: "approval",
          tool: "command",
          requestedTool: { id: "toolu_command", target: "rm -rf build" },
          detail: {
            title: "Claude wants to run rm -rf build",
            command: "rm -rf build",
            cwd: null,
            paths: ["/outside"],
            reason: "The command removes files",
          },
        },
      },
      {
        kind: "requestOpened",
        body: {
          kind: "approval",
          tool: "file",
          detail: {
            title: null,
            command: null,
            cwd: null,
            paths: ["notes/outline.md"],
            reason: null,
          },
        },
      },
    ]);
    approvals.close();
  } finally {
    await s.close();
  }
}, 60000);

test("A structured question is answered once, also after its reader reconnects", async () => {
  const s = await site();
  try {
    const q = await s.open(),
      root = await q.send("[ask] [hold] Draft the notes");
    await s.control.waitFor("asked", q.native, root);
    expect(
      await q.wait(
        "toolActivity",
        (e) => e.callId === "toolu_question_one" && e.phase === "started",
      ),
    ).toMatchObject({ tool: { name: "AskUserQuestion" } });
    s.control.command(q.native, "question");
    const opened = await q.wait("requestOpened");
    expect(opened).toMatchObject({
      recovery: "liveOnly",
      body: {
        kind: "question",
        questions: [
          {
            key: "1",
            text: "Which tone should the notes take?",
            choices: ["Formal", "Casual"],
            header: "Tone",
            multiple: false,
            options: [
              { label: "Formal", description: "For the release page" },
              { label: "Casual", description: "For the team channel" },
            ],
          },
        ],
      },
    });
    await s.control.waitFor("ready", q.native, root);
    const at = q.handle.records.find((e) => e.payload === opened);
    if (!at || !opened.nativeNode) throw Error("Missing request envelope");
    const later = q.adapter.events(q.session, at.eventId)[Symbol.asyncIterator]();
    const reply = (async () => {
      for (;;) {
        const next: IteratorResult<AdapterEventEnvelope> = await later.next();
        if (next.done) return null;
        const p = next.value.payload;
        if (p.kind === "contentDelta" && p.finalText === "Thanks for the answer") return p;
      }
    })();
    expect(q.handle.approvals.pending.has(opened.requestId)).toBe(true);
    const answer = (text: string) =>
      q.handle.resolveTool({
        binding: q.handle.binding,
        requestId: opened.requestId,
        toolUseId: opened.nativeNode ?? v.parse(v.never(), null),
        deliveryId: v.parse(DeliveryIdSchema, crypto.randomUUID()),
        answer: { kind: "question", answers: [{ questionKey: "1", answer: text }] },
      });
    expect(answer("Formal").kind).toBe("ok");
    expect(answer("Casual")).toMatchObject({ kind: "rejected", reason: "requestExpired" });
    expect(
      (await s.control.waitFor("answer", q.native, "fixture-question-one")).detail,
    ).toMatchObject({
      behavior: "allow",
      updatedInput: {
        questions: expect.any(Array),
        answers: { "Which tone should the notes take?": "Formal" },
      },
    });
    expect(await reply).toMatchObject({ kind: "contentDelta", attemptId: q.attemptId });
    await later.return?.();
    s.control.command(q.native, "finish");
    await q.wait("roundEnded");
    expect(s.control.count("answer", q.native, "fixture-question-one")).toBe(1);
  } finally {
    await s.close();
  }
}, 60000);

test("The mode, the model and the effort change on the CLI's word", async () => {
  const s = await site();
  try {
    const q = await s.open(null, s.adapter(), { selected: "ask", ceiling: "edits" }),
      root = await q.send("Start [hold]");
    await s.control.waitFor("ready", q.native, root);
    expect(await q.wait("permissionApplied")).toMatchObject({
      mode: "ask",
      enforcement: "native",
      effectiveAt: "now",
    });
    const mode = (selected: string) =>
      q.adapter.invoke(q.session, permit("changePermissionDuringRun"), {
        kind: "setPermission",
        capability: "changePermissionDuringRun",
        deliveryId: delivery(),
        selected,
      });
    expect((await mode("edits")).kind).toBe("ok");
    await s.control.waitFor("permission", q.native, "acceptEdits");
    expect(await q.wait("permissionApplied", (e) => e.mode === "edits")).toMatchObject({
      enforcement: "native",
      effectiveAt: "nextTool",
      toolId: null,
    });
    expect(await mode("open")).toMatchObject({ kind: "rejected", reason: "operationRejected" });
    expect(s.control.countFor("permission", q.native)).toBe(1);
    const model = (id: string) =>
      q.adapter.invoke(q.session, permit("changeModel"), {
        kind: "service",
        capability: "changeModel",
        deliveryId: delivery(),
        request: { kind: "changeModel", model: { id, options: {} } },
      });
    expect(await model("unlisted-model")).toMatchObject({
      kind: "rejected",
      reason: "unsupported",
    });
    expect(await model("claude-sonnet-4-6")).toEqual({
      kind: "ok",
      value: {
        kind: "service",
        result: { model: { id: "claude-sonnet-4-6", options: {} }, effectiveAt: "nextTurn" },
      },
    });
    await s.control.waitFor("model", q.native, "claude-sonnet-4-6");
    const options = (value: Record<string, string | number | boolean>) =>
      q.adapter.invoke(q.session, permit("setModelOptions"), {
        kind: "service",
        capability: "setModelOptions",
        deliveryId: delivery(),
        request: { kind: "setModelOptions", options: value },
      });
    expect(await options({ effort: "extreme" })).toMatchObject({ reason: "unsupported" });
    expect(await options({ temperature: 1 })).toMatchObject({ reason: "unsupported" });
    expect(await options({ effort: "high" })).toEqual({
      kind: "ok",
      value: { kind: "service", result: { options: { effort: "high" }, effectiveAt: "nextTurn" } },
    });
    expect((await s.control.waitFor("flags", q.native, q.native)).detail).toEqual({
      effortLevel: "high",
    });
    expect(s.control.countFor("model", q.native)).toBe(1);
    expect(s.control.countFor("flags", q.native)).toBe(1);
    s.control.command(q.native, "finish");
    await q.wait("roundEnded");
    await q.close();

    const silent = await s.open(q.native, s.adapter({ KRAKA_CLAUDE_PERMISSION: "silent" }), {
      selected: "ask",
      ceiling: "edits",
    });
    expect(
      (
        await silent.adapter.invoke(silent.session, permit("selectPermissionMode"), {
          kind: "setPermission",
          capability: "selectPermissionMode",
          deliveryId: delivery(),
          selected: "edits",
        })
      ).kind,
    ).toBe("ok");
    expect(await silent.wait("permissionApplied")).toMatchObject({
      mode: "edits",
      effectiveAt: "unknown",
    });
  } finally {
    await s.close();
  }
}, 60000);

test("A failure names a usage limit or a rejected login only on its own evidence", async () => {
  const s = await site();
  try {
    const limited = await s.open();
    await limited.send("[limit] Draft the notes");
    expect(await limited.wait("roundEnded")).toMatchObject({
      outcome: {
        reason: "failed",
        nativeReason: "error_during_execution",
        failure: { kind: "usageLimit", resetAt: 1767229200000 },
      },
    });
    await limited.close();
    const rejected = await s.open();
    await rejected.send("[auth] Draft the notes");
    expect(await rejected.wait("roundEnded")).toMatchObject({
      outcome: {
        reason: "failed",
        failure: { kind: "authentication", message: "error_during_execution" },
      },
    });
  } finally {
    await s.close();
  }
}, 60000);

test("The instance reads its account, its models and its quota without a session", async () => {
  const s = await site();
  try {
    const authentication = (using = s.adapter()) =>
      using.invoke(instance, permit("checkAuthentication"), {
        kind: "service",
        capability: "checkAuthentication",
        deliveryId: delivery(),
        request: { kind: "checkAuthentication" },
      });
    const models = async (expectedAccount?: string): Promise<unknown> =>
      s.adapter().invoke(instance, permit("listModels"), {
        kind: "service",
        capability: "listModels",
        deliveryId: delivery(),
        request: {
          kind: "listModels",
          ...(expectedAccount !== undefined && {
            verifiedAccount: {
              expectedAccount,
              authorize: () => true,
              authenticationPermit: permit("checkAuthentication"),
            },
          }),
        },
      });
    const quota = async (using = s.adapter()): Promise<unknown> =>
      using.invoke(instance, permit("reportQuota"), {
        kind: "service",
        capability: "reportQuota",
        deliveryId: delivery(),
        request: { kind: "quota" },
      });
    const signedIn = await authentication();
    if (signedIn.kind !== "ok" || !signedIn.value.result.account)
      throw Error(JSON.stringify(signedIn));
    const { account, status } = signedIn.value.result;
    expect(status).toEqual({ state: "yes", verifiedAt: expect.any(Number) });
    expect(account).toMatch(/^[0-9a-f]{64}$/);
    expect(await models()).toMatchObject({
      kind: "ok",
      value: {
        result: {
          models: [
            {
              id: "claude-sonnet-4-6",
              isDefault: true,
              options: { effort: { kind: "enum", values: ["low", "medium", "high"] } },
            },
          ],
        },
      },
    });
    expect(await models(account)).toMatchObject({ kind: "ok" });
    expect(await models("another-account")).toMatchObject({ reason: "notAuthenticated" });
    expect(await quota()).toEqual({
      kind: "rejected",
      reason: "unsupported",
      message: "This account reports no subscription usage window",
    });
    expect(await quota(s.adapter({ KRAKA_CLAUDE_PLAN: "subscription" }))).toEqual({
      kind: "ok",
      value: {
        kind: "service",
        result: {
          account,
          mode: "full",
          windows: [
            {
              id: "five_hour",
              kind: "five_hour",
              unit: "percent",
              durationMinutes: 300,
              used: 42,
              remaining: 58,
              resetAt: Date.parse("2026-01-01T05:00:00.000Z"),
            },
            {
              id: "seven_day",
              kind: "seven_day",
              unit: "percent",
              durationMinutes: 10080,
              used: 7.5,
              remaining: 92.5,
              resetAt: Date.parse("2026-01-07T00:00:00.000Z"),
            },
            {
              id: "seven_day_opus",
              kind: "seven_day_opus",
              unit: "percent",
              durationMinutes: 10080,
              used: 61,
              remaining: 39,
              resetAt: Date.parse("2026-01-07T00:00:00.000Z"),
              label: "Opus",
            },
            {
              id: '["model_scoped","Fable"]',
              kind: "seven_day_model",
              unit: "percent",
              durationMinutes: 10080,
              used: 12,
              remaining: 88,
              resetAt: null,
              label: "Fable",
            },
            {
              id: "extra_usage",
              kind: "extra_usage",
              unit: "percent",
              durationMinutes: null,
              used: 25,
              remaining: 75,
              resetAt: null,
              usedAmount: 1250,
              limitAmount: 5000,
            },
          ],
          planType: "max",
        },
      },
    });
  } finally {
    await s.close();
  }
}, 60000);

const nativeSession = v.parse(NativeSessionIdSchema, "session");
let frames = 0;
const frameId = () => `00000000-0000-4000-8000-${String(++frames).padStart(12, "0")}`;
function turn(overrides: Partial<ClaudeTurnState> = {}): ClaudeTurnState {
  return {
    sessionId: nativeSession,
    attemptId: v.parse(AttemptIdSchema, "attempt"),
    deliveryId: delivery(),
    input: { ...nativeInputIds(frameId()), text: "go" },
    received: true,
    answered: true,
    ended: false,
    blocks: new Map(),
    tools: new Map(),
    tasks: emptyClaudeTasks,
    ...overrides,
  };
}
function translated(state: ClaudeTurnState, raw: Record<string, unknown>) {
  const frame = decodeClaudeCodeFrame({ uuid: frameId(), session_id: nativeSession, ...raw }, 5);
  if (!frame) throw Error("Missing native frame");
  const next = translateClaudeCodeFrame(frame, state);
  return {
    state: next.state,
    events: next.events,
    calls: next.events.flatMap((p) => (p.kind === "toolActivity" ? [p] : [])),
  };
}
const calling = (
  blocks: readonly { id: string; name: string; input: unknown }[],
  parent: string | null = null,
) => ({
  type: "assistant",
  parent_tool_use_id: parent,
  message: { id: "message-" + frames, content: blocks.map((b) => ({ type: "tool_use", ...b })) },
});
const returning = (
  ids: readonly string[],
  result?: unknown,
  parent: string | null = null,
  failed = false,
) => ({
  type: "user",
  parent_tool_use_id: parent,
  message: {
    role: "user",
    content: ids.map((id) => ({
      type: "tool_result",
      tool_use_id: id,
      content: "done",
      is_error: failed,
    })),
  },
  ...(result === undefined ? {} : { tool_use_result: result }),
});
function ended(name: string, input: unknown, result?: unknown, failed = false) {
  const started = translated(turn(), calling([{ id: "call", name, input }]));
  const [end] = translated(started.state, returning(["call"], result, null, failed)).calls;
  if (!end) throw Error("Missing tool end");
  return end;
}

test("an edit, a write and a notebook edit each name the file they changed with a unified patch", () => {
  const hunk = {
    oldStart: 7,
    oldLines: 2,
    newStart: 7,
    newLines: 3,
    lines: [" a", "-b", "+c", "+d"],
  };
  expect(
    ended(
      "Edit",
      { file_path: "/repo/a.ts", old_string: "b", new_string: "c\nd" },
      { filePath: "/repo/a.ts", structuredPatch: [hunk], originalFile: "a\nb\n" },
    ).changes,
  ).toEqual([
    {
      path: "/repo/a.ts",
      change: "modified",
      destination: null,
      patch: "--- a/repo/a.ts\n+++ b/repo/a.ts\n@@ -7,2 +7,3 @@\n a\n-b\n+c\n+d\n",
    },
  ]);
  expect(
    ended("Edit", { file_path: "a.ts", old_string: "b\n", new_string: "c\nd\n" }).changes,
  ).toEqual([
    {
      path: "a.ts",
      change: "modified",
      destination: null,
      patch: "--- a/a.ts\n+++ b/a.ts\n@@ -1,1 +1,2 @@\n-b\n+c\n+d\n",
    },
  ]);
  expect(
    ended("MultiEdit", {
      file_path: "a.ts",
      edits: [
        { old_string: "one", new_string: "1" },
        { old_string: "two", new_string: "" },
      ],
    }).changes?.[0]?.patch,
  ).toBe("--- a/a.ts\n+++ b/a.ts\n@@ -1,1 +1,1 @@\n-one\n+1\n@@ -1,1 +0,0 @@\n-two\n");
  expect(
    ended(
      "Write",
      { file_path: "new.txt", content: "one\ntwo" },
      { type: "create", filePath: "new.txt", content: "one\ntwo", structuredPatch: [] },
    ).changes,
  ).toEqual([
    {
      path: "new.txt",
      change: "created",
      destination: null,
      patch:
        "--- /dev/null\n+++ b/new.txt\n@@ -0,0 +1,2 @@\n+one\n+two\n\\ No newline at end of file\n",
    },
  ]);
  expect(
    ended(
      "Write",
      { file_path: "a.ts", content: "c\n" },
      { type: "update", filePath: "a.ts", content: "c\n", structuredPatch: [hunk] },
    ).changes?.[0],
  ).toMatchObject({ change: "modified", patch: expect.stringContaining("@@ -7,2 +7,3 @@") });
  expect(
    ended("Write", { file_path: "a.ts", content: "c\n" }, { type: "update", structuredPatch: [] })
      .changes,
  ).toEqual([{ path: "a.ts", change: "modified", destination: null, patch: null }]);
  expect(ended("Write", { file_path: "a.ts", content: "c\n" }).changes?.[0]).toEqual({
    path: "a.ts",
    change: "modified",
    destination: null,
    patch: "--- a/a.ts\n+++ b/a.ts\n@@ -0,0 +1,1 @@\n+c\n",
  });
  const notebook = { notebook_path: "n.ipynb", new_source: "x = 2" };
  expect(
    ended("NotebookEdit", notebook, { edit_mode: "replace", old_source: "x = 1" }).changes?.[0]
      ?.patch,
  ).toBe("--- a/n.ipynb\n+++ b/n.ipynb\n@@ -1,1 +1,1 @@\n-x = 1\n+x = 2\n");
  expect(ended("NotebookEdit", { ...notebook, edit_mode: "insert" }).changes?.[0]?.patch).toBe(
    "--- a/n.ipynb\n+++ b/n.ipynb\n@@ -0,0 +1,1 @@\n+x = 2\n",
  );
  expect(ended("NotebookEdit", notebook).changes).toEqual([
    { path: "n.ipynb", change: "modified", destination: null, patch: null },
  ]);
  const refused = ended(
    "Edit",
    { file_path: "a.ts", old_string: "b", new_string: "c" },
    undefined,
    true,
  );
  expect(refused).not.toHaveProperty("changes");
  expect(refused.output).toMatchObject({ status: "failed" });
  expect(ended("Bash", { command: "ls" })).not.toHaveProperty("changes");
}, 30000);

test("a tool's structured result supplies its streams, counts, sources and status", () => {
  const bash = ended(
    "Bash",
    { command: "ls" },
    { stdout: "a\n", stderr: "warn\n", interrupted: false },
  );
  expect(bash.facts).toEqual({ streams: { stdout: "a\n", stderr: "warn\n" } });
  expect(bash.output).toMatchObject({
    text: "done",
    status: "completed",
    result: { stdout: "a\n" },
  });
  expect(
    ended("Bash", { command: "sleep 9" }, { stdout: "", stderr: "", backgroundTaskId: "b1" }).facts,
  ).toEqual({ streams: { stdout: "", stderr: "" }, background: true });
  expect(
    ended(
      "Read",
      { file_path: "a.ts" },
      { type: "text", file: { filePath: "a.ts", content: "", numLines: 12, startLine: 40 } },
    ).facts,
  ).toEqual({ startLine: 40, lineCount: 12 });
  expect(ended("Read", { file_path: "a.png" }, { type: "image", file: {} })).not.toHaveProperty(
    "facts",
  );
  expect(
    ended("Grep", { pattern: "a" }, { mode: "content", numFiles: 2, numLines: 9 }).facts,
  ).toEqual({ matches: 9 });
  expect(ended("Grep", { pattern: "a" }, { numFiles: 2, filenames: ["a", "b"] }).facts).toEqual({
    matches: 2,
  });
  expect(ended("Glob", { pattern: "*" }, { numFiles: 100, totalMatches: 140 }).facts).toEqual({
    matches: 140,
  });
  expect(
    ended("WebFetch", { url: "https://example.test/" }, { code: 404, bytes: 1 }).facts,
  ).toEqual({
    httpStatus: 404,
  });
  expect(
    ended(
      "WebSearch",
      { query: "q" },
      {
        query: "q",
        results: [
          {
            tool_use_id: "s",
            content: [{ title: "A", url: "https://a.test/" }, { url: "https://b.test/" }],
          },
          "Summary text",
        ],
      },
    ).facts,
  ).toEqual({
    sources: [
      { url: "https://a.test/", title: "A" },
      { url: "https://b.test/", title: null },
    ],
  });
  expect(ended("WebSearch", { query: "q" }, { detachedToolCall: true })).not.toHaveProperty(
    "facts",
  );
  expect(ended("Bash", { command: "ls" }, { stdout: "a", stderr: "" }, true)).not.toHaveProperty(
    "facts",
  );

  const two = translated(
    turn(),
    calling([
      { id: "one", name: "Bash", input: { command: "a" } },
      { id: "two", name: "Bash", input: { command: "b" } },
    ]),
  );
  const both = translated(two.state, returning(["one", "two"], { stdout: "a", stderr: "" })).calls;
  expect(both).toHaveLength(2);
  for (const call of both) expect(call).not.toHaveProperty("facts");
}, 30000);

test("a sub-agent's tool calls are recorded under the call that started it and change nothing else", () => {
  const agent = { id: "agent", name: "Task", input: { description: "Review", prompt: "p" } };
  const started = translated(turn(), calling([agent]));
  expect(started.calls).toMatchObject([{ callId: "agent", phase: "started" }]);
  expect(started.calls[0]).not.toHaveProperty("parentCallId");

  const inner = translated(started.state, {
    type: "assistant",
    parent_tool_use_id: "agent",
    message: {
      id: "inner",
      content: [
        { type: "text", text: "Looking" },
        {
          type: "tool_use",
          id: "inner-edit",
          name: "Edit",
          input: { file_path: "a.ts", old_string: "a", new_string: "b" },
        },
        {
          type: "tool_use",
          id: "inner-todo",
          name: "TodoWrite",
          input: { todos: [{ content: "x", status: "pending" }] },
        },
      ],
    },
  });
  expect(inner.events).toEqual(inner.calls);
  expect(inner.calls).toMatchObject([
    { callId: "inner-edit", phase: "started", parentCallId: "agent", tool: { name: "Edit" } },
    { callId: "inner-todo", phase: "started", parentCallId: "agent", tool: { name: "TodoWrite" } },
  ]);
  expect(inner.state.blocks).toBe(started.state.blocks);
  expect(
    translated(inner.state, calling([{ id: "inner-edit", name: "Edit", input: {} }], "agent"))
      .events,
  ).toEqual([]);

  const edited = translated(inner.state, returning(["inner-edit"], undefined, "agent"));
  expect(edited.events).toEqual(edited.calls);
  expect(edited.calls).toMatchObject([
    {
      callId: "inner-edit",
      phase: "ended",
      parentCallId: "agent",
      output: { status: "completed" },
      changes: [{ path: "a.ts", change: "modified" }],
    },
  ]);
  const listed = translated(edited.state, returning(["inner-todo"], undefined, "agent"));
  expect(listed.events).toMatchObject([
    { kind: "toolActivity", callId: "inner-todo", phase: "ended" },
  ]);
  expect(translated(listed.state, returning(["unknown"], undefined, "agent")).events).toEqual([]);

  const waiting = translated(turn({ answered: false, received: false }), calling([agent], "outer"));
  expect(waiting.events).toEqual([]);
  expect(waiting.state.received).toBe(false);
  for (const type of ["stream_event", "tool_progress", "result"])
    expect(
      decodeClaudeCodeFrame(
        { type, uuid: frameId(), session_id: nativeSession, parent_tool_use_id: "agent" },
        5,
      ),
    ).toBeNull();
  expect(
    decodeClaudeCodeFrame(
      {
        type: "assistant",
        uuid: frameId(),
        session_id: nativeSession,
        parent_tool_use_id: "agent",
      },
      5,
    ),
  ).toBeNull();

  const task = (subtype: string, extra: Record<string, unknown>) => {
    const frame = decodeClaudeSessionFrame(
      {
        type: "system",
        subtype,
        uuid: frameId(),
        session_id: nativeSession,
        task_id: "task-1",
        run_id: "r1",
        ...extra,
      },
      5,
    );
    if (frame?.kind !== "task") throw Error("Missing task frame");
    return frame;
  };
  const linked = linkClaudeTask(task("task_started", { tool_use_id: "agent" }), listed.state);
  expect(linked.events).toEqual<unknown>([
    {
      kind: "toolActivity",
      attemptId: listed.state.attemptId,
      callId: "agent",
      phase: "progress",
      relationship: { kind: "root", nativeRootTurnId: listed.state.input.root },
      tool: { name: "Task" },
      input: null,
      output: null,
      facts: { taskId: "task-1" },
    },
  ]);
  expect(
    linkClaudeTask(task("task_progress", { tool_use_id: "agent" }), linked.state).events,
  ).toEqual([]);
  expect(linkClaudeTask(task("task_started", {}), listed.state).events).toEqual([]);
  expect(
    linkClaudeTask(task("task_started", { tool_use_id: "unknown" }), listed.state).events,
  ).toEqual([]);
  const nested = linkClaudeTask(task("task_started", { tool_use_id: "inner-edit" }), listed.state);
  expect(nested.events).toMatchObject([{ callId: "inner-edit", parentCallId: "agent" }]);
}, 30000);

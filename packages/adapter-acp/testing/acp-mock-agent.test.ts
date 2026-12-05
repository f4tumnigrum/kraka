import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import type {
  AdapterCommand,
  AdapterEventPayload,
  ExecutorRegistration,
  ExecutorSession,
  FamilyProbe,
  SessionSetup,
} from "@kraka/environment";
import {
  AttemptIdSchema,
  DeliveryIdSchema,
  ExecutorInstanceIdSchema,
  MessageIdSchema,
  NativeSessionIdSchema,
  ObjectVersionSchema,
} from "@kraka/protocol";
import { acpFamily, createAcpFamily } from "../src/family";
import { acpAgentProfiles } from "../src/profiles";

const agent = join(import.meta.dir, "acp-mock-agent.ts");
const scratch = mkdtempSync(join(tmpdir(), "acp-mock-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }), 30000);
const id = <S extends v.GenericSchema>(schema: S, value: string = crypto.randomUUID()) =>
  v.parse(schema, value);
let logs = 0;

function registration(scenario: string, family: "acp" | "antigravity" = "acp") {
  return {
    family,
    instanceId: id(ExecutorInstanceIdSchema, `mock-${scenario}`),
    version: id(ObjectVersionSchema, "1"),
    displayName: "Mock",
    enabled: true,
    driver: {
      executable: process.execPath,
      args: [agent, scenario],
      endpoint: null,
      configurationRoot: null,
      historyRoot: null,
      variables: {},
    },
    credential: null,
    model: null,
    permission: { ceiling: "open" as const, selected: "ask" as const },
  } satisfies ExecutorRegistration;
}
async function probe(scenario: string, family = acpFamily) {
  const log = join(scratch, `log-${++logs}.jsonl`);
  const reg = registration(scenario, family.family === "antigravity" ? "antigravity" : "acp");
  const result = await family.probe(reg, scratch, {
    ACP_MOCK_LOG: log,
    PATH: process.env.PATH ?? "",
  });
  const received = () => {
    try {
      return readFileSync(log, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as { method?: string; params?: Record<string, unknown> });
    } catch {
      return [];
    }
  };
  return { result, received };
}
const setup = (overrides: Partial<SessionSetup> = {}): SessionSetup => ({
  workingDirectory: scratch,
  additionalDirectories: [],
  environment: {},
  model: { id: "default", options: {} },
  permission: { ceiling: "open", selected: "ask" },
  ...overrides,
});
async function open(p: FamilyProbe, overrides: Partial<SessionSetup> = {}) {
  const attemptId = id(AttemptIdSchema);
  const opened = await p.driver(0).open(null, attemptId, setup(overrides));
  if (opened.kind !== "ok") throw Error(`open rejected: ${opened.reason} ${opened.message}`);
  const session = opened.value;
  const stream = session.events()[Symbol.asyncIterator]();
  const seen: AdapterEventPayload[] = [];
  return {
    session,
    attemptId,
    seen,
    async until(kind: AdapterEventPayload["kind"]) {
      for (;;) {
        const next = await stream.next();
        if (next.done) throw Error(`stream ended before ${kind}`);
        seen.push(next.value.payload);
        if (next.value.payload.kind === kind) return next.value.payload;
      }
    },
    invoke<C extends AdapterCommand>(command: C) {
      const row = p.declaration.matrix[command.capability as keyof typeof p.declaration.matrix];
      return session.invoke(
        {
          capabilityVersion: p.declaration.version,
          support: row && row.kind !== "unsupported" ? row : { kind: "native" },
        },
        command,
      );
    },
    say(text: string) {
      return session.invoke(
        { capabilityVersion: p.declaration.version, support: { kind: "native" } },
        {
          kind: "deliverInput",
          capability: "submitTextInput",
          deliveryId: id(DeliveryIdSchema),
          attemptId,
          input: { id: id(MessageIdSchema), text, attachments: [], references: [] },
        },
      );
    },
  };
}
const closeAll = (s: ExecutorSession) => s.close("finished");

test("The probe reads a tolerant handshake, every capability row and the sign-in step", async () => {
  const { result, received } = await probe("full");
  expect(result.compatibilityAdvisory).toBeNull();
  expect(result.binaryVersion).toBe("9.9.9");
  const m = result.declaration.matrix;
  expect([
    m.resumeSessionAfterProcessExit.kind,
    m.submitImageInput.kind,
    m.readHistory.kind,
    m.updatePlan.kind,
  ]).toEqual(["native", "native", "native", "native"]);
  expect(m.listModels.kind).toBe("unsupported");
  expect(result.declaration.readiness.authenticated.state).toBe("unknown");
  expect(result.declaration.permission.modes).toEqual(["ask", "edits", "open"]);
  const init = received().find((f) => f.method === "initialize");
  expect(init?.params).toMatchObject({
    protocolVersion: 1,
    clientCapabilities: {
      fs: { readTextFile: false, writeTextFile: false },
      terminal: false,
      session: { compaction: {}, notices: {} },
      plan: {},
    },
    clientInfo: { name: "kraka" },
  });
  expect(received().map((f) => f.method)).toEqual(["initialize", "session/list"]);
}, 30000);

test("A whole turn plays every session update in arrival order and answers a permission", async () => {
  const { result } = await probe("full");
  const s = await open(result);
  expect(await s.say("everything please")).toMatchObject({ kind: "ok" });
  const request = await s.until("requestOpened");
  if (request.kind !== "requestOpened" || request.body.kind !== "approval")
    throw Error("no approval");
  expect(request.body.choices.map((c) => [c.key, c.scope])).toEqual([
    ["once", "once"],
    ["always", "session"],
    ["no", "once"],
    ["never", "session"],
  ]);
  expect(
    await s.invoke({
      kind: "deliverAnswer",
      capability: "answerApprovalChoices",
      deliveryId: id(DeliveryIdSchema),
      attemptId: s.attemptId,
      requestId: request.requestId,
      answer: { kind: "reply", messageId: id(MessageIdSchema) } as never,
      reply: { kind: "approval", choiceKey: "always", decision: "allow", scope: "session" },
    }),
  ).toMatchObject({ kind: "ok" });
  const ended = await s.until("roundEnded");
  expect(ended).toMatchObject({ outcome: { reason: "completed", nativeReason: "end_turn" } });
  const kinds = s.seen.map((e) => e.kind);
  expect(kinds).toEqual([
    "contentDelta",
    "contentDelta",
    "contentDelta",
    "sessionObservation",
    "planChanged",
    "toolActivity",
    "requestOpened",
    "toolActivity",
    "toolActivity",
    "toolActivity",
    "toolActivity",
    "planChanged",
    "planChanged",
    "sessionObservation",
    "sessionObservation",
    "contextUpdated",
    "usageUpdated",
    "sessionObservation",
    "sessionObservation",
    "sessionObservation",
    "sessionObservation",
    "sessionObservation",
    "sessionObservation",
    "sessionObservation",
    "usageUpdated",
    "deliveryReceived",
    "roundEnded",
  ]);
  expect(s.seen[0]).toMatchObject({ role: "reasoning", text: "thinking" });
  expect(s.seen[2]).toMatchObject({
    role: "assistant",
    text: "[a.ts](file:///w/a.ts)",
    itemId: "m1",
  });
  expect(s.seen[7]).toMatchObject({
    callId: "edit-1",
    phase: "ended",
    changes: [{ path: "/w/a.ts", change: "modified" }],
  });
  expect(s.seen[10]).toMatchObject({
    callId: "run-1",
    phase: "ended",
    output: { text: "ok", status: "completed", exitCode: 0 },
    facts: { streams: { stdout: "ok", stderr: "" } },
  });
  expect(s.seen[8]).toMatchObject({
    phase: "started",
    facts: { cwd: "/w" },
    input: { command: ["printf", "ok"] },
  });
  expect(s.seen[16]).toMatchObject({ currency: "credits", sessionCost: { total: 0.5 } });
  expect(s.seen[24]).toMatchObject({ scope: "round", counters: { total: 30, output: 15 } });
  const summaries = s.seen.flatMap((e) =>
    e.kind === "sessionObservation" ? [e.redactedSummary] : [],
  );
  expect(summaries).toContain(
    'The agent sent a session update of kind "not_in_v1" that this client does not recognise; the turn continues.',
  );
  expect(summaries).toContain("Automatic context compaction started");
  expect(summaries.join(" ")).not.toContain("foreign");
  await closeAll(s.session);
}, 30000);

test("Stop cancels a running prompt and the round ends stopped", async () => {
  const { result } = await probe("full");
  const s = await open(result);
  await s.say("wait for me");
  await s.until("contentDelta");
  expect(
    await s.invoke({
      kind: "stop",
      capability: "stopRound",
      deliveryId: id(DeliveryIdSchema),
      attemptId: s.attemptId,
    }),
  ).toMatchObject({ kind: "ok" });
  expect(await s.until("roundEnded")).toMatchObject({
    outcome: { reason: "stopped", nativeReason: "cancelled" },
  });
  await closeAll(s.session);
}, 30000);

test("A crash mid-turn becomes a session loss with the exit code", async () => {
  const { result } = await probe("full");
  const s = await open(result);
  await s.say("crash now");
  expect(await s.until("sessionLost")).toMatchObject({
    failure: { kind: "unexpectedExit", code: 3 },
  });
  await closeAll(s.session);
}, 30000);

test("A permission the agent withdraws with $/cancel_request closes its request", async () => {
  const { result } = await probe("full");
  const s = await open(result);
  await s.say("cancel me");
  const opened = await s.until("requestOpened");
  const closed = await s.until("requestClosed");
  if (opened.kind !== "requestOpened" || closed.kind !== "requestClosed") throw Error("unexpected");
  expect(closed.requestId).toBe(opened.requestId);
  expect(await s.until("roundEnded")).toMatchObject({ outcome: { reason: "completed" } });
  await closeAll(s.session);
}, 30000);

test("An error with usage words is a usage limit", async () => {
  const { result } = await probe("full");
  const s = await open(result);
  await s.say("quota");
  expect(await s.until("roundEnded")).toMatchObject({
    outcome: { reason: "failed", failure: { kind: "usageLimit" } },
  });
  await closeAll(s.session);
}, 30000);

test("Authentication required marks the instance signed out and names the terminal sign-in", async () => {
  const { result } = await probe("auth");
  expect(result.declaration.readiness.authenticated.state).toBe("no");
  expect(result.authenticationReason).toBe(
    `Sign in by running: MOCK=1 ${process.execPath} --login`,
  );
  const opened = await result.driver(0).open(null, id(AttemptIdSchema), setup());
  expect(opened).toMatchObject({
    kind: "rejected",
    reason: "notAuthenticated",
    message: expect.stringContaining("--login"),
  });
}, 30000);

test("A newer protocol version and a silent agent are explained", async () => {
  const newer = await probe("version2");
  expect(newer.result.compatibilityAdvisory).toBe("unsupported");
  expect(newer.result.declaration.matrix.startSession).toMatchObject({
    kind: "unsupported",
    reason: expect.stringContaining("version 2"),
  });
  const quiet = createAcpFamily({
    family: "acp",
    supports: () => true,
    launch: (r) => ({ args: r.driver.args ?? [], profile: null }),
    probeTimeout: 300,
  });
  const silent = await probe("silent", quiet);
  expect(silent.result.declaration.matrix.startSession).toMatchObject({
    kind: "unsupported",
    reason: expect.stringContaining("did not answer within"),
  });
}, 30000);

test("Models learned from a session become the catalog, and a chosen model is applied at open", async () => {
  const family = createAcpFamily({
    family: "acp",
    supports: () => true,
    launch: (r) => ({ args: r.driver.args ?? [], profile: null }),
  });
  const first = await probe("full", family);
  const s = await open(first.result);
  await closeAll(s.session);
  const refreshed = await first.result.refresh();
  expect(refreshed.declaration.matrix.listModels.kind).toBe("native");
  expect(refreshed.declaration.version).toBe(first.result.declaration.version + 1);
  expect(refreshed.models?.models.map((m) => [m.id, m.isDefault])).toEqual([
    ["default", false],
    ["m-fast", true],
    ["m-deep", false],
  ]);
  expect(refreshed.models?.models[2]?.options).toEqual({
    thinking: { kind: "enum", values: ["low", "high"] },
    verbose: { kind: "boolean" },
  });
  expect(refreshed.selectModel({ id: "m-deep", options: { thinking: "high" } })).toEqual({
    id: "m-deep",
    options: { thinking: "high" },
  });
  expect(refreshed.selectModel({ id: "m-deep", options: { thinking: "max" } })).toBeNull();
  const chosen = await open(refreshed, {
    model: { id: "m-deep", options: { thinking: "high", verbose: true } },
  });
  await closeAll(chosen.session);
  expect(
    first
      .received()
      .filter((f) => f.method === "session/set_config_option")
      .map((f) => [f.params?.configId, f.params?.value, f.params?.type]),
  ).toEqual([
    ["model", "m-deep", undefined],
    ["thinking", "high", undefined],
    ["verbose", true, "boolean"],
  ]);
  const rejected = await refreshed
    .driver(0)
    .open(null, id(AttemptIdSchema), setup({ model: { id: "m-none", options: {} } }));
  expect(rejected).toMatchObject({ kind: "rejected", reason: "unsupported" });
}, 30000);

test("Permission modes follow a documented profile natively and otherwise by the adapter's answers", async () => {
  const profiled = createAcpFamily({
    family: "acp",
    supports: () => true,
    launch: (r) => ({
      args: r.driver.args ?? [],
      profile: acpAgentProfiles.find((p) => p.id === "antigravity-acp") ?? null,
    }),
  });
  const p = await probe("full", profiled);
  expect(p.result.declaration.permission.enforcement).toBe("native");
  const s = await open(p.result, { permission: { ceiling: "open", selected: "edits" } });
  await s.say("edit please");
  const reply = await s.until("contentDelta");
  expect(reply).toMatchObject({
    text: JSON.stringify({ outcome: { outcome: "selected", optionId: "ok" } }),
  });
  expect(s.seen.some((e) => e.kind === "requestOpened")).toBe(false);
  expect(
    p
      .received()
      .filter((f) => f.method === "session/set_mode")
      .map((f) => f.params?.modeId),
  ).toEqual(["accept-edits"]);
  await s.until("roundEnded");
  await closeAll(s.session);

  const plain = await probe("full");
  expect(plain.result.declaration.permission.enforcement).toBe("adapter");
  const asked = await open(plain.result);
  const changed = await asked.invoke({
    kind: "setPermission",
    capability: "changePermissionDuringRun",
    deliveryId: id(DeliveryIdSchema),
    selected: "open",
  });
  expect(changed).toMatchObject({
    kind: "ok",
    value: { kind: "service", result: { selected: "open" } },
  });
  expect(await asked.until("permissionApplied")).toMatchObject({
    mode: "open",
    enforcement: "adapter",
  });
  await asked.say("edit please");
  expect(await asked.until("contentDelta")).toMatchObject({
    text: JSON.stringify({ outcome: { outcome: "selected", optionId: "ok" } }),
  });
  expect(plain.received().some((f) => f.method === "session/set_mode")).toBe(false);
  await closeAll(asked.session);
}, 30000);

test("A resumed session reopens on its ID and history replays through session/load", async () => {
  const { result } = await probe("full");
  const resumed = await result
    .driver(0)
    .open(id(NativeSessionIdSchema, "old-1"), id(AttemptIdSchema), setup());
  expect(resumed).toMatchObject({ kind: "ok", value: { nativeSessionId: "old-1" } });
  if (resumed.kind === "ok") await resumed.value.close("finished");
  const missing = await result
    .driver(0)
    .open(id(NativeSessionIdSchema, "missing"), id(AttemptIdSchema), setup());
  expect(missing).toMatchObject({ kind: "rejected", reason: "notFound" });
}, 30000);

test("A profile that documents steering inserts text into the running prompt", async () => {
  const profiled = createAcpFamily({
    family: "acp",
    supports: () => true,
    launch: (r) => ({
      args: r.driver.args ?? [],
      profile: acpAgentProfiles.find((p) => p.id === "antigravity-acp") ?? null,
    }),
  });
  const p = await probe("full", profiled);
  expect(p.result.declaration.matrix.steerCurrentRound.kind).toBe("native");
  const s = await open(p.result);
  await s.say("steer me");
  await s.until("contentDelta");
  const messageId = id(MessageIdSchema);
  expect(
    await s.invoke({
      kind: "steer",
      capability: "steerCurrentRound",
      deliveryId: id(DeliveryIdSchema),
      attemptId: s.attemptId,
      mode: "insertCurrent",
      input: { id: messageId, text: "also this", attachments: [], references: [] },
    }),
  ).toMatchObject({ kind: "ok" });
  expect(await s.until("steerRead")).toMatchObject({ messageId });
  expect(await s.until("roundEnded")).toMatchObject({ outcome: { reason: "completed" } });
  expect(
    s.seen.filter((e) => e.kind === "contentDelta").map((e) => (e as { text: string }).text),
  ).toEqual(["first ", "steered"]);
  const prompts = p.received().filter((f) => f.method === "session/prompt");
  expect(
    prompts.map((f) => (f.params?.prompt as { text: string }[] | undefined)?.[0]?.text),
  ).toEqual(["steer me", "also this"]);
  await closeAll(s.session);

  const plain = await probe("full");
  expect(plain.result.declaration.matrix.steerCurrentRound.kind).toBe("unsupported");
}, 30000);

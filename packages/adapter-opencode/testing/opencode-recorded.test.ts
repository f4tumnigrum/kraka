import { expect, test } from "bun:test";
import * as v from "valibot";
import {
  AttemptIdSchema,
  DeliveryIdSchema,
  ExecutorInstanceIdSchema,
  MessageIdSchema,
  ThreadIdSchema,
  type CapabilityId,
} from "@kraka/protocol";
import type {
  AdapterCommand,
  AdapterEventPayload,
  ExecutorRegistration,
  FamilyProbe,
} from "@kraka/environment";
import tools from "../../../fixtures/executors/opencode/recorded-tools.jsonl" with { type: "text" };
import control from "../../../fixtures/executors/opencode/recorded-control.jsonl" with {
  type: "text",
};
import vendored from "./opencode-protocol-2.4.4.json";
import { openRecordedServer } from "./opencode-recorded-server";
import { opencodeFamily } from "../src/family";
import { openCodeErrorTypes, openCodeEventInventory, openCodeEventStatus } from "../src/native";

type Payload = AdapterEventPayload;
const fresh = {
  attempt: () => v.parse(AttemptIdSchema, crypto.randomUUID()),
  delivery: () => v.parse(DeliveryIdSchema, crypto.randomUUID()),
  message: () => v.parse(MessageIdSchema, crypto.randomUUID()),
};
async function replay(recording: string) {
  const server = openRecordedServer(recording);
  const closers: (() => Promise<void>)[] = [];
  const registration: ExecutorRegistration = {
    family: "opencode",
    instanceId: v.parse(ExecutorInstanceIdSchema, "opencode-recorded"),
    version: v.parse(
      v.custom<ExecutorRegistration["version"]>(() => true),
      "1",
    ),
    displayName: "OpenCode recorded",
    enabled: true,
    driver: {
      executable: null,
      endpoint: server.url,
      configurationRoot: null,
      historyRoot: null,
      variables: {},
    },
    credential: null,
    model: null,
    permission: { selected: "ask", ceiling: "open" },
  };
  const probe: FamilyProbe = await opencodeFamily.probe(
    registration,
    "/work",
    {},
    { onClose: (c) => void closers.push(c), now: Date.now, authorize: () => true },
  );
  const attemptId = fresh.attempt();
  const opened = await probe.driver(0).open(null, attemptId, {
    threadTitle: "Recorded",
    workingDirectory: "/work",
    additionalDirectories: [],
    environment: {},
    model: { id: "default", options: {} },
    permission: registration.permission,
  });
  if (opened.kind !== "ok") throw Error("Recorded session did not open: " + opened.message);
  const session = opened.value;
  const seen: Payload[] = [];
  const waiters: { match: (p: Payload) => boolean; done: (p: Payload) => void }[] = [];
  const invoke = (command: AdapterCommand) =>
    session.invoke(
      {
        capabilityVersion: probe.declaration.version,
        support: probe.declaration.matrix[command.capability as CapabilityId] as never,
      },
      command,
    );
  const reading = (async () => {
    for await (const event of session.events()) {
      const p = event.payload;
      seen.push(p);
      if (p.kind === "requestOpened") {
        const deliveryId = fresh.delivery(),
          answerAttempt = fresh.attempt();
        const reply =
          p.body.kind === "question"
            ? {
                kind: "question" as const,
                answers: p.body.questions.map((q) => ({
                  questionKey: q.key,
                  answer: q.choices[0] ?? "",
                })),
              }
            : p.approval?.choices[0];
        void invoke({
          kind: "deliverAnswer",
          capability: "answerApprovalChoices",
          deliveryId,
          attemptId: answerAttempt,
          requestId: p.requestId,
          answer: {
            authorId: "owner",
            at: Date.now(),
            attemptId: answerAttempt,
            deliveryId,
            content: { kind: "message", messageId: fresh.message() },
          } as never,
          reply: reply as never,
        });
      }
      for (const w of [...waiters])
        if (w.match(p)) {
          waiters.splice(waiters.indexOf(w), 1);
          w.done(p);
        }
    }
  })();
  const until = <K extends Payload["kind"]>(
    kind: K,
    match: (p: Extract<Payload, { kind: K }>) => boolean = () => true,
  ) =>
    new Promise<Extract<Payload, { kind: K }>>((resolve, reject) => {
      const test = (p: Payload): p is Extract<Payload, { kind: K }> =>
        p.kind === kind && match(p as Extract<Payload, { kind: K }>);
      const hit = seen.find(test);
      if (hit) return resolve(hit);
      const timer = setTimeout(() => reject(Error("No " + kind + " from the recording")), 8_000);
      waiters.push({
        match: test,
        done: (p) => {
          clearTimeout(timer);
          resolve(p as Extract<Payload, { kind: K }>);
        },
      });
    });
  const input = (text: string) => ({ id: fresh.message(), text, attachments: [], references: [] });
  return {
    seen,
    until,
    invoke,
    attemptId,
    input,
    server,
    async close() {
      await session.close("finished");
      await reading.catch(() => {});
      for (const c of closers.reverse()) await c();
      await server.close();
    },
  };
}
const of = <K extends Payload["kind"]>(events: Payload[], kind: K) =>
  events.filter((p): p is Extract<Payload, { kind: K }> => p.kind === kind);

test("A recorded OpenCode 2.4.4 turn reaches the round with tools, approvals, a form and usage", async () => {
  const r = await replay(tools);
  const sent = await r.invoke({
    kind: "deliverInput",
    capability: "submitTextInput",
    deliveryId: fresh.delivery(),
    attemptId: r.attemptId,
    input: r.input("Inspect and edit"),
  });
  expect(sent).toMatchObject({ kind: "ok", value: { kind: "written" } });
  const ended = await r.until("roundEnded");
  expect(ended.outcome).toEqual({ reason: "completed", nativeReason: null });
  expect(r.server.remaining()).toEqual([]);
  const activities = of(r.seen, "toolActivity");
  const done = Object.fromEntries(
    activities
      .filter((p) => p.phase === "ended")
      .map((p) => [p.tool?.name + ":" + String(p.callId), p]),
  );
  const byName = (name: string) =>
    activities.filter((p) => p.phase === "ended" && p.tool?.name === name);
  expect(activities.filter((p) => p.phase === "started").map((p) => p.tool)).toEqual([
    { name: "shell", hint: "command" },
    { name: "glob", hint: "search" },
    { name: "read", hint: "read" },
    { name: "grep", hint: "search" },
    { name: "edit", hint: "edit" },
    { name: "write", hint: "edit" },
    { name: "shell", hint: "command" },
    { name: "question" },
  ]);
  expect(Object.keys(done)).toHaveLength(8);
  const [failing, long] = byName("shell");
  expect(failing?.output).toMatchObject({ status: "completed", exitCode: 3 });
  expect(long?.output).toMatchObject({
    exitCode: 0,
    truncated: true,
    fullOutputPath: expect.stringMatching(/^\/home\/\.local\/share\/opencode\/shell\/.+\.out$/),
  });
  expect(byName("edit")[0]?.changes).toEqual([
    {
      path: "notes.txt",
      change: "modified",
      destination: null,
      patch: expect.stringContaining("@@ -1,2 +1,2 @@\n alpha\n-beta\n+gamma\n"),
    },
  ]);
  expect(byName("write")[0]?.changes).toEqual([
    { path: "new.txt", change: "created", destination: null, patch: null },
  ]);
  const requests = of(r.seen, "requestOpened");
  expect(requests.map((p) => p.body.kind)).toEqual([
    "approval",
    "approval",
    "approval",
    "approval",
    "question",
  ]);
  expect(requests[0]?.body).toMatchObject({
    tool: "command",
    choices: [{ key: "once" }, { key: "session" }, { key: "always" }, { key: "reject" }],
  });
  expect(requests[4]?.body).toMatchObject({
    questions: [{ key: "q0", text: "Which color?", header: "Color", choices: ["jade", "ochre"] }],
  });
  expect(
    of(r.seen, "contentDelta")
      .filter((p) => p.finalText !== null)
      .map((p) => [p.role, p.finalText]),
  ).toEqual([
    ["reasoning", "Let me look at the files. "],
    ["assistant", "I will inspect the folder. "],
    ["reasoning", "Wrap up. "],
    ["assistant", "All done. "],
  ]);
  const usage = of(r.seen, "usageUpdated");
  expect(usage).toHaveLength(6);
  expect(usage[0]).toMatchObject({
    counters: { cacheRead: 200, reasoning: 7 },
    currency: "USD",
    priceSource: "reported",
  });
  expect(of(r.seen, "sessionObservation").filter((p) => p.category !== "other")).toEqual([]);
  await r.close();
}, 30_000);

test("Recorded OpenCode tool events keep native order within each call", async () => {
  const r = await replay(tools);
  await r.invoke({
    kind: "deliverInput",
    capability: "submitTextInput",
    deliveryId: fresh.delivery(),
    attemptId: r.attemptId,
    input: r.input("Inspect and edit"),
  });
  await r.until("roundEnded");
  const phases = new Map<string, string[]>();
  for (const p of of(r.seen, "toolActivity"))
    phases.set(String(p.callId), [...(phases.get(String(p.callId)) ?? []), p.phase]);
  for (const list of phases.values()) {
    expect(list[0]).toBe("started");
    expect(list.at(-1)).toBe("ended");
  }
  const kinds = r.seen.map((p) => p.kind);
  expect(kinds.indexOf("roundStarted")).toBeLessThan(kinds.indexOf("toolActivity"));
  expect(kinds.lastIndexOf("roundEnded")).toBe(kinds.length - 1);
  await r.close();
}, 30_000);

test("Recorded steering, queueing, an interrupt, a compaction and an auth failure settle their rounds", async () => {
  const r = await replay(control);
  const send = (text: string) =>
    r.invoke({
      kind: "deliverInput",
      capability: "submitTextInput",
      deliveryId: fresh.delivery(),
      attemptId: r.attemptId,
      input: r.input(text),
    });
  await send("Turn one");
  await r.until("toolActivity");
  const steer = await r.invoke({
    kind: "steer",
    capability: "steerCurrentRound",
    deliveryId: fresh.delivery(),
    attemptId: r.attemptId,
    mode: "insertCurrent",
    input: r.input("Also say hi"),
  });
  const queued = await r.invoke({
    kind: "steer",
    capability: "queueNextInput",
    deliveryId: fresh.delivery(),
    attemptId: r.attemptId,
    mode: "queueNext",
    input: r.input("Queued follow-up"),
  });
  expect([steer.kind, queued.kind]).toEqual(["ok", "ok"]);
  const first = await r.until("roundEnded");
  expect(first.outcome.reason).toBe("completed");
  expect(of(r.seen, "steerRead")).toHaveLength(2);
  await send("Stop me");
  await r.until("toolActivity", (p) => p.phase === "progress" && p.tool?.name === "shell");
  expect(
    await r.invoke({
      kind: "stop",
      capability: "stopRound",
      deliveryId: fresh.delivery(),
      attemptId: r.attemptId,
    }),
  ).toMatchObject({ kind: "ok" });
  const stopped = await r.until("roundEnded", (p) => p.nativeRootTurnId !== first.nativeRootTurnId);
  expect(stopped.outcome).toEqual({ reason: "stopped", nativeReason: "user" });
  const threadId = v.parse(ThreadIdSchema, crypto.randomUUID());
  const compact = await r.invoke({
    kind: "service",
    capability: "compactContext",
    deliveryId: fresh.delivery(),
    request: { kind: "compact", instructions: null, threadId },
  });
  expect(compact).toMatchObject({ kind: "ok", value: { result: { state: { kind: "accepted" } } } });
  const operation = await r.until("contextOperation");
  expect(operation.result.state).toMatchObject({
    kind: "completed",
    summary: expect.stringContaining("## Objective"),
  });
  await send("Auth fail");
  const failed = await r.until(
    "roundEnded",
    (p) =>
      p.nativeRootTurnId !== first.nativeRootTurnId &&
      p.nativeRootTurnId !== stopped.nativeRootTurnId,
  );
  expect(failed.outcome).toMatchObject({
    reason: "failed",
    failure: { kind: "authentication" },
    nativeReason: "provider.auth",
  });
  expect(of(r.seen, "roundStarted")).toHaveLength(3);
  expect(r.server.remaining()).toEqual([]);
  await r.close();
}, 30_000);

test("Every OpenCode 2.4.4 event and error type is classified by the inventory", () => {
  expect(vendored.version).toBe("2.4.4");
  expect(vendored.events.filter((type) => !openCodeEventStatus(type))).toEqual([]);
  expect(vendored.eventPrefixes.filter((prefix) => !openCodeEventStatus(prefix + "call"))).toEqual(
    [],
  );
  expect(
    Object.keys(openCodeEventInventory).filter((type) => !vendored.events.includes(type)),
  ).toEqual([]);
  expect(vendored.errorTypes.filter((type) => !(type in openCodeErrorTypes))).toEqual([]);
  expect(
    Object.keys(openCodeErrorTypes).filter((type) => !vendored.errorTypes.includes(type)),
  ).toEqual([]);
}, 5_000);

test("The OpenCode routes the adapter calls exist in the 2.4.4 API", () => {
  const routes = [
    "GET /api/info",
    "GET /api/event",
    "POST /api/session",
    "GET /api/session/{sessionID}",
    "PATCH /api/session/{sessionID}",
    "POST /api/session/{sessionID}/prompt",
    "POST /api/session/{sessionID}/interrupt",
    "POST /api/session/{sessionID}/compact",
    "POST /api/session/{sessionID}/fork",
    "POST /api/session/{sessionID}/model",
    "POST /api/session/{sessionID}/revert/stage",
    "POST /api/session/{sessionID}/revert/commit",
    "DELETE /api/session/{sessionID}/revert",
    "GET /api/session/{sessionID}/message",
    "GET /api/session/{sessionID}/message/{messageID}",
    "GET /api/session/{sessionID}/inbox",
    "GET /api/session/{sessionID}/permission",
    "POST /api/session/{sessionID}/permission/{requestID}/reply",
    "GET /api/session/{sessionID}/form",
    "POST /api/session/{sessionID}/form/{formID}/reply",
    "GET /api/session/active",
    "GET /api/model",
    "GET /api/model/default",
    "GET /api/credential",
    "GET /api/integration",
    "POST /api/integration/{integrationID}/connect/oauth",
    "GET /api/integration/{integrationID}/connect/oauth/{attemptID}",
    "DELETE /api/integration/{integrationID}/connect/oauth/{attemptID}",
    "GET /api/experimental/usage/limits",
    "PUT /api/experimental/mcp/{server}",
    "GET /api/mcp",
    "GET /api/session",
  ];
  expect(routes.filter((route) => !vendored.paths.includes(route))).toEqual([]);
  expect(vendored.permissionReplies).toEqual(["once", "always", "reject"]);
}, 5_000);

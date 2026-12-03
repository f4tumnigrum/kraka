import { expect, test } from "bun:test";
import { join } from "node:path";
import * as v from "valibot";
import {
  AttemptIdSchema,
  DeliveryIdSchema,
  ExecutorInstanceIdSchema,
  MessageIdSchema,
  NativeRootTurnIdSchema,
  ObjectVersionSchema,
  PrincipalIdSchema,
  RoundIdSchema,
  type AttemptId,
} from "@kraka/protocol";
import type { AdapterEventPayload, ExecutorSession } from "@kraka/environment";
import { parseReplayScript, type ReplayScript } from "../src/script";
import { createReplayScriptFamily } from "./script-family";

const directory = join(import.meta.dir, "../../../fixtures/replay-scripts");
const names = [
  "tool-turn",
  "approval-turn",
  "long-turn",
  "conversation",
  "queued-input",
  "question-task",
] as const;
const scripts = new Map<string, ReplayScript>();
for (const name of names)
  scripts.set(name, parseReplayScript(await Bun.file(join(directory, `${name}.jsonl`)).text()));
const script = (name: (typeof names)[number]) => {
  const found = scripts.get(name);
  if (!found) throw Error(`Missing ${name}`);
  return found;
};
const registration = {
  family: "replay" as const,
  instanceId: v.parse(ExecutorInstanceIdSchema, "replay-script"),
  version: v.parse(ObjectVersionSchema, "1"),
  displayName: "Replay",
  enabled: true,
  driver: {
    executable: null,
    endpoint: null,
    configurationRoot: null,
    historyRoot: null,
    variables: {},
  },
  credential: null,
  model: null,
  permission: { ceiling: "open", selected: "ask" },
} as const;
const permit = { capabilityVersion: 1, support: { kind: "native" } } as const;
const id = <S extends v.GenericSchema>(schema: S) => v.parse(schema, crypto.randomUUID());

async function harness() {
  const replay = createReplayScriptFamily([...scripts.values()], { paceMs: 0 });
  const probe = await replay.family.probe(registration, ".", {});
  const driver = probe.driver(0);
  async function open(model: string, resume: ExecutorSession["nativeSessionId"] = null) {
    const attemptId = id(AttemptIdSchema);
    const opened = await driver.open(resume, attemptId, {
      workingDirectory: ".",
      additionalDirectories: [],
      environment: {},
      model: { id: model, options: {} },
      permission: { ceiling: "open", selected: "ask" },
    });
    if (opened.kind !== "ok") throw Error(opened.reason);
    const session = opened.value;
    const iterator = session.events()[Symbol.asyncIterator]();
    const seen: AdapterEventPayload[] = [];
    async function until(kind: AdapterEventPayload["kind"]) {
      for (;;) {
        const next = await iterator.next();
        if (next.done) throw Error("Events ended");
        seen.push(next.value.payload);
        if (next.value.payload.kind === kind) return next.value.payload;
      }
    }
    async function send(text: string): Promise<AttemptId> {
      const attempt = id(AttemptIdSchema);
      const written = await session.invoke(permit, {
        kind: "deliverInput",
        capability: "submitTextInput",
        attemptId: attempt,
        deliveryId: id(DeliveryIdSchema),
        input: { id: v.parse(MessageIdSchema, "m"), text, attachments: [], references: [] },
      });
      if (written.kind !== "ok") throw Error(written.message ?? written.reason);
      return attempt;
    }
    return { session, seen, until, send };
  }
  return { replay, probe, open };
}

test("every checked-in replay script parses and names its model and sources", () => {
  for (const [name, parsed] of scripts) {
    expect(parsed.header.scenario).toBe(name);
    expect(parsed.turns.length).toBeGreaterThan(0);
    for (const source of parsed.header.derivedFrom)
      expect(Bun.file(join(directory, "../..", source)).size).toBeGreaterThan(0);
  }
  expect(script("conversation").turns).toHaveLength(2);
}, 5000);

test("a round reports the mode its session was opened in", async () => {
  const replay = createReplayScriptFamily([script("conversation")], { paceMs: 0 });
  const probe = await replay.family.probe(registration, ".", {});
  const root = v.parse(NativeRootTurnIdSchema, "root");
  for (const selected of ["ask", "edits", "open"] as const) {
    const opened = await probe.driver(0).open(null, id(AttemptIdSchema), {
      workingDirectory: ".",
      additionalDirectories: [],
      environment: {},
      model: { id: script("conversation").header.model.id, options: {} },
      permission: { ceiling: "open", selected },
    });
    if (opened.kind !== "ok") throw Error(opened.reason);
    const ids = { roundId: id(RoundIdSchema), attemptId: id(AttemptIdSchema) };
    const started: AdapterEventPayload = {
      kind: "roundStarted",
      attemptId: ids.attemptId,
      nativeRootTurnId: root,
      at: 5,
    };
    expect<unknown>(opened.value.view.update?.(started, ids)).toEqual({
      kind: "round.started",
      ...ids,
      nativeSessionId: opened.value.nativeSessionId,
      nativeRootTurnId: root,
      startedAt: 5,
      selectedMode: selected,
      effectiveMode: selected,
      supportedModes: ["ask", "edits", "open"],
      enforcement: "adapter",
    });
    expect(
      opened.value.view.update?.(
        { kind: "steerRead", attemptId: ids.attemptId, messageId: v.parse(MessageIdSchema, "m") },
        ids,
      ),
    ).toBeNull();
    await opened.value.close("finished");
  }
}, 5000);

test("a script error names its physical line", () => {
  const source = [
    '{"kind":"header","family":"replay","protocol":"Kraka replay script v1","sourceRevision":"1","scenario":"x","description":"x","model":{"id":"m","displayName":"M"},"derivedFrom":[]}',
    '{"kind":"turn","seq":1,"prompt":"p"}',
    '{"kind":"text","seq":2,"id":"a","deltas":["x"]}',
  ];
  expect(() => parseReplayScript("")).toThrow("line 1");
  expect(() => parseReplayScript(source[0] ?? "")).toThrow("at line 2");
  expect(() => parseReplayScript([source[0], source[2]].join("\n"))).toThrow("line 2");
  expect(() =>
    parseReplayScript([...source, '{"kind":"text","seq":4,"id":"b","deltas":["y"]}'].join("\n")),
  ).toThrow("line 4");
  expect(() =>
    parseReplayScript(
      [...source, '{"kind":"text","seq":3,"id":"b","deltas":["y"],"when":"allow"}'].join("\n"),
    ),
  ).toThrow("line 4");
  expect(() =>
    parseReplayScript([...source, '{"kind":"text","seq":3,"id":"a","deltas":["y"]}'].join("\n")),
  ).toThrow("Repeated step id at line 4");
  expect(() =>
    parseReplayScript(source.join("\n").replace('"derivedFrom":[]', '"derivedFrom":["../x"]')),
  ).toThrow("line 1");
}, 5000);

test("the family lists one model per script and plays tool calls with output, exit code and patch", async () => {
  const h = await harness();
  expect(h.probe.models?.models.map((m) => m.id)).toEqual([
    "replay-tools",
    "replay-approval",
    "replay-long",
    "replay-conversation",
    "replay-queue",
    "replay-question",
  ]);
  expect(h.probe.selectModel(null)).toEqual({ id: "replay-tools", options: {} });
  expect(h.probe.selectModel({ id: "replay-long", options: { effort: "high" } })).toBeNull();
  const s = await h.open("replay-tools");
  await s.send("anything");
  await s.until("roundEnded");
  const tools = s.seen.filter((e) => e.kind === "toolActivity");
  expect(tools.map((e) => [String(e.callId), e.tool?.hint, e.phase])).toEqual<
    [string, string | undefined, string][]
  >([
    ["sample-command", "command", "started"],
    ["sample-command", "command", "progress"],
    ["sample-command", "command", "ended"],
    ["sample-edit", "edit", "started"],
    ["sample-edit", "edit", "ended"],
    ["sample-check", "command", "started"],
    ["sample-check", "command", "progress"],
    ["sample-check", "command", "ended"],
  ]);
  expect(tools[2]).toMatchObject({
    output: { text: "amber\n", exitCode: 0 },
    facts: { durationMs: 50 },
  });
  expect(tools[4]).toMatchObject({
    changes: [
      { path: "notes.txt", change: "modified", patch: "@@ -1 +1,2 @@\n markers\n+amber\n" },
    ],
  });
  expect(s.seen.filter((e) => e.kind === "fileChanged")).toHaveLength(1);
  expect(s.seen.at(-2)).toMatchObject({
    kind: "contentDelta",
    role: "assistant",
    finalText: "The marker was amber.",
  });
  expect(s.seen.at(-1)).toMatchObject({ kind: "roundEnded", outcome: { reason: "completed" } });
  expect(await s.session.close("finished")).toEqual({ kind: "ok", value: undefined });
}, 5000);

test("an approval continues when allowed and ends cleanly when declined", async () => {
  for (const decision of ["allow", "deny"] as const) {
    const h = await harness();
    const s = await h.open("replay-approval");
    const attemptId = await s.send("Run the marker command after approval.");
    const opened = await s.until("requestOpened");
    if (opened.kind !== "requestOpened") throw Error("Expected a request");
    expect(opened.body).toMatchObject({ kind: "approval", tool: "command" });
    const answer = await s.session.invoke(
      { capabilityVersion: 1, support: { kind: "native" } },
      {
        kind: "deliverAnswer",
        capability: "answerApprovalChoices",
        attemptId,
        deliveryId: id(DeliveryIdSchema),
        requestId: opened.requestId,
        answer: {
          authorId: v.parse(PrincipalIdSchema, "owner"),
          at: 1,
          attemptId,
          deliveryId: id(DeliveryIdSchema),
          content: { kind: "message", messageId: v.parse(MessageIdSchema, "r") },
        },
        reply: { kind: "approval", choiceKey: decision, decision, scope: "once" },
      },
    );
    expect(answer.kind).toBe("ok");
    const end = await s.until("roundEnded");
    expect(end).toMatchObject({ outcome: { reason: "completed" } });
    const final = s.seen.find((e) => e.kind === "contentDelta" && e.finalText !== null);
    expect(final).toMatchObject({
      finalText: decision === "allow" ? "The marker was coral." : "The command was not run.",
    });
    expect(s.seen.some((e) => e.kind === "toolActivity")).toBe(decision === "allow");
    expect(s.seen.some((e) => e.kind === "deliveryReceived")).toBe(true);
  }
}, 5000);

test("a held turn stops on request and a released turn finishes", async () => {
  const h = await harness();
  const stopped = await h.open("replay-long");
  const attemptId = await stopped.send("Describe three shades of blue.");
  await stopped.until("contentDelta");
  const stop = await stopped.session.invoke(permit, {
    kind: "stop",
    capability: "stopRound",
    attemptId,
    deliveryId: id(DeliveryIdSchema),
  });
  expect(stop.kind).toBe("ok");
  expect(await stopped.until("roundEnded")).toMatchObject({ outcome: { reason: "stopped" } });
  const released = await h.open("replay-long");
  await released.send("Describe three shades of blue.");
  await released.until("contentDelta");
  await Bun.sleep(5);
  expect(h.replay.release()).toBe(1);
  expect(await released.until("roundEnded")).toMatchObject({ outcome: { reason: "completed" } });
  expect(
    released.seen.some(
      (e) => e.kind === "contentDelta" && e.finalText === "Cobalt and sky follow.",
    ),
  ).toBe(true);
}, 5000);

test("turns advance per native session, survive reopening and run out explicitly", async () => {
  const h = await harness();
  const first = await h.open("replay-conversation");
  await first.send("one");
  await first.until("roundEnded");
  await first.session.close("finished");
  const again = await h.open("replay-conversation", first.session.nativeSessionId);
  await again.send("two");
  await again.until("roundEnded");
  expect(again.seen.find((e) => e.kind === "contentDelta" && e.finalText)).toMatchObject({
    finalText: "The flag was cobalt.",
  });
  const exhausted = await again.session.invoke(permit, {
    kind: "deliverInput",
    capability: "submitTextInput",
    attemptId: id(AttemptIdSchema),
    deliveryId: id(DeliveryIdSchema),
    input: { id: v.parse(MessageIdSchema, "m"), text: "three", attachments: [], references: [] },
  });
  expect(exhausted).toMatchObject({ kind: "rejected", reason: "operationRejected" });
  const fresh = await createReplayScriptFamily([script("conversation")], {
    paceMs: 0,
  }).family.probe(registration, ".", {});
  const reopened = await fresh.driver(1).open(first.session.nativeSessionId, id(AttemptIdSchema), {
    workingDirectory: ".",
    additionalDirectories: [],
    environment: {},
    model: { id: "replay-conversation", options: {} },
    permission: { ceiling: "open", selected: "ask" },
  });
  expect(reopened.kind).toBe("ok");
}, 5000);

test("a question waits for its answer and a task reports a sub-agent", async () => {
  const h = await harness();
  const s = await h.open("replay-question");
  const attemptId = await s.send("x");
  const opened = await s.until("requestOpened");
  if (opened.kind !== "requestOpened") throw Error("Expected a request");
  expect(opened.body).toMatchObject({ kind: "question", questions: [{ key: "color" }] });
  await s.session.invoke(permit, {
    kind: "deliverAnswer",
    capability: "answerApprovalChoices",
    attemptId,
    deliveryId: id(DeliveryIdSchema),
    requestId: opened.requestId,
    answer: {
      authorId: v.parse(PrincipalIdSchema, "owner"),
      at: 1,
      attemptId,
      deliveryId: id(DeliveryIdSchema),
      content: { kind: "message", messageId: v.parse(MessageIdSchema, "r") },
    },
    reply: { kind: "question", answers: [{ questionKey: "color", answer: "green" }] },
  });
  await s.until("roundEnded");
  expect(
    s.seen
      .filter((e) => e.kind === "childChanged")
      .map((e) => e.kind === "childChanged" && e.state),
  ).toEqual(["started", "completed"]);
  expect(s.seen.find((e) => e.kind === "toolActivity")).toMatchObject({ tool: { hint: "agent" } });
}, 5000);

test("a turn marked lost refuses its first delivery as unsafe to retry and plays on the next", async () => {
  const lost = parseReplayScript(
    [
      {
        kind: "header",
        family: "replay",
        protocol: "Kraka replay script v1",
        sourceRevision: "bb5b9c6",
        scenario: "lost-turn",
        description: "Lose the first delivery of the only input.",
        model: { id: "replay-lost", displayName: "Replay: lost delivery" },
        derivedFrom: ["fixtures/executors/codex/resume.jsonl"],
      },
      { kind: "turn", seq: 1, prompt: "Note the color slate.", lost: true },
      { kind: "text", seq: 2, id: "lost-noted", deltas: ["Noted the color ", "slate."] },
    ]
      .map((line) => JSON.stringify(line))
      .join("\n"),
  );
  const probe = await createReplayScriptFamily([lost], { paceMs: 0 }).family.probe(
    registration,
    ".",
    {},
  );
  const opened = await probe.driver(0).open(null, id(AttemptIdSchema), {
    workingDirectory: ".",
    additionalDirectories: [],
    environment: {},
    model: { id: "replay-lost", options: {} },
    permission: { ceiling: "open", selected: "ask" },
  });
  if (opened.kind !== "ok") throw Error(opened.reason);
  const deliver = () =>
    opened.value.invoke(permit, {
      kind: "deliverInput",
      capability: "submitTextInput",
      attemptId: id(AttemptIdSchema),
      deliveryId: id(DeliveryIdSchema),
      input: {
        id: v.parse(MessageIdSchema, "m"),
        text: "Note the color slate.",
        attachments: [],
        references: [],
      },
    });
  expect(await deliver()).toMatchObject({ kind: "rejected", reason: "unsafeToRetry" });
  expect(await deliver()).toMatchObject({ kind: "ok" });
  await opened.value.close("finished");
}, 5000);

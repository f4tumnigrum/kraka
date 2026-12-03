import { expect, test } from "bun:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import type { AdapterEventPayload, ExecutorRegistration } from "@kraka/environment";
import {
  AttemptIdSchema,
  DeliveryIdSchema,
  ExecutorInstanceIdSchema,
  MessageIdSchema,
  ObjectVersionSchema,
} from "@kraka/protocol";
import { acpFamily } from "../src/family";

const peer = join(import.meta.dir, "acp-fixture-peer.ts");
const fixture = (name: string) => join(import.meta.dir, "../../../fixtures/executors/acp", name);
const id = <S extends v.GenericSchema>(schema: S, value: string = crypto.randomUUID()) =>
  v.parse(schema, value);
const registration = (name: string): ExecutorRegistration => ({
  family: "acp",
  instanceId: id(ExecutorInstanceIdSchema, name),
  version: id(ObjectVersionSchema, "1"),
  displayName: name,
  enabled: true,
  driver: {
    executable: process.execPath,
    args: [peer, fixture(name)],
    endpoint: null,
    configurationRoot: null,
    historyRoot: null,
    variables: {},
  },
  credential: null,
  model: null,
  permission: { ceiling: "ask", selected: "ask" },
});

async function replay(name: string) {
  const probe = await acpFamily.probe(registration(name), tmpdir(), {
    PATH: process.env.PATH ?? "",
  });
  const attemptId = id(AttemptIdSchema);
  const opened = await probe.driver(0).open(null, attemptId, {
    workingDirectory: tmpdir(),
    additionalDirectories: [],
    environment: {},
    model: { id: "default", options: {} },
    permission: { ceiling: "ask", selected: "ask" },
  });
  if (opened.kind !== "ok") throw Error(`open rejected: ${opened.message}`);
  const session = opened.value;
  const stream = session.events()[Symbol.asyncIterator]();
  const seen: AdapterEventPayload[] = [];
  const permit = {
    capabilityVersion: probe.declaration.version,
    support: { kind: "native" } as const,
  };
  return {
    probe,
    session,
    seen,
    async until(kind: AdapterEventPayload["kind"]) {
      for (;;) {
        const next = await stream.next();
        if (next.done) throw Error(`stream ended before ${kind}`);
        seen.push(next.value.payload);
        if (next.value.payload.kind === kind) return next.value.payload;
      }
    },
    say: (text: string) =>
      session.invoke(permit, {
        kind: "deliverInput",
        capability: "submitTextInput",
        deliveryId: id(DeliveryIdSchema),
        attemptId,
        input: { id: id(MessageIdSchema), text, attachments: [], references: [] },
      }),
    stop: () =>
      session.invoke(permit, {
        kind: "stop",
        capability: "stopRound",
        deliveryId: id(DeliveryIdSchema),
        attemptId,
      }),
    answer: (
      requestId: Extract<AdapterEventPayload, { kind: "requestOpened" }>["requestId"],
      key: string,
    ) =>
      session.invoke(permit, {
        kind: "deliverAnswer",
        capability: "answerApprovalChoices",
        deliveryId: id(DeliveryIdSchema),
        attemptId,
        requestId,
        answer: { kind: "decision", choiceKey: key } as never,
        reply: { kind: "approval", choiceKey: key, decision: "allow", scope: "once" },
      }),
  };
}

test("The ACP SDK example agent's captured turn translates in order over stdio", async () => {
  const r = await replay("reference-turn.jsonl");
  expect(r.probe.declaration.matrix.resumeSessionAfterProcessExit.kind).toBe("unsupported");
  expect(r.probe.declaration.matrix.submitImageInput.kind).toBe("unsupported");
  await r.say("Hello");
  const request = await r.until("requestOpened");
  if (request.kind !== "requestOpened" || request.body.kind !== "approval")
    throw Error("no approval");
  expect(request.body).toMatchObject({
    tool: "file",
    detail: {
      title: "Modifying critical configuration file",
      paths: ["/home/user/project/config.json"],
    },
    choices: [
      { key: "allow", scope: "once" },
      { key: "reject", scope: "once" },
    ],
  });
  expect(await r.answer(request.requestId, "allow")).toMatchObject({ kind: "ok" });
  await r.until("roundEnded");
  expect(r.seen.map((e) => e.kind)).toEqual([
    "contentDelta",
    "toolActivity",
    "toolActivity",
    "contentDelta",
    "toolActivity",
    "requestOpened",
    "toolActivity",
    "contentDelta",
    "deliveryReceived",
    "roundEnded",
  ]);
  expect(r.seen[1]).toMatchObject({
    phase: "started",
    tool: { name: "Reading project files", hint: "read" },
    input: { path: "/project/README.md" },
  });
  expect(r.seen[2]).toMatchObject({
    phase: "ended",
    output: { text: "# My Project\n\nThis is a sample project...", status: "completed" },
  });
  expect(r.seen[9]).toMatchObject({ outcome: { reason: "completed", nativeReason: "end_turn" } });
  await r.session.close("finished");
}, 30000);

test("The ACP SDK example agent's captured cancel ends the round stopped", async () => {
  const r = await replay("reference-cancel.jsonl");
  await r.say("Hello again");
  await r.until("contentDelta");
  expect(await r.stop()).toMatchObject({ kind: "ok" });
  expect(await r.until("roundEnded")).toMatchObject({
    outcome: { reason: "stopped", nativeReason: "cancelled" },
  });
  await r.session.close("finished");
}, 30000);

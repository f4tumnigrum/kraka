import { expect, test } from "bun:test";
import { Refusal } from "@kraka/interface-core";
import {
  ObjectVersionSchema,
  RequestResultSchema,
  RoundIdSchema,
  RoundLiveFrameSchema,
  ThreadIdSchema,
  ToolActivityBodySchema,
  ToolActivityHistoryItemSchema,
  ToolActivityReferenceSchema,
  UploadedAttachmentSchema,
} from "@kraka/protocol";
import * as v from "valibot";
import { rejection } from "../../../tools/fixtures/shared/settled";
import { openThread } from "../src/platform/live/live-thread";
import { LinkDouble, listCounts, listThread } from "./link-double";
import {
  answeredTodo,
  childChange,
  descendantChange,
  messageChange,
  phases,
  roundChange,
  threadChange,
  threadId,
  todo,
  todoChange,
  toolChange,
} from "./thread-changes";

const branded = v.parse(ThreadIdSchema, threadId);
const result = (raw: unknown) => v.parse(RequestResultSchema, raw);
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function opened(options: { readonly minor?: number; readonly connected?: boolean } = {}) {
  const link = new LinkDouble();
  if (options.connected !== false) {
    link.connect(options.minor === undefined ? {} : { minor: options.minor });
  }
  const double = link.thread(branded);
  const session = openThread(link, threadId);
  return { link, double, session };
}

async function refusedKey(promise: Promise<unknown>): Promise<string | null> {
  const error = await rejection(promise);
  return error instanceof Refusal ? error.key : null;
}

const stopResult = (disposition: string, timedOutAt: number | null = null) =>
  result({
    kind: "stopResult",
    stopCommandId: "stop-1",
    threadId,
    roundId: "r1",
    attemptId: "r1-attempt",
    instanceId: "codex",
    epoch: 1,
    sessionId: "native-session",
    rootId: "root-1",
    requestedAt: 5,
    dispatchedAt: null,
    reachedAt: null,
    timedOutAt,
    disposition,
  });

const usageRead = (version: number, total: number) =>
  result({
    kind: "threadUsage",
    threadId,
    buckets: [],
    limits: [],
    version,
    rounds: [
      {
        roundId: "r1",
        basis: "round",
        records: 1,
        counters: {
          uncachedInput: null,
          cacheRead: null,
          cacheWrite: null,
          output: null,
          reasoning: null,
          total,
        },
        amount: null,
        currency: null,
        incomplete: true,
      },
    ],
  });

const queueUpdated = (version: string) =>
  result({
    kind: "queueUpdated",
    update: { threadId, version, change: { kind: "cancelled", roundId: "r2" } },
  });

test("the snapshot follows installed passes, reads usage on open and again on a newer notice", async () => {
  const link = new LinkDouble();
  link.connect();
  let usage = usageRead(2, 40);
  link.answer("thread.readUsage", () => usage);
  link.answer("attention.read", () =>
    result({
      kind: "attentionFacts",
      facts: {
        ownerId: "owner",
        environmentId: "studio",
        databaseGeneration: "db",
        through: "30",
        root: {
          threadId,
          readThrough: "5",
          grouping: "ordinary",
          requests: [],
          rounds: [
            {
              round: {
                id: "r1",
                attempt: { attemptId: "r1-attempt", deliveryId: "d", phase: phases.finished() },
              },
              changedAt: "20",
              quota: null,
              review: { kind: "work", deferredAtEnd: false },
            },
          ],
        },
        descendants: [],
      },
    }),
  );
  const double = link.thread(branded);
  const session = openThread(link, threadId);
  expect(session.state.get().ready).toBe(false);
  await double.install([
    threadChange(1),
    messageChange("r1-prompt", "r1", "person", "Fix", 900),
    roundChange("r1", 1, phases.finished()),
  ]);
  await tick();
  const first = session.state.get();
  expect(first.ready).toBe(true);
  expect(first.rounds[0]?.usage).toEqual({ model: null, tokens: 40 });
  expect(first.review).toBe("r1");
  const reads = link.callsOf("thread.readUsage").length;

  usage = usageRead(3, 55);
  link.notice({ kind: "thread.usageChanged", threadId: branded, version: 2 });
  await tick();
  expect<unknown>(link.callsOf("thread.readUsage")).toHaveLength(reads);
  link.notice({ kind: "thread.usageChanged", threadId: branded, version: 3 });
  await tick();
  expect<unknown>(link.callsOf("thread.readUsage")).toHaveLength(reads + 1);
  expect(session.state.get().rounds[0]?.usage?.tokens).toBe(55);
  session.close();
});

test("live frames feed the live text store without reprojecting history", async () => {
  const { link, double, session } = opened();
  await double.install([
    threadChange(1),
    messageChange("r1-prompt", "r1", "person", "Go", 900),
    roundChange("r1", 1, phases.working()),
  ]);
  await tick();
  const frame = (offset: number, text: string, final = false) =>
    v.parse(RoundLiveFrameSchema, {
      kind: "round.live",
      subscriptionId: "double",
      threadId,
      roundId: "r1",
      attemptId: "r1-attempt",
      itemId: "native-answer",
      role: "assistant",
      offset,
      text,
      final,
    });
  link.liveFrame(frame(0, "Hel"));
  await tick();
  const streaming = session.state.get();
  const placeholder = streaming.messages.find((message) => message.author === "executor");
  expect(placeholder?.streaming).toBe(true);
  const id = placeholder?.id ?? "";
  expect(session.live.get(id)).toBe("Hel");
  let heard = 0;
  const stop = session.live.subscribe(id, () => {
    heard += 1;
  });
  link.liveFrame(frame(3, "lo"));
  link.liveFrame(frame(9, "gap"));
  await tick();
  expect(session.live.get(id)).toBe("Hello");
  expect(heard).toBe(1);
  expect(session.state.get()).toBe(streaming);

  link.liveFrame({ ...frame(0, "Hello world", true), threadId: v.parse(ThreadIdSchema, "other") });
  link.liveFrame(frame(0, "Hello world", true));
  await tick();
  expect(session.live.get(id)).toBe("Hello world");
  expect(session.state.get().messages.find((message) => message.id === id)).toMatchObject({
    streaming: false,
    text: "Hello world",
  });

  await double.install([
    messageChange("r1-answer", "r1", "executor", "Hello world", 1_500, {
      nativeItemId: "native-answer",
    }),
    roundChange("r1", 1, phases.finished(), 2),
  ]);
  await tick();
  expect(session.state.get().messages.map((message) => message.id)).toEqual([
    "r1-prompt",
    "r1-answer",
  ]);
  expect(session.live.get("r1-answer")).toBe("");
  stop();
  session.close();
});

test("a send goes through the outbox and appears as pending, then in history", async () => {
  const { link, double, session } = opened();
  link.uploaded = (upload) =>
    v.parse(UploadedAttachmentSchema, {
      id: upload.attachmentId,
      reference: { kind: "image", id: upload.attachmentId, version: "1" },
      owner: { kind: "person", principalId: "owner" },
      target: upload.target,
      mediaType: upload.mediaType,
      byteLength: upload.bytes.length,
      digest: "0".repeat(64),
      version: "1",
      expiresAt: 10,
      claim: { kind: "available" },
    });
  await double.install([threadChange(1)]);
  await session.send({
    text: "hello",
    mentions: ["src/a.ts"],
    attachments: [{ id: "att-1", name: "a.png", media: "image/png", bytes: 3, data: "AQID" }],
  });
  expect(link.uploads[0]).toMatchObject({
    attachmentId: "att-1",
    target: { kind: "thread", threadId },
    mediaType: "image/png",
  });
  expect([...(link.uploads[0]?.bytes ?? [])]).toEqual([1, 2, 3]);
  expect<unknown>(link.sent[0]?.content).toEqual({
    text: "hello",
    references: [{ kind: "mention", path: "src/a.ts", availability: "available" }],
    attachments: [{ kind: "image", id: "att-1", version: "1" }],
  });
  await tick();
  expect(session.state.get().pending.map((pending) => [pending.text, pending.state])).toEqual([
    ["hello", "queued"],
  ]);
  const queued = double.inputs.get().pending[0];
  if (queued === undefined) throw Error("Expected a queued input");
  double.inputs.set({
    pending: [{ ...queued, progress: { kind: "accepted", messageId: "m1" } } as typeof queued],
    returned: [],
  });
  await tick();
  expect(session.state.get().pending[0]?.state).toBe("accepted");
  await double.install([
    roundChange("r1", 1, phases.filed()),
    messageChange("m1", "r1", "person", "hello", 1_000),
  ]);
  await tick();
  expect(session.state.get().pending).toEqual([]);
  expect(session.state.get().messages.map((message) => message.text)).toEqual(["hello"]);
  expect(await refusedKey(session.send({ text: "", mentions: [], attachments: [] }))).toBe(
    "err.turn.input_invalid",
  );
  session.close();
});

test("stop, force stop and their failures map to requests and refusals", async () => {
  const { link, double, session } = opened();
  await double.install([threadChange(1)]);
  await tick();
  expect(await refusedKey(session.stop())).toBe("err.turn.not_active");
  await double.install([roundChange("r1", 1, phases.working())]);
  await tick();
  link.answer("round.stop", result({ kind: "actionAccepted" }));
  link.reject("round.stop", { kind: "invalidState" });
  link.fault("round.stop");
  link.answer("round.readStop", stopResult("pending", 7));
  await session.stop();
  expect<unknown>(link.callsOf("round.stop")).toEqual([{ threadId, attemptId: "r1-attempt" }]);
  const stopped = link.calls.find((call) => call.method === "round.stop")?.receipt.commandId;
  expect<unknown>(link.callsOf("round.readStop")).toEqual([{ threadId, stopCommandId: stopped }]);
  await tick();
  expect(session.state.get().rounds[0]).toMatchObject({ state: "stopping", unresponsive: true });
  link.answer("round.forceStop", () =>
    result({
      kind: "forceStop",
      forceCommandId: "force-1",
      stopCommandId: "stop-1",
      threadId,
      roundId: "r1",
      attemptId: "r1-attempt",
      instanceId: "codex",
      epoch: 1,
      sessionId: "native-session",
      rootId: "root-1",
      requestedAt: 8,
      dispatchedAt: null,
      outcome: null,
    }),
  );
  await session.forceStop();
  expect<unknown>(link.callsOf("round.forceStop")).toEqual([
    { threadId, roundId: "r1", attemptId: "r1-attempt", stopCommandId: "stop-1" },
  ]);
  expect(await refusedKey(session.stop())).toBe("err.log.intervened");
  expect(await refusedKey(session.stop())).toBe("err.generic.final");
  session.close();
});

test("approvals with scopes, questions and secrets answer own and descendant requests", async () => {
  const { link, double, session } = opened();
  await double.install([
    threadChange(1),
    roundChange("r1", 1, phases.working()),
    toolChange("tool-1", "r1", "call-1", 2_000),
    todoChange("ask-approval", "r1", "approval"),
    todoChange("ask-question", "r1", "question"),
    todoChange("ask-secret", "r1", "secret"),
    childChange("task-2", "child-2", { kind: "working" }),
    descendantChange(
      "task-2",
      "grandchild",
      todo("grand-ask", "grand-round", "approval", "grandchild"),
    ),
  ]);
  await tick();
  const stored = result({ kind: "todoAnswerStored", todoRequestId: "ask-approval" });
  link.answer("todo.decide", stored);
  link.answer("todo.decide", stored);
  link.answer("todo.decide", stored);
  link.reject("todo.decide", { kind: "notFound" });
  link.answer("todo.answer", result({ kind: "todoAnswerStored", todoRequestId: "ask-question" }));
  await session.decide("ask-approval", { key: "always", decision: "allow", scope: "project" });
  await session.decide("grand-ask", { key: "once", decision: "deny", scope: "once" });
  expect<unknown>(link.callsOf("todo.decide")).toEqual([
    {
      threadId,
      todoRequestId: "ask-approval",
      decision: { kind: "approval", choiceKey: "always", decision: "allow", scope: "project" },
    },
    {
      threadId: "grandchild",
      todoRequestId: "grand-ask",
      decision: { kind: "approval", choiceKey: "once", decision: "deny", scope: "once" },
    },
  ]);
  await session.answer("ask-question", [{ key: "pick", answer: "a, b", selected: ["a", "b"] }]);
  expect<unknown>(link.callsOf("todo.answer")).toEqual([
    {
      threadId,
      todoRequestId: "ask-question",
      answers: [{ questionKey: "pick", answer: "a, b", selected: ["a", "b"] }],
    },
  ]);
  await tick();
  const replied = session.state.get().requests.find((request) => request.id === "ask-approval");
  expect(replied?.via).toBeNull();

  const environmentId = link.state.get().environment?.id ?? "";
  link.answer("todo.submitSecret", ({ target }) =>
    result({
      kind: "secretReceipt",
      receipt: {
        receiptCommandId: "secret-receipt",
        ownerId: "owner",
        target,
        savedAt: 1,
        expiresAt: 2,
        decision: "stored",
      },
    }),
  );
  await session.submitSecret("ask-secret", "hunter2");
  expect<unknown>(link.secrets).toEqual([
    {
      target: {
        environmentId,
        projectId: "project",
        threadId,
        todoRequestId: "ask-secret",
        version: "1",
        attemptId: "r1-attempt",
        instanceId: "codex",
        sessionId: "native-session",
        requestId: "native-secret",
        purpose: { kind: "toolOnce", tool: "lookup" },
      },
      secret: "hunter2",
    },
  ]);
  expect<unknown>(link.callsOf("todo.decide").at(-1)).toEqual({
    threadId,
    todoRequestId: "ask-secret",
    decision: { kind: "secret", receiptCommandId: "secret-receipt" },
  });
  expect(await refusedKey(session.answer("ask-question", []))).toBe("err.proto.invalid_params");
  expect(
    await refusedKey(session.decide("missing", { key: "x", decision: "allow", scope: "once" })),
  ).toBe("err.conv.not_found");
  expect(
    await refusedKey(
      session.decide("ask-approval", { key: "once", decision: "allow", scope: "once" }),
    ),
  ).toBe("local.client.scope_removed");
  session.close();
});

test("queue edits, cancels, reorders, releases and sends now", async () => {
  const { link, double, session } = opened();
  await double.install([
    threadChange(1),
    messageChange("r2-prompt", "r2", "person", "second", 1_000),
    messageChange("r3-prompt", "r3", "person", "third", 1_100),
    roundChange("r2", 2, phases.filed("held"), 4),
    roundChange("r3", 3, phases.filed("held"), 5),
  ]);
  await tick();
  link.answer("input.editQueued", queueUpdated("6"));
  await session.editQueued("r2", "second, edited");
  expect<unknown>(link.callsOf("input.editQueued")).toEqual([
    {
      threadId,
      roundId: "r2",
      baseVersion: "4",
      content: { text: "second, edited", references: [], attachments: [] },
    },
  ]);
  link.answer("input.cancelQueued", queueUpdated("7"));
  link.answer("input.cancelQueued", queueUpdated("8"));
  link.reject("input.cancelQueued", {
    kind: "queueConflict",
    threadId: branded,
    roundId: v.parse(RoundIdSchema, "r2"),
    currentVersion: null,
    reason: "leftQueue",
  });
  await session.cancelQueued("r3");
  expect<unknown>(link.callsOf("input.cancelQueued")).toEqual([
    { threadId, roundId: "r3", baseVersion: "5" },
  ]);

  link.reject("input.reorderQueue", {
    kind: "queueConflict",
    threadId: branded,
    roundId: null,
    currentVersion: v.parse(ObjectVersionSchema, "9"),
    reason: "changed",
  });
  link.answer("input.reorderQueue", queueUpdated("10"));
  await session.reorderQueue(["r3", "r2"]);
  expect<unknown>(link.callsOf("input.reorderQueue")).toEqual([
    { threadId, baseVersion: "7", roundIds: ["r3", "r2"] },
    { threadId, baseVersion: "9", roundIds: ["r3", "r2"] },
  ]);
  expect(await refusedKey(session.reorderQueue(["r3", "gone"]))).toBe("err.queue.changed");

  link.answer("input.releaseQueue", result({ kind: "actionAccepted" }));
  await session.releaseQueue();
  expect<unknown>(link.callsOf("input.releaseQueue")).toEqual([{ threadId }]);

  await session.sendQueuedNow("r3");
  expect<unknown>(link.callsOf("input.reorderQueue").at(-1)).toEqual({
    threadId,
    baseVersion: "10",
    roundIds: ["r3", "r2"],
  });
  expect<unknown>(link.callsOf("input.releaseQueue")).toHaveLength(2);

  await double.install([roundChange("r1", 1, phases.working())]);
  await tick();
  link.answer(
    "input.steer",
    result({
      kind: "inputScheduled",
      messageId: "steered",
      roundId: "r1",
      attemptId: "r1-attempt",
      deliveryId: "d",
    }),
  );
  await session.sendQueuedNow("r2");
  expect<unknown>(link.callsOf("input.steer")).toEqual([
    {
      threadId,
      attemptId: "r1-attempt",
      mode: "insertCurrent",
      content: { text: "second", references: [], attachments: [] },
    },
  ]);
  expect<unknown>(link.callsOf("input.cancelQueued").at(-1)).toEqual({
    threadId,
    roundId: "r2",
    baseVersion: "4",
  });
  expect(await refusedKey(session.cancelQueued("r2"))).toBe("err.turn.not_queued");
  expect(await refusedKey(session.editQueued("r1", "x"))).toBe("err.turn.not_queued");
  session.close();
});

test("a steer the executor cannot take falls back to moving the round to the head", async () => {
  const { link, double, session } = opened();
  await double.install([
    threadChange(1),
    roundChange("r1", 1, phases.working()),
    messageChange("r2-prompt", "r2", "person", "second", 1_000),
    messageChange("r3-prompt", "r3", "person", "third", 1_100),
    roundChange("r2", 2, phases.filed()),
    roundChange("r3", 3, phases.filed()),
  ]);
  await tick();
  link.reject("input.steer", { kind: "unsupported" });
  link.answer("input.reorderQueue", queueUpdated("2"));
  await session.sendQueuedNow("r3");
  expect<unknown>(link.callsOf("input.reorderQueue")).toEqual([
    { threadId, baseVersion: "1", roundIds: ["r3", "r2"] },
  ]);
  expect<unknown>(link.callsOf("input.cancelQueued")).toEqual([]);
  expect<unknown>(link.callsOf("input.releaseQueue")).toEqual([]);
  session.close();
});

test("from minor 18 a steer the executor cannot take sends the round now in one request with its own version", async () => {
  const { link, double, session } = opened({ minor: 18 });
  await double.install([
    threadChange(1),
    roundChange("r1", 1, phases.working()),
    messageChange("r2-prompt", "r2", "person", "second", 1_000),
    messageChange("r3-prompt", "r3", "person", "third", 1_100),
    roundChange("r2", 2, phases.filed(), 4),
    roundChange("r3", 3, phases.filed("held"), 6),
  ]);
  await tick();
  link.reject("input.steer", { kind: "unsupported" });
  link.answer("input.sendQueuedNow", queueUpdated("12"));
  link.reject("input.sendQueuedNow", {
    kind: "queueConflict",
    threadId: branded,
    roundId: v.parse(RoundIdSchema, "r2"),
    currentVersion: v.parse(ObjectVersionSchema, "5"),
    reason: "changed",
  });
  await session.sendQueuedNow("r3");
  expect<unknown>(link.callsOf("input.sendQueuedNow")).toEqual([
    { threadId, roundId: "r3", baseVersion: "6" },
  ]);
  expect<unknown>(link.callsOf("input.reorderQueue")).toEqual([]);
  expect<unknown>(link.callsOf("input.releaseQueue")).toEqual([]);
  expect(await refusedKey(session.sendQueuedNow("r2"))).not.toBeNull();
  expect<unknown>(link.callsOf("input.sendQueuedNow")).toHaveLength(2);
  session.close();
});

test("revert, fork, switch with preview, compact and clear send their requests", async () => {
  const { link, double, session } = opened();
  await double.install([
    threadChange(1, {
      directory: { kind: "projectRoot", directoryId: "dir-1", generation: "2" },
    }),
    messageChange("r1-prompt", "r1", "person", "Fix the tests", 900),
    roundChange("r1", 1, phases.finished()),
    roundChange("r2", 2, phases.working()),
  ]);
  await tick();
  const target = {
    threadId,
    directoryId: "dir-1",
    generation: "2",
    roundId: "r1",
    attemptId: "r1-attempt",
    captureId: "capture-1",
    boundary: "before",
  };
  const rolled = (draft: string | null) =>
    result({
      kind: "checkpointRollback",
      progress: {
        commandId: "rollback-1",
        dialogue: { kind: "pending", execution: 1 },
        target,
        files: { kind: "notRequested" },
      },
      ...(draft === null ? {} : { draft: { text: draft, references: [], attachments: [] } }),
    });
  link.answer("checkpoint.rollbackDialogue", rolled("Fix the tests, please"));
  link.answer("checkpoint.rollback", rolled(null));
  expect(await session.revert("r1", "dialogue")).toBe("Fix the tests, please");
  expect(await session.revert("r1", "both")).toBe("Fix the tests");
  expect<unknown>(link.callsOf("checkpoint.rollbackDialogue")).toEqual([target]);
  expect<unknown>(link.callsOf("checkpoint.rollback")).toEqual([target]);
  expect(await refusedKey(session.revert("r2", "both"))).toBe("err.conv.rewind_target_invalid");

  link.answer(
    "thread.fork",
    result({
      kind: "threadForked",
      fork: {
        transferId: "transfer",
        source: { environmentId: "studio", threadId, roundId: "r1" },
        targetThreadId: "forked",
        firstRoundId: "f1",
        state: "pending",
      },
    }),
  );
  expect(await session.fork("r1")).toBe("forked");
  expect<unknown>(link.callsOf("thread.fork")).toEqual([
    { sourceThreadId: threadId, sourceRoundId: "r1" },
  ]);

  const model = { id: "opus", options: { effort: "high" } };
  link.answer("thread.previewSession", () =>
    result({
      kind: "sessionTransitionPreview",
      preview: {
        kind: "createWithHandoff",
        id: "preview-1",
        threadId,
        source: { environmentId: "studio", threadId, roundId: "r1" },
        expectedBinding: null,
        target: {
          instanceId: "claude",
          family: "claude-code",
          account: "me",
          model,
          configurationVersion: "1",
          capabilityVersion: 1,
          catalogVersion: 1,
          permission: { ceiling: "open", selected: "edits" },
        },
        entries: [{ id: "r1-prompt", version: "1", role: "user", text: "Fix the tests" }],
        history: {
          coverage: "partial",
          missingSources: [{ kind: "missingThread", environmentId: "studio", threadId: "lost" }],
          omittedItems: 2,
        },
        budget: {
          catalogVersion: 1,
          windowTokens: 128_000,
          windowSource: "estimated",
          workTokens: 32_000,
          inputTokens: 0,
          allowanceTokens: 16_000,
          historyTokens: 16_000,
          historyBytes: 64_000,
        },
      },
    }),
  );
  const preview = await session.previewSwitch({ instanceId: "claude", model });
  expect<unknown>(link.callsOf("thread.previewSession")).toEqual([
    {
      threadId,
      sourceRoundId: "r1",
      targetInstanceId: "claude",
      model,
      proposedInput: { text: "", references: [], attachments: [] },
      expectedBinding: null,
    },
  ]);
  expect(preview).toMatchObject({
    id: "preview-1",
    kind: "createWithHandoff",
    executor: { instanceId: "claude", model },
    coverage: "partial",
    omitted: 2,
    carried: 1,
    windowTokens: null,
    refusal: null,
  });
  expect(preview.historyTokens).toBeGreaterThan(0);
  expect(preview.historyTokens).toBeLessThan(100);
  expect(await refusedKey(session.previewSwitch({ instanceId: "claude", model: null }))).toBe(
    "err.proto.invalid_params",
  );
  link.answer(
    "thread.switchSession",
    result({ kind: "sessionSwitchAccepted", threadId, operationId: "op" }),
  );
  await session.switchSession("preview-1");
  expect<unknown>(link.callsOf("thread.switchSession")).toEqual([{ previewId: "preview-1" }]);

  const operation = (action: "compact" | "clear") =>
    result({
      kind: "contextOperation",
      operation: {
        threadId,
        deliveryId: "delivery",
        version: "1",
        action,
        state: { kind: "accepted", acceptedAt: 1 },
      },
    });
  link.answer("thread.compact", operation("compact"));
  link.answer("thread.clear", operation("clear"));
  link.reject("thread.clear", { kind: "invalidState" });
  await session.compact("keep the plan");
  await session.clear();
  expect<unknown>(link.callsOf("thread.compact")).toEqual([
    { threadId, instructions: "keep the plan" },
  ]);
  expect<unknown>(link.callsOf("thread.clear")).toEqual([{ threadId }]);
  expect(await refusedKey(session.clear())).toBe("err.log.intervened");
  session.close();
});

test("children are cancelled and stopped, gated by the protocol minor", async () => {
  const { link, double, session } = opened({ minor: 9 });
  await double.install([threadChange(1), childChange("task-1", "child-1", { kind: "working" })]);
  await tick();
  link.answer("thread.cancelChild", result({ kind: "actionAccepted" }));
  await session.cancelChild("task-1");
  expect<unknown>(link.callsOf("thread.cancelChild")).toEqual([{ threadId, taskId: "task-1" }]);
  expect(await refusedKey(session.cancelChild("task-9"))).toBe("err.subagent.child_not_found");
  link.answer("thread.stopChildren", result({ kind: "childrenStopped", threadId, stopped: 2 }));
  expect(await session.stopChildren()).toBe(2);
  session.close();

  const old = opened({ minor: 8 });
  expect(await refusedKey(old.session.stopChildren())).toBe("err.proto.version_unsupported");
  expect(await refusedKey(old.session.compact(null))).toBe("err.proto.unavailable");
  old.session.close();

  const gone = opened({ connected: false });
  expect(await refusedKey(gone.session.clear())).toBe("local.client.offline");
  gone.session.close();
});

test("from minor 20 the thread's mode changes on the thread's version, retries once after an unrelated change, and maps refusals", async () => {
  const old = opened({ minor: 19 });
  await old.double.install([threadChange(1, { requestedMode: "ask" })]);
  await tick();
  expect(old.session.state.get().facts?.modeChange).toBe(false);
  expect(await refusedKey(old.session.setMode("edits"))).toBe("err.proto.version_unsupported");
  expect<unknown>(old.link.callsOf("thread.setMode")).toEqual([]);
  old.session.close();

  const current = async () => {
    const fresh = opened({ minor: 20 });
    await fresh.double.install([threadChange(1, { requestedMode: "ask" })]);
    await tick();
    return fresh;
  };
  const modeSet = (mode: string, version: string) =>
    result({ kind: "threadModeSet", threadId, mode, version, effectiveAt: "nextTurn" });
  const conflict = (currentVersion: string) => ({
    kind: "threadVersionConflict" as const,
    threadId: branded,
    currentVersion: v.parse(ObjectVersionSchema, currentVersion),
  });

  const accepted = await current();
  expect(accepted.session.state.get().facts).toMatchObject({ mode: "ask", modeChange: true });
  accepted.link.answer("thread.setMode", modeSet("edits", "2"));
  const changing = accepted.session.setMode("edits");
  await tick();
  await accepted.double.install([threadChange(2, { requestedMode: "edits" })]);
  await changing;
  expect(accepted.session.state.get().facts?.mode).toBe("edits");
  expect<unknown>(accepted.link.callsOf("thread.setMode")).toEqual([
    { threadId, mode: "edits", baseVersion: "1" },
  ]);
  accepted.session.close();

  const retried = await current();
  retried.link.reject("thread.setMode", conflict("2"));
  retried.link.answer("thread.setMode", modeSet("open", "3"));
  const again = retried.session.setMode("open");
  await tick();
  await retried.double.install([threadChange(2, { requestedMode: "ask", title: "Renamed" })]);
  await tick();
  await retried.double.install([threadChange(3, { requestedMode: "open", title: "Renamed" })]);
  await again;
  expect(retried.session.state.get().facts?.mode).toBe("open");
  expect<unknown>(retried.link.callsOf("thread.setMode").map((call) => call.baseVersion)).toEqual([
    "1",
    "2",
  ]);
  retried.session.close();

  const raced = await current();
  raced.link.reject("thread.setMode", conflict("2"));
  const lost = raced.session.setMode("edits");
  await tick();
  await raced.double.install([threadChange(2, { requestedMode: "open" })]);
  expect(await refusedKey(lost)).toBe("local.threads.conflict");
  expect(raced.link.callsOf("thread.setMode")).toHaveLength(1);
  raced.session.close();

  const limited = await current();
  limited.link.reject("thread.setMode", {
    kind: "modeLimited",
    threadId: branded,
    requestedMode: "open",
    allowedModes: ["ask", "edits"],
    limitedBy: "grant",
  });
  expect(await refusedKey(limited.session.setMode("open"))).toBe("err.mode.grant");
  limited.session.close();

  const gone = opened({ connected: false });
  expect(await refusedKey(gone.session.setMode("ask"))).toBe("local.client.offline");
  gone.session.close();
});

test("retry resends a limited round's prompt and resends an uncertain delivery", async () => {
  const { link, double, session } = opened();
  await double.install([
    threadChange(1),
    messageChange("r1-prompt", "r1", "person", "Try again", 900),
    roundChange("r1", 1, phases.limited()),
    roundChange("r2", 2, phases.uncertain()),
  ]);
  await tick();
  await session.retry("r1");
  expect(link.sent.map((sent) => sent.content.text)).toEqual(["Try again"]);
  link.answer("input.resendUnknown", result({ kind: "actionAccepted" }));
  await session.retry("r2");
  expect<unknown>(link.callsOf("input.resendUnknown")).toEqual([
    { threadId, attemptId: "r2-attempt" },
  ]);
  expect(await refusedKey(session.retry("nope"))).toBe("err.turn.not_found");
  session.close();
});

test("scope problems, older pages, tool detail, review and close", async () => {
  const { link, double, session } = opened();
  await double.install([
    threadChange(1),
    roundChange("r1", 1, phases.finished()),
    toolChange("tool-1", "r1", "call-1", 2_000),
  ]);
  await tick();
  expect(session.state.get().older).toBe(true);
  double.olderPages = 2;
  await session.older();
  await tick();
  expect(session.state.get().older).toBe(true);
  await session.older();
  await tick();
  expect(session.state.get().older).toBe(false);

  double.scope.set({
    phase: "stale",
    permissions: [],
    problem: { kind: "reset", reason: "authorizationChanged" },
  });
  await tick();
  expect(session.state.get().problem).toBe("local.client.scope_denied");

  const item = v.parse(ToolActivityHistoryItemSchema, {
    kind: "toolActivity",
    id: "tool-1",
    threadId,
    source: {
      instanceId: "codex",
      nativeSessionId: "native-session",
      epoch: 1,
      eventId: "e",
      sourceId: "s",
      callId: "call-1",
    },
    assignment: { kind: "session" },
    phase: "ended",
    inputSummary: null,
    outputSummary: null,
    createdAt: 2_000,
    createdPosition: "2",
    version: "1",
  });
  link.activity(branded, item.id, {
    item,
    reference: v.parse(ToolActivityReferenceSchema, {
      threadId,
      itemId: "tool-1",
      version: "1",
      byteLength: 10,
      sha256: "0".repeat(64),
    }),
    body: v.parse(ToolActivityBodySchema, {
      input: { kind: "captured", json: '{"command":"ls"}' },
      output: { kind: "complete", text: "a\nb" },
      status: "completed",
      exitCode: 0,
      success: true,
      fileCoverage: "unknown",
      changes: [],
      streams: { stdout: "a\nb", stderr: "" },
    }),
  });
  expect(await session.toolDetail("tool-1")).toMatchObject({
    input: '{"command":"ls"}',
    output: "a\nb",
    exitCode: 0,
    streams: { stdout: "a\nb", stderr: "" },
  });
  expect(await refusedKey(session.toolDetail("nope"))).toBe("err.turn.not_found");

  await session.markReviewed();
  expect(double.reads).toBe(1);

  session.close();
  session.close();
  expect(double.closed).toBe(1);
  const before = session.state.get();
  await double.install([roundChange("r2", 2, phases.working())]);
  await tick();
  expect(session.state.get()).toBe(before);
});

test("older pages wait for the subscription, and review falls back to the list's facts", async () => {
  const link = new LinkDouble();
  link.connect();
  link.answer("thread.readUsage", () => usageRead(1, 1));
  link.reject("attention.read", { kind: "unsupported" });
  const double = link.thread(branded);
  const session = openThread(link, threadId);
  double.olderPages = 1;
  let paged = false;
  const older = session.older().then(() => {
    paged = true;
  });
  await tick();
  expect(paged).toBe(false);
  const list = link.list(null);
  const reviewed = {
    round: {
      id: "r1",
      attempt: { attemptId: "r1-attempt", deliveryId: "d", phase: phases.finished() },
    },
    changedAt: "4",
    quota: null,
    review: { kind: "work", deferredAtEnd: false },
  };
  await list.install([
    ...listThread(threadId, "Seed").map((change) => {
      const held = change as { kind: string; facts?: { root: object } };
      return held.kind === "attention.facts" && held.facts !== undefined
        ? { ...held, facts: { ...held.facts, root: { ...held.facts.root, rounds: [reviewed] } } }
        : change;
    }),
    listCounts(1),
  ]);
  double.cache.set({
    ...double.cache.get(),
    scopes: { ...double.cache.get().scopes, ...list.cache.get().scopes },
  });
  await double.install([threadChange(1), roundChange("r1", 1, phases.finished())]);
  await older;
  expect(paged).toBe(true);
  await tick();
  expect(session.state.get().review).toBe("r1");
  expect(link.callsOf("attention.read")).toHaveLength(1);
  await session.markReviewed();
  await tick();
  expect(session.state.get().review).toBeNull();
  expect(link.callsOf("attention.read")).toHaveLength(1);
  session.close();
});

test("nothing throws synchronously and a bad thread id is refused", async () => {
  const link = new LinkDouble();
  const session = openThread(link, "");
  expect(session.state.get().problem).toBe("err.conv.not_found");
  expect(await refusedKey(session.stop())).toBe("err.conv.not_found");
  const live = openThread(link, threadId);
  expect(() => live.stop().catch(() => undefined)).not.toThrow();
  live.close();
});

test("a returned input shows in the snapshot and is taken back once, or refused when it changed", async () => {
  const { link, double, session } = opened();
  link.answer("thread.readUsage", usageRead(1, 0));
  await double.install([threadChange(1)]);
  const content = { text: "Use a green label.", references: [], attachments: [] };
  double.inputs.set({ pending: [], returned: [{ revision: "rev-1", content }] });
  await tick();
  expect(session.state.get().returned).toEqual([
    { id: "rev-1", text: "Use a green label.", attachments: 0 },
  ]);
  expect(await refusedKey(session.takeReturned("rev-0"))).toBe("err.queue.changed");
  expect(await session.takeReturned("rev-1")).toBe("Use a green label.");
  await tick();
  expect(session.state.get().returned).toEqual([]);
  expect(await refusedKey(session.takeReturned("rev-1"))).toBe("err.queue.changed");
  double.inputs.set({ pending: [], returned: [{ revision: "rev-2", content }] });
  link.disconnect();
  await tick();
  expect(await refusedKey(session.takeReturned("rev-3"))).toBe("err.queue.changed");
  session.close();
});

test("an answer given elsewhere is read once on demand, and a failed read can be tried again", async () => {
  const { link, double, session } = opened();
  link.answer("thread.readUsage", usageRead(1, 0));
  await double.install([
    threadChange(1),
    roundChange("r1", 1, phases.finished()),
    {
      kind: "object.replace",
      object: { objectType: "todoRequest", value: answeredTodo("ask-done", "r1", "approval") },
    },
    {
      kind: "object.replace",
      object: { objectType: "todoRequest", value: answeredTodo("ask-said", "r1", "question") },
    },
    todoChange("ask-open", "r1", "approval"),
  ]);
  await tick();
  const replyOf = (id: string) => session.state.get().requests.find((r) => r.id === id)?.reply;
  expect(replyOf("ask-done")).toBeNull();
  expect(link.callsOf("todo.readAnswer")).toEqual([]);
  const record = (todoRequestId: string, content: unknown) =>
    result({
      kind: "todoAnswerRead",
      todoRequestId,
      messageId: `${todoRequestId}-reply`,
      authorId: "owner",
      deviceId: "other-device",
      at: 3_000,
      content,
    });
  link.reject("todo.readAnswer", { kind: "notFound" });
  link.answer("todo.readAnswer", ({ todoRequestId }) =>
    todoRequestId === "ask-done"
      ? record("ask-done", {
          kind: "approval",
          choiceKey: "no",
          decision: "deny",
          scope: "once",
        })
      : record("ask-said", { kind: "question", answers: [{ questionKey: "pick", answer: "b" }] }),
  );
  expect(await refusedKey(session.readReply("ask-done"))).toBe("local.client.scope_removed");
  await Promise.all([session.readReply("ask-done"), session.readReply("ask-done")]);
  await session.readReply("ask-said");
  await session.readReply("ask-open");
  await tick();
  expect(replyOf("ask-done")).toEqual({ kind: "approval", decision: "deny", scope: "once" });
  expect(replyOf("ask-said")).toEqual({
    kind: "question",
    answers: [{ key: "pick", answer: "b" }],
  });
  expect<unknown>(link.callsOf("todo.readAnswer")).toEqual([
    { threadId, todoRequestId: "ask-done" },
    { threadId, todoRequestId: "ask-done" },
    { threadId, todoRequestId: "ask-said" },
  ]);
  expect(await refusedKey(session.readReply("missing"))).toBe("err.conv.not_found");
  session.close();
});

test("a descendant's secret is submitted to the descendant with its answer target, or refused without one", async () => {
  const { link, double, session } = opened({ minor: 11 });
  link.answer("thread.readUsage", usageRead(1, 0));
  await double.install([
    threadChange(1),
    roundChange("r1", 1, phases.working()),
    childChange("task-2", "child-2", { kind: "working" }),
    descendantChange("task-2", "grandchild", todo("grand-secret", "g1", "secret", "grandchild"), {
      projectId: "other-project",
      attemptId: "g1-attempt",
      instanceId: "claude",
    }),
    descendantChange("task-2", "old-child", todo("old-secret", "o1", "secret", "old-child")),
  ]);
  await tick();
  link.reject("todo.submitSecret", { kind: "notFound" });
  link.answer("todo.submitSecret", ({ target }) =>
    result({
      kind: "secretReceipt",
      receipt: {
        receiptCommandId: "grand-receipt",
        ownerId: "owner",
        target,
        savedAt: 1,
        expiresAt: 2,
        decision: "stored",
      },
    }),
  );
  link.answer("todo.decide", result({ kind: "todoAnswerStored", todoRequestId: "grand-secret" }));
  expect(await refusedKey(session.submitSecret("grand-secret", "x"))).toBe(
    "local.client.scope_removed",
  );
  expect(link.callsOf("todo.decide")).toHaveLength(0);
  link.secrets.length = 0;
  await session.submitSecret("grand-secret", "hunter2");
  expect<unknown>(link.secrets.map((held) => held.target)).toEqual([
    {
      environmentId: link.state.get().environment?.id,
      projectId: "other-project",
      threadId: "grandchild",
      todoRequestId: "grand-secret",
      version: "1",
      attemptId: "g1-attempt",
      instanceId: "claude",
      sessionId: "native-session",
      requestId: "native-secret",
      purpose: { kind: "toolOnce", tool: "lookup" },
    },
  ]);
  expect<unknown>(link.callsOf("todo.decide")).toEqual([
    {
      threadId: "grandchild",
      todoRequestId: "grand-secret",
      decision: { kind: "secret", receiptCommandId: "grand-receipt" },
    },
  ]);
  expect(await refusedKey(session.submitSecret("old-secret", "x"))).toBe(
    "err.proto.version_unsupported",
  );
  session.close();
});

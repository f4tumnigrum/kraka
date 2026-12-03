import { expect, test } from "bun:test";
import { emptyThread } from "@kraka/interface-core";
import { CommandReceiptSchema, ThreadIdSchema, UsageReadSchema } from "@kraka/protocol";
import * as v from "valibot";
import type { LiveEntry } from "../src/platform/live/live-text";
import { type ObjectExtras, cacheParts, readThread } from "../src/platform/live/thread-objects";
import { projectThread } from "../src/platform/thread-projection";
import { LinkDouble } from "./link-double";
import {
  childChange,
  contextChange,
  descendantChange,
  messageChange,
  operationChange,
  phases,
  reasoningChange,
  returnChange,
  roundChange,
  threadChange,
  threadId,
  todo,
  todoChange,
  toolChange,
} from "./thread-changes";

const branded = v.parse(ThreadIdSchema, threadId);

const extras: ObjectExtras = {
  inputs: { pending: [], returned: [] },
  scope: { phase: "current", permissions: [], problem: null },
  usage: null,
  live: [],
  liveText: () => "",
  more: false,
  review: null,
  stopping: new Set(),
  unresponsive: new Set(),
  replies: new Map(),
  attachments: new Map(),
  window: () => null,
  modeChange: false,
};

function project(link: LinkDouble, patch: Partial<ObjectExtras> = {}) {
  const parts = cacheParts(link.thread(branded).cache.get(), threadId);
  const reading = readThread(parts, { ...extras, ...patch });
  return { parts, reading, snapshot: projectThread(reading.objects, emptyThread) };
}

test("a full round installed from real changes projects into the timeline", async () => {
  const link = new LinkDouble();
  await link.thread(branded).install([
    threadChange(1, { requestedMode: "edits" }),
    messageChange("r1-prompt", "r1", "person", "Fix the tests", 900),
    roundChange("r1", 1, phases.finished(1_000, 9_000), 1, {
      executor: {
        nativeSessionId: "native-session",
        selectedMode: "open",
        supportedModes: ["edits", "open"],
        enforcement: "adapter",
      },
    }),
    reasoningChange("think-1", "r1", "native-think", "check the backoff", "final"),
    toolChange("tool-1", "r1", "call-1", 2_000, {
      tool: { name: "Bash", kind: "command", subject: "cargo test" },
      status: "completed",
      exitCode: 0,
      facts: { kind: "command", cwd: "/repo", background: false, durationMs: 1200 },
    }),
    toolChange("tool-2", "r1", "call-2", 2_500, {
      tool: { name: "Read", kind: "read", subject: "src/lib.rs" },
      facts: { kind: "read", path: "src/lib.rs", startLine: 1, lineCount: 40 },
      parentItemId: "tool-1",
    }),
    messageChange("r1-answer", "r1", "executor", "All green", 8_000, {
      nativeItemId: "native-answer",
    }),
    contextChange(12_000),
    operationChange("compact-1", {
      kind: "completed",
      acceptedAt: 9_500,
      completedAt: 9_800,
      summary: null,
      firstKeptEntryId: null,
      beforeTokens: 90_000,
      afterTokens: 12_000,
    }),
  ]);
  const usage = v.parse(UsageReadSchema, {
    kind: "threadUsage",
    threadId,
    buckets: [
      {
        instanceId: "codex",
        threadId,
        nativeSessionId: "native-session",
        sourceId: "s",
        scope: { kind: "step", roundId: "r1", stepId: "1" },
        model: "gpt-5",
        observedAt: 8_000,
        counters: {
          uncachedInput: 10,
          cacheRead: 0,
          cacheWrite: 0,
          output: 5,
          reasoning: null,
          total: 15,
        },
        amount: null,
        currency: null,
        priceSource: "unknown",
        priceVersion: null,
        unpricedRecords: 1,
      },
    ],
    limits: [],
    version: 3,
    rounds: [
      {
        roundId: "r1",
        basis: "steps",
        records: 2,
        counters: {
          uncachedInput: 20,
          cacheRead: 0,
          cacheWrite: 0,
          output: 10,
          reasoning: null,
          total: 30,
        },
        amount: null,
        currency: null,
        incomplete: true,
      },
    ],
  });
  const { snapshot } = project(link, { usage });
  expect(snapshot.ready).toBe(true);
  expect(snapshot.facts).toEqual({
    projectId: "project",
    worktreeId: null,
    mode: "open",
    modeChange: false,
    executor: { instanceId: "codex", model: { id: "gpt-5", options: {} } },
  });
  expect(snapshot.messages.map((message) => [message.author, message.text])).toEqual([
    ["person", "Fix the tests"],
    ["executor", "All green"],
  ]);
  expect(snapshot.rounds[0]).toMatchObject({
    id: "r1",
    state: "finished",
    startedAt: 1_000,
    endedAt: 9_000,
    usage: { model: "gpt-5", tokens: 30 },
  });
  expect(snapshot.items.map((item) => [item.type, item.id, item.roundId])).toEqual([
    ["thought", "think-1", "r1"],
    ["tool", "tool-1", "r1"],
    ["tool", "tool-2", "r1"],
  ]);
  const [, bash, read] = snapshot.items;
  expect(bash?.type === "tool" ? bash.facts : null).toEqual({
    kind: "command",
    cwd: "/repo",
    background: false,
    durationMs: 1200,
  });
  expect(read?.type === "tool" ? [read.facts, read.parentId] : null).toEqual([
    { kind: "read", path: "src/lib.rs", first: 1, count: 40 },
    "tool-1",
  ]);
  expect(snapshot.context).toEqual({
    usedTokens: 12_000,
    windowTokens: 200_000,
    estimated: false,
    autoCompactAt: 180_000,
  });
  expect(snapshot.marks.map((mark) => mark.kind)).toEqual(["compacted"]);
});

test("from minor 20 a root thread shows its requested mode and may change it, and a child keeps the mode its round runs in", async () => {
  const link = new LinkDouble();
  const ran = {
    executor: {
      nativeSessionId: "native-session",
      selectedMode: "ask",
      supportedModes: ["ask", "edits", "open"],
      enforcement: "adapter",
    },
  };
  await link
    .thread(branded)
    .install([
      threadChange(2, { requestedMode: "edits" }),
      roundChange("r1", 1, phases.finished(1_000, 9_000), 1, ran),
    ]);
  expect(project(link, { modeChange: true }).snapshot.facts).toMatchObject({
    mode: "edits",
    modeChange: true,
  });
  expect(project(link).snapshot.facts).toMatchObject({ mode: "ask", modeChange: false });
  await link.thread(branded).install([
    threadChange(3, {
      requestedMode: "edits",
      lineage: { kind: "child", parentThreadId: "cnv_parent" },
    }),
  ]);
  expect(project(link, { modeChange: true }).snapshot.facts).toMatchObject({
    mode: "ask",
    modeChange: false,
  });
});

test("step-only usage still shows a round total when the rollup is missing", async () => {
  const link = new LinkDouble();
  await link.thread(branded).install([threadChange(1), roundChange("r1", 1, phases.finished())]);
  const step = (stepId: string, total: number | null, output: number) => ({
    instanceId: "codex",
    threadId,
    nativeSessionId: "native-session",
    sourceId: "s",
    scope: { kind: "step", roundId: "r1", stepId },
    model: "gpt-5",
    observedAt: 1,
    counters: {
      uncachedInput: 4,
      cacheRead: null,
      cacheWrite: null,
      output,
      reasoning: null,
      total,
    },
    amount: null,
    currency: null,
    priceSource: "unknown",
    priceVersion: null,
    unpricedRecords: 1,
  });
  const usage = v.parse(UsageReadSchema, {
    kind: "threadUsage",
    threadId,
    buckets: [step("1", 10, 6), step("2", null, 2)],
    limits: [
      {
        roundId: "r1",
        failure: "usageLimit",
        resetAt: 50_000,
        autoResume: false,
        recovery: "waitingForManualRetry",
      },
    ],
  });
  const { snapshot } = project(link, { usage });
  expect(snapshot.rounds[0]?.usage).toEqual({ model: "gpt-5", tokens: 16 });
  expect(snapshot.rounds[0]?.limit).toEqual({ resetAt: 50_000 });
});

test("live assistant text gets a placeholder until the history message names it", async () => {
  const link = new LinkDouble();
  const double = link.thread(branded);
  await double.install([
    threadChange(1),
    messageChange("r1-prompt", "r1", "person", "Go", 900),
    roundChange("r1", 1, phases.working()),
    reasoningChange("think-1", "r1", "native-think", "", "streaming"),
  ]);
  const entry = (role: LiveEntry["role"], itemId: string, final = false): LiveEntry => ({
    key: JSON.stringify(["r1-attempt", role, itemId]),
    roundId: "r1",
    attemptId: "r1-attempt",
    itemId,
    role,
    since: 1_200,
    final,
  });
  const live = [entry("assistant", "native-answer"), entry("reasoning", "native-think")];
  const first = project(link, { live });
  const placeholder = first.snapshot.messages.find((message) => message.author === "executor");
  expect(placeholder).toMatchObject({ streaming: true, roundId: "r1", text: "" });
  expect<unknown>([...first.reading.aliases.values()]).toEqual([placeholder?.id, "think-1"]);

  await double.install([
    messageChange("r1-answer", "r1", "executor", "Partial", 1_300, {
      nativeItemId: "native-answer",
    }),
  ]);
  const second = project(link, { live });
  expect(second.snapshot.messages.map((message) => [message.id, message.streaming])).toEqual([
    ["r1-prompt", false],
    ["r1-answer", true],
  ]);
  expect(second.reading.aliases.get(entry("assistant", "native-answer").key)).toBe("r1-answer");

  const done = project(link, { live: [entry("assistant", "native-answer", true)] });
  expect(done.snapshot.messages[1]?.streaming).toBe(false);
});

test("children, descendant requests and child returns come from the parent's cache", async () => {
  const link = new LinkDouble();
  await link.thread(branded).install([
    threadChange(1),
    roundChange("r1", 1, phases.working()),
    messageChange("returned", "r1", "executor", "Child says done", 3_000),
    childChange("task-1", "child-1", { kind: "completed", result: "done" }),
    childChange("task-2", "child-2", {
      kind: "waitingApproval",
      roundId: "child-round",
      requestId: "grand-ask",
    }),
    descendantChange(
      "task-2",
      "grandchild",
      todo("grand-ask", "grand-round", "approval", "grandchild"),
    ),
    returnChange("task-1", "returned"),
  ]);
  const { snapshot } = project(link);
  expect(
    snapshot.children.map((child) => [child.id, child.threadId, child.state, child.result]),
  ).toEqual([
    ["task-1", "child-1", "completed", "done"],
    ["task-2", "child-2", "waiting", null],
  ]);
  expect(snapshot.children[0]).toMatchObject({
    brief: "Look into it",
    executor: { instanceId: "codex", model: "gpt-5" },
    mode: "edits",
    isolated: true,
    roundId: "r1",
  });
  expect(
    snapshot.requests.map((request) => [request.id, request.threadId, request.from, request.via]),
  ).toEqual([["grand-ask", "grandchild", "Grandchild", "task-2"]]);
  expect(snapshot.messages.find((message) => message.id === "returned")?.child).toBe("task-1");
});

test("outbox inputs become pending sends until their message is in history", async () => {
  const link = new LinkDouble();
  const double = link.thread(branded);
  await double.install([threadChange(1)]);
  const item = double.queue({ text: "hello", attachments: [], references: [] });
  expect(project(link, { inputs: double.inputs.get() }).snapshot.pending).toEqual([
    { id: item.localKey, text: "hello", attachments: 0, state: "queued" },
  ]);
  const accepted = {
    ...item,
    progress: { kind: "accepted", messageId: "m-hello" },
  } as typeof item;
  expect(
    project(link, { inputs: { pending: [accepted], returned: [] } }).snapshot.pending[0]?.state,
  ).toBe("accepted");
  await double.install([
    roundChange("r1", 1, phases.filed()),
    messageChange("m-hello", "r1", "person", "hello", 1_000),
  ]);
  const settled = project(link, { inputs: { pending: [accepted], returned: [] } }).snapshot;
  expect(settled.pending).toEqual([]);
  expect(settled.messages.map((message) => message.text)).toEqual(["hello"]);
  expect(settled.rounds[0]?.state).toBe("queued");
});

test("a refused scope becomes the snapshot problem and an empty cache is not ready", () => {
  const link = new LinkDouble();
  const receipt = v.parse(CommandReceiptSchema, {
    kind: "rejected",
    commandId: "c",
    failure: {
      kind: "missingPermission",
      permission: "thread.view",
      target: { kind: "thread", threadId },
    },
  });
  const { snapshot } = project(link, {
    scope: { phase: "refused", permissions: [], problem: { kind: "refused", receipt } },
  });
  expect(snapshot.ready).toBe(false);
  expect(snapshot.problem).toBe("local.client.scope_denied");
  const reset = project(link, {
    scope: { phase: "stale", permissions: [], problem: { kind: "reset", reason: "cursorExpired" } },
  }).snapshot;
  expect(reset.problem).toBe("err.sync.not_subscribed");
});

test("own requests carry their round and the cache keeps only this thread's rows", async () => {
  const link = new LinkDouble();
  await link
    .thread(branded)
    .install([
      threadChange(1),
      roundChange("r1", 1, phases.working()),
      todoChange("ask-1", "r1", "question"),
    ]);
  const { snapshot, parts } = project(link);
  expect(parts.environmentId).toBe("studio");
  expect(snapshot.requests[0]).toMatchObject({
    id: "ask-1",
    threadId: null,
    roundId: "r1",
    state: "open",
    body: { kind: "question" },
  });
});

test("the context prefers the window the catalog reports for the thread's model", async () => {
  const link = new LinkDouble();
  await link.thread(branded).install([threadChange(1), contextChange(30_000, 1, "estimated")]);
  const asked: string[] = [];
  const window = (instanceId: string, model: string) => {
    asked.push(`${instanceId}/${model}`);
    return instanceId === "codex" && model === "gpt-5" ? 400_000 : null;
  };
  expect(project(link).snapshot.context).toEqual({
    usedTokens: 30_000,
    windowTokens: 128_000,
    estimated: true,
    autoCompactAt: 180_000,
  });
  expect(project(link, { window }).snapshot.context).toEqual({
    usedTokens: 30_000,
    windowTokens: 400_000,
    estimated: false,
    autoCompactAt: 180_000,
  });
  expect(asked).toEqual(["codex/gpt-5"]);
  await link.thread(branded).install([contextChange(31_000, 2, "reported")]);
  expect(project(link, { window }).snapshot.context?.windowTokens).toBe(200_000);
});

import { expect, test } from "bun:test";
import { emptyThread } from "@kraka/interface-core";
import {
  CheckpointCaptureSchema,
  ChildOverviewSchema,
  DescendantRequestSchema,
  MessageSchema,
  RoundSchema,
  RoundUsageSchema,
  TimelineItemSchema,
  TodoReplyContentSchema,
  TodoRequestSchema,
  UsageBucketSchema,
} from "@kraka/protocol";
import * as v from "valibot";
import {
  type ThreadObjects,
  childFactsOf,
  descendantFactsOf,
  emptyObjects,
  projectThread,
  usageOf,
} from "../src/platform/thread-projection";

const root = { root: { sessionId: "s1", id: "root1", beganAt: 1_000 }, receipt: null };

function round(id: string, phase: unknown, more: Readonly<Record<string, unknown>> = {}) {
  return v.parse(RoundSchema, {
    id,
    threadId: "t1",
    messageId: `${id}-m`,
    place: id.slice(1),
    attempt: { attemptId: `${id}-a`, deliveryId: `${id}-d`, phase },
    version: "1",
    ...more,
  });
}

function message(id: string, roundId: string, kind: "person" | "executor", createdAt?: number) {
  return v.parse(MessageSchema, {
    id,
    threadId: "t1",
    roundId,
    author: { kind, id: kind === "person" ? "owner" : "codex" },
    text: id,
    references: [],
    attachments: [],
    version: "1",
    ...(createdAt === undefined ? {} : { createdAt }),
  });
}

const source = {
  instanceId: "codex",
  nativeSessionId: "s1",
  epoch: 1,
  eventId: "e",
  sourceId: "x",
};
const assignment = {
  kind: "attempt",
  attemptId: "r1-a",
  relationship: { kind: "item", nativeItemId: "call1" },
};

function objects(patch: Partial<ThreadObjects>): ThreadObjects {
  return { ...emptyObjects, ready: true, ...patch };
}

test("round phases become the states the timeline draws", () => {
  const snapshot = projectThread(
    objects({
      rounds: [
        round("r1", { kind: "finished", ...root, endedAt: 9_000, captureId: "cap1" }),
        round("r2", {
          kind: "endedEarly",
          ...root,
          endedAt: 5_000,
          reason: "failed",
          failure: { kind: "provider", message: "overloaded" },
        }),
        round("r3", { kind: "working", ...root }),
        round("r4", { kind: "filed", gate: "held" }, { rolledBackBy: "undo1" }),
      ],
      captures: [
        v.parse(CheckpointCaptureSchema, {
          id: "cap1",
          roundId: "r1",
          attemptId: "r1-a",
          result: {
            kind: "ready",
            worktreeId: "w1",
            comparison: {
              before: "a".repeat(40),
              after: "b".repeat(40),
              summary: { kind: "changed", fileCount: 3, insertions: 12, deletions: 4 },
            },
          },
          version: "1",
        }),
      ],
      stopping: new Set(["r3-a"]),
      limits: new Map([["r2", 7_000]]),
    }),
    emptyThread,
  );
  expect(snapshot.rounds.map((entry) => entry.state)).toEqual([
    "finished",
    "failed",
    "stopping",
    "held",
  ]);
  expect(snapshot.rounds[0]?.changes).toEqual({
    captureId: "cap1",
    files: 3,
    added: 12,
    removed: 4,
  });
  expect(snapshot.rounds[0]?.endedAt).toBe(9_000);
  expect(snapshot.rounds[1]?.failure).toBe("overloaded");
  expect(snapshot.rounds[1]?.limit).toEqual({ resetAt: 7_000 });
  expect(snapshot.rounds[3]?.rolledBack).toBe(true);
});

test("timeline items keep their tool identity and attach to the round of their attempt", () => {
  const snapshot = projectThread(
    objects({
      rounds: [round("r1", { kind: "working", ...root })],
      items: [
        v.parse(TimelineItemSchema, {
          kind: "toolActivity",
          id: "i1",
          threadId: "t1",
          source: { ...source, callId: "call1" },
          assignment,
          phase: "ended",
          inputSummary: "cargo test",
          outputSummary: "ok",
          createdAt: 2_000,
          createdPosition: "5",
          version: "2",
          tool: { name: "Bash", kind: "command", subject: "cargo test" },
          status: "failed",
          exitCode: 101,
          changedFiles: 0,
          endedAt: 2_600,
        }),
        v.parse(TimelineItemSchema, {
          kind: "reasoning",
          id: "i2",
          threadId: "t1",
          source: { ...source, itemId: "think1" },
          assignment,
          text: "check the backoff",
          state: "final",
          truncated: false,
          createdAt: 1_500,
          createdPosition: "4",
          version: "1",
        }),
        v.parse(TimelineItemSchema, {
          kind: "plan",
          id: "i3",
          threadId: "t1",
          roundId: "r1",
          attemptId: "r1-a",
          steps: [{ id: "0", text: "read", state: "complete" }],
          createdAt: 1_600,
          updatedAt: 1_700,
          createdPosition: "6",
          version: "1",
        }),
      ],
    }),
    emptyThread,
  );
  expect(snapshot.items.map((item) => [item.type, item.roundId])).toEqual([
    ["tool", "r1"],
    ["thought", "r1"],
    ["plan", "r1"],
  ]);
  const [tool] = snapshot.items;
  expect(
    tool?.type === "tool" ? [tool.kind, tool.subject, tool.status, tool.exitCode] : null,
  ).toEqual(["command", "cargo test", "failed", 101]);
  expect(tool?.type === "tool" ? tool.endedAt : null).toBe(2_600);
});

test("an answered request carries its reply and hides the message that delivered it", () => {
  const route = {
    kind: "live",
    subject: "approval",
    sessionId: "s1",
    requestId: "native1",
    fallback: { kind: "expire" },
  };
  const request = v.parse(TodoRequestSchema, {
    id: "q1",
    threadId: "t1",
    roundId: "r1",
    body: {
      kind: "approval",
      tool: "command",
      requestedTool: { id: "call1", target: "rm -rf build" },
      choices: [{ key: "once", scope: "once", allowsEdit: false }],
      detail: {
        title: "Remove the build",
        command: "rm -rf build",
        cwd: "/repo",
        paths: [],
        reason: null,
      },
    },
    state: {
      kind: "answered",
      route,
      answer: {
        authorId: "owner",
        at: 3_000,
        attemptId: "r1-a",
        deliveryId: "d9",
        content: { kind: "message", messageId: "reply" },
      },
      arrival: { kind: "recorded" },
      previousAttempts: [],
    },
    version: "2",
  });
  const snapshot = projectThread(
    objects({
      rounds: [round("r1", { kind: "working", ...root })],
      messages: [message("r1-m", "r1", "person", 900), message("reply", "r1", "person", 3_000)],
      requests: [request],
      replies: new Map([
        [
          "q1",
          v.parse(TodoReplyContentSchema, {
            kind: "approval",
            choiceKey: "once",
            decision: "deny",
            scope: "once",
          }),
        ],
      ]),
    }),
    emptyThread,
  );
  expect(snapshot.messages.map((entry) => entry.id)).toEqual(["r1-m"]);
  const [projected] = snapshot.requests;
  expect(projected?.state).toBe("answered");
  expect(projected?.reply).toEqual({ kind: "approval", decision: "deny", scope: "once" });
  expect(projected?.body.kind === "approval" ? projected.body.title : null).toBe(
    "Remove the build",
  );
  expect(projected?.body.kind === "approval" ? projected.body.cwd : null).toBe("/repo");
});

test("unchanged objects keep their projected identity", () => {
  const input = objects({
    rounds: [round("r1", { kind: "working", ...root })],
    messages: [message("r1-m", "r1", "person", 900), message("said", "r1", "executor", 1_200)],
  });
  const first = projectThread(input, emptyThread);
  expect(projectThread({ ...input }, first)).toBe(first);
  const next = projectThread({ ...input, streaming: new Set(["said"]) }, first);
  expect(next.rounds).toBe(first.rounds);
  expect(next.messages[0]).toBe(first.messages[0]);
  expect(next.messages[1]?.streaming).toBe(true);
});

test("thread facts pass through and keep their identity while they are equal", () => {
  const facts = {
    projectId: "p1",
    worktreeId: null,
    mode: "edits",
    modeChange: true,
    executor: { instanceId: "codex", model: { id: "gpt", options: { effort: "high" } } },
  } as const;
  expect(projectThread(objects({}), emptyThread).facts).toBeNull();
  const first = projectThread(objects({ facts }), emptyThread);
  expect(first.facts).toBe(facts);
  const same = projectThread(
    objects({ facts: { ...facts, executor: { ...facts.executor } } }),
    first,
  );
  expect(same).toBe(first);
  const switched = projectThread(
    objects({ facts: { ...facts, executor: { instanceId: "pi", model: null } } }),
    first,
  );
  expect(switched.facts?.executor).toEqual({ instanceId: "pi", model: null });
  expect(switched.rounds).toBe(first.rounds);
});

test("round usage prefers the rollup, then round buckets, then the sum of step buckets", () => {
  const bucket = (scope: unknown, model: string, total: number | null, observedAt: number) =>
    v.parse(UsageBucketSchema, {
      instanceId: "codex",
      threadId: "t1",
      nativeSessionId: "s1",
      sourceId: "x",
      scope,
      model,
      observedAt,
      counters: {
        uncachedInput: 3,
        cacheRead: null,
        cacheWrite: null,
        output: 1,
        reasoning: null,
        total,
      },
      amount: null,
      currency: null,
      priceSource: "unknown",
      priceVersion: null,
      unpricedRecords: 1,
    });
  const usage = usageOf(
    [
      bucket({ kind: "round", roundId: "r1" }, "gpt", 100, 1),
      bucket({ kind: "round", roundId: "r1" }, "gpt-mini", 20, 2),
      bucket({ kind: "step", roundId: "r1", stepId: "a" }, "other", 999, 3),
      bucket({ kind: "step", roundId: "r2", stepId: "a" }, "gpt", 10, 1),
      bucket({ kind: "step", roundId: "r2", stepId: "b" }, "gpt", null, 2),
      bucket({ kind: "session" }, "gpt", 5_000, 4),
      bucket({ kind: "step", roundId: "r3", stepId: "a" }, "pi", 7, 1),
    ],
    [
      v.parse(RoundUsageSchema, {
        roundId: "r3",
        basis: "steps",
        records: 1,
        counters: {
          uncachedInput: null,
          cacheRead: null,
          cacheWrite: null,
          output: null,
          reasoning: null,
          total: 8,
        },
        amount: null,
        currency: null,
        incomplete: true,
      }),
    ],
  );
  expect(Object.fromEntries(usage)).toEqual({
    r1: { model: "gpt-mini", tokens: 120 },
    r2: { model: "gpt", tokens: 14 },
    r3: { model: "pi", tokens: 8 },
  });
});

test("child overviews and descendant requests become the facts the agent panel reads", () => {
  const child = childFactsOf(
    v.parse(ChildOverviewSchema, {
      taskId: "task-1",
      parentThreadId: "t1",
      parentRoundId: "r1",
      childThreadId: "c1",
      title: "Child",
      instruction: "Do it",
      state: { kind: "waitingApproval", roundId: "cr", requestId: "q" },
      activity: { kind: "waiting", roundId: "cr", requestId: "q" },
      instanceId: null,
      model: null,
      effectiveMode: "ask",
      checkout: "shared",
      startedAt: null,
      endedAt: null,
      deletedAt: null,
      createdPosition: "3",
      version: "4",
    }),
  );
  expect(child).toMatchObject({
    title: "Child",
    roundId: "r1",
    activity: "waiting",
    executor: null,
    mode: "ask",
    isolated: false,
  });
  const request = (id: string, state: unknown) =>
    v.parse(TodoRequestSchema, {
      id,
      threadId: "g1",
      roundId: "gr",
      body: { kind: "question", questions: [{ key: "k", text: "Why?", choices: [] }] },
      state,
      version: "1",
    });
  const open = {
    kind: "open",
    route: {
      kind: "message",
      subject: "question",
      questions: ["qm"],
      nodeId: "n",
    },
  };
  const entry = (id: string, state: unknown) =>
    v.parse(DescendantRequestSchema, {
      ancestorThreadId: "t1",
      childTaskId: "task-1",
      threadId: "g1",
      title: "Grandchild",
      answerable: true,
      request: request(id, state),
    });
  const facts = descendantFactsOf([
    entry("q1", open),
    entry("q2", open),
    entry("q3", { kind: "expired", reason: "gone" }),
  ]);
  expect(facts.map((held) => [held.threadId, held.childTaskId, held.requests.length])).toEqual([
    ["g1", "task-1", 2],
  ]);
});

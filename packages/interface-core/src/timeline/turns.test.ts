import { expect, test } from "bun:test";
import {
  type ThreadMessage,
  type ThreadRequest,
  type ThreadRound,
  type ThreadSnapshot,
  type ThreadThought,
  type ThreadTool,
  countPatch,
  emptyThread,
  splitPatch,
} from "./thread";
import { asksOf, pageOf } from "./asks";
import { deriveTimeline, emptyTimeline, summarize } from "./turns";

function round(id: string, patch: Partial<ThreadRound> = {}): ThreadRound {
  return {
    id,
    attemptId: `${id}-a`,
    messageId: `${id}-m`,
    order: Number(id.slice(1)) * 1000,
    place: Number(id.slice(1)),
    state: "finished",
    startedAt: 0,
    endedAt: 134_000,
    failure: null,
    limit: null,
    unresponsive: false,
    rolledBack: false,
    fresh: false,
    steers: [],
    changes: null,
    usage: null,
    ...patch,
  };
}

function message(id: string, roundId: string, author: "person" | "executor", order: number) {
  return {
    id,
    roundId,
    author,
    text: id,
    at: order,
    order,
    streaming: false,
    attachments: [],
    mentions: [],
    child: null,
  } satisfies ThreadMessage;
}

function tool(id: string, roundId: string, order: number, patch: Partial<ThreadTool> = {}) {
  return {
    type: "tool",
    id,
    roundId,
    order,
    at: order,
    endedAt: order + 10,
    name: "Read",
    kind: "read",
    subject: "a.ts",
    input: null,
    output: null,
    status: "completed",
    exitCode: null,
    files: 0,
    facts: null,
    parentId: null,
    ...patch,
  } satisfies ThreadTool;
}

function thought(id: string, roundId: string, order: number): ThreadThought {
  return {
    type: "thought",
    id,
    roundId,
    order,
    at: order,
    text: "why",
    streaming: false,
    truncated: false,
  };
}

function approval(
  id: string,
  roundId: string,
  state: ThreadRequest["state"],
  patch: Partial<ThreadRequest> = {},
  plan: string | null = null,
): ThreadRequest {
  return {
    id,
    threadId: null,
    from: null,
    via: null,
    roundId,
    order: Number.MAX_SAFE_INTEGER,
    body: {
      kind: "approval",
      tool: "command",
      title: null,
      command: "rm -rf build",
      cwd: null,
      paths: [],
      reason: null,
      plan,
      choices: [{ key: "once", scope: "once" }],
    },
    state,
    reply: null,
    ...patch,
  };
}

function thread(patch: Partial<ThreadSnapshot>): ThreadSnapshot {
  return { ...emptyThread, ready: true, ...patch };
}

test("a settled turn folds everything before its final answer", () => {
  const snapshot = thread({
    rounds: [round("r1")],
    messages: [
      message("r1-m", "r1", "person", 1000),
      message("first", "r1", "executor", 1010),
      message("last", "r1", "executor", 1050),
    ],
    items: [
      thought("t1", "r1", 1005),
      tool("c1", "r1", 1020),
      tool("c2", "r1", 1030, { kind: "command", name: "Bash", status: "failed", exitCode: 1 }),
    ],
  });
  const [block] = deriveTimeline(snapshot).blocks;
  expect(block?.type).toBe("turn");
  const turn = block?.type === "turn" ? block.turn : null;
  expect(turn?.prompt?.id).toBe("r1-m");
  expect(turn?.answer?.id).toBe("last");
  expect(turn?.shown.map((entry) => entry.key)).toEqual(["text:last"]);
  expect(turn?.folded.map((entry) => entry.key)).toEqual(["work:t1", "text:first", "work:c1"]);
  expect(turn?.elapsed).toBe(134_000);
  const work = turn?.folded[2];
  expect(work?.type === "work" ? work.summary : null).toEqual({
    counts: [
      { kind: "command", count: 1 },
      { kind: "read", count: 1 },
    ],
    lead: "command",
    failed: 1,
  });
});

test("calls inside a sub-agent sit under it and todo updates give way to the plan", () => {
  const snapshot = thread({
    rounds: [round("r1", { state: "failed", failure: "overloaded" })],
    messages: [message("r1-m", "r1", "person", 1000)],
    items: [
      tool("agent", "r1", 1010, { kind: "agent", name: "Task" }),
      tool("inner", "r1", 1020, { parentId: "agent" }),
      tool("deeper", "r1", 1030, { parentId: "inner" }),
      tool("orphan", "r1", 1040, { parentId: "gone" }),
      tool("todo", "r1", 1050, { kind: "plan", name: "TodoWrite" }),
      {
        type: "plan",
        id: "p1",
        roundId: "r1",
        order: 1060,
        at: 1060,
        steps: [{ id: "0", text: "one", state: "active" }],
      },
    ],
  });
  const [block] = deriveTimeline(snapshot).blocks;
  const entries = block?.type === "turn" ? block.turn.shown : [];
  const work = entries.find((entry) => entry.type === "work");
  expect(work?.type === "work" ? work.items.map((item) => item.id) : null).toEqual([
    "agent",
    "orphan",
  ]);
  expect(work?.type === "work" ? work.nested.map((item) => item.id) : null).toEqual([
    "inner",
    "deeper",
  ]);
  expect(entries.map((entry) => entry.type)).toEqual(["work", "plan"]);
});

test("a failed turn stays itemized and a live turn marks its tail group", () => {
  const failed = deriveTimeline(
    thread({
      rounds: [round("r1", { state: "failed", failure: "overloaded" })],
      messages: [message("r1-m", "r1", "person", 1000), message("said", "r1", "executor", 1040)],
      items: [tool("c1", "r1", 1020)],
    }),
  ).blocks[0];
  expect(failed?.type === "turn" ? failed.turn.folded : null).toEqual([]);
  expect(failed?.type === "turn" ? failed.turn.shown.length : 0).toBe(2);

  const live = deriveTimeline(
    thread({
      rounds: [round("r1", { state: "working", endedAt: null })],
      messages: [message("r1-m", "r1", "person", 1000)],
      items: [tool("c1", "r1", 1020), tool("c2", "r1", 1030, { status: "running", endedAt: null })],
    }),
  );
  expect(live.live?.key).toBe("r1");
  const tail = live.live?.shown.at(-1);
  expect(tail?.type === "work" ? tail.live : false).toBe(true);
  expect(tail?.type === "work" ? tail.summary.counts : null).toEqual([{ kind: "read", count: 1 }]);
});

test("an open request leaves the stream and names what the turn waits on", () => {
  const snapshot = thread({
    rounds: [round("r1", { state: "working", endedAt: null })],
    messages: [message("r1-m", "r1", "person", 1000)],
    items: [tool("c1", "r1", 1020, { status: "running", endedAt: null })],
    requests: [approval("q1", "r1", "open")],
  });
  const turn = deriveTimeline(snapshot).live;
  expect(turn?.waiting).toBe("approval");
  expect(turn?.shown.map((entry) => entry.type)).toEqual(["work"]);
  const answered = deriveTimeline({ ...snapshot, requests: [approval("q1", "r1", "answered")] });
  expect(answered.live?.shown.map((entry) => entry.type)).toEqual(["work", "request"]);
  expect(answered.live?.waiting).toBe(null);
});

test("asks come in one order: this thread, then its subagents, then the round itself", () => {
  const question: ThreadRequest = {
    id: "q3",
    threadId: null,
    from: null,
    via: null,
    roundId: "r2",
    order: 5,
    body: {
      kind: "question",
      questions: [
        { key: "a", header: null, text: "Which?", multiple: false, options: [] },
        { key: "b", header: null, text: "And?", multiple: true, options: [] },
      ],
    },
    state: "open",
    reply: null,
  };
  const snapshot = thread({
    rounds: [round("r1"), round("r2", { state: "working", endedAt: null })],
    requests: [
      question,
      approval("q2", "child-round", "open", { threadId: "child", from: "Review" }),
      approval("q4", "r2", "open", {}, "1. Read\n2. Change"),
      approval("q1", "r2", "open"),
      approval("q0", "r1", "answered"),
    ],
  });
  expect(asksOf(snapshot).map((ask) => [ask.kind, ask.key])).toEqual([
    ["approval", "request:q1"],
    ["approval", "request:q2"],
    ["plan", "request:q4"],
    ["question", "request:q3:a"],
    ["question", "request:q3:b"],
  ]);
  expect(deriveTimeline(snapshot).live?.waiting).toBe("approval");
});

test("a finished last round asks for review and a limited one asks about the limit", () => {
  const done = thread({ rounds: [round("r1"), round("r2")], review: "r2" });
  expect(asksOf(done).map((ask) => ask.key)).toEqual(["review:r2"]);
  expect(asksOf({ ...done, review: "r1" })).toEqual([]);
  expect(asksOf({ ...done, review: null })).toEqual([]);
  const limited = thread({
    rounds: [round("r1"), round("r2", { state: "failed", limit: { resetAt: 9_000 } })],
    review: "r2",
  });
  expect(asksOf(limited).map((ask) => ask.key)).toEqual(["limit:r2"]);
  const moved = thread({
    rounds: [
      round("r1", { state: "failed", limit: { resetAt: 9_000 } }),
      round("r2", { state: "working", endedAt: null }),
    ],
  });
  expect(asksOf(moved)).toEqual([]);
});

test("the page follows its ask, and falls back to the same place when it is gone", () => {
  const asks = asksOf(
    thread({
      rounds: [round("r1", { state: "working", endedAt: null })],
      requests: [approval("q1", "r1", "open"), approval("q2", "r1", "open")],
    }),
  );
  expect(pageOf(asks, "request:q2", 0)).toBe(1);
  expect(pageOf(asks, "request:gone", 1)).toBe(1);
  expect(pageOf(asks, "request:gone", 7)).toBe(1);
  expect(pageOf([], null, 3)).toBe(0);
});

test("queued rounds leave the stream and reverted rounds collapse together", () => {
  const snapshot = thread({
    rounds: [
      round("r1"),
      round("r2", { rolledBack: true }),
      round("r3", { rolledBack: true }),
      round("r5", { state: "held", startedAt: null, endedAt: null }),
      round("r4", { state: "queued", startedAt: null, endedAt: null }),
    ],
    messages: ["r1", "r2", "r3", "r4", "r5"].map((id) =>
      message(`${id}-m`, id, "person", Number(id.slice(1)) * 1000),
    ),
    marks: [{ id: "op", order: 1500, kind: "compacted", detail: null }],
  });
  const timeline = deriveTimeline(snapshot);
  expect(timeline.blocks.map((block) => block.key)).toEqual(["turn:r1", "mark:op", "undone:r2"]);
  const undone = timeline.blocks[2];
  expect(undone?.type === "undone" ? undone.turns.map((turn) => turn.key) : null).toEqual([
    "r2",
    "r3",
  ]);
  expect(timeline.queue.map((turn) => turn.key)).toEqual(["r4", "r5"]);
});

test("a steer keeps its place and reports whether it was read", () => {
  const snapshot = thread({
    rounds: [
      round("r1", {
        state: "working",
        endedAt: null,
        steers: [{ messageId: "nudge", read: false }],
      }),
    ],
    messages: [
      message("r1-m", "r1", "person", 1000),
      message("said", "r1", "executor", 1010),
      message("nudge", "r1", "person", 1020),
    ],
  });
  const entries = deriveTimeline(snapshot).live?.shown ?? [];
  expect(entries.map((entry) => entry.key)).toEqual(["text:said", "steer:nudge"]);
  const steer = entries[1];
  expect(steer?.type === "steer" ? steer.read : null).toBe(false);
});

test("unchanged turns keep their identity across derivations", () => {
  const first = thread({
    rounds: [round("r1"), round("r2", { state: "working", endedAt: null })],
    messages: [
      message("r1-m", "r1", "person", 1000),
      message("a1", "r1", "executor", 1010),
      message("r2-m", "r2", "person", 2000),
    ],
    items: [tool("c1", "r1", 1005)],
  });
  const before = deriveTimeline(first, emptyTimeline);
  const after = deriveTimeline(
    { ...first, items: [...first.items, tool("c2", "r2", 2010)] },
    before,
  );
  expect(after.blocks[0]).toBe(before.blocks[0]);
  expect(after.blocks[1]).not.toBe(before.blocks[1]);
  expect(deriveTimeline({ ...first }, before)).toBe(before);
});

test("the summary skips work that is still running unless nothing else is there", () => {
  const running = tool("c1", "r1", 1, { status: "running", endedAt: null, kind: "command" });
  expect(summarize([running]).counts).toEqual([{ kind: "command", count: 1 }]);
  expect(summarize([tool("c0", "r1", 0), running]).counts).toEqual([{ kind: "read", count: 1 }]);
});

test("a patch splits by file and counts its changed lines", () => {
  const patch = [
    "diff --git a/src/a.ts b/src/a.ts",
    "--- a/src/a.ts",
    "+++ b/src/a.ts",
    "@@ -1,2 +1,3 @@",
    " keep",
    "-old",
    "+new",
    "+more",
    "diff --git a/b.md b/b.md",
    "@@ -0,0 +1 @@",
    "+hello",
  ].join("\n");
  const parts = splitPatch(patch);
  expect([...parts.keys()]).toEqual(["src/a.ts", "b.md"]);
  expect(countPatch(parts.get("src/a.ts") ?? "")).toEqual({ added: 2, removed: 1 });
  expect(countPatch(parts.get("b.md") ?? "")).toEqual({ added: 1, removed: 0 });
});

test("switch marks collapse to the one that took effect before the next turn", () => {
  const mark = (id: string, order: number, detail: string) =>
    ({ id, order, kind: "switched", detail }) as const;
  const snapshot = thread({
    rounds: [
      round("r1", { usage: { model: "Opus", tokens: 1 } }),
      round("r2", { order: 2000, usage: { model: "GPT", tokens: 1 } }),
      round("r3", { order: 3000 }),
      round("r4", { order: 4000 }),
    ],
    messages: [
      message("r1-m", "r1", "person", 1000),
      message("r2-m", "r2", "person", 2000),
      message("r3-m", "r3", "person", 3000),
      message("r4-m", "r4", "person", 4000),
    ],
    marks: [
      mark("s1", 1500, "Opus"),
      mark("s2", 1600, "Sonnet"),
      mark("s3", 1700, "Codex · GPT"),
      mark("s4", 2500, "GPT"),
      mark("s5", 2600, "GPT"),
      mark("s6", 3500, "Sonnet"),
      mark("s7", 3600, "GPT"),
      mark("s8", 4500, "Opus"),
    ],
  });
  expect(deriveTimeline(snapshot).blocks.map((block) => block.key)).toEqual([
    "turn:r1",
    "mark:s3",
    "turn:r2",
    "turn:r3",
    "turn:r4",
  ]);
});

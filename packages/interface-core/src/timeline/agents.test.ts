import { expect, test } from "bun:test";
import {
  agentAsk,
  agentBrief,
  agentPreview,
  agentsOf,
  agentsSignal,
  childPhase,
  conversationOrder,
} from "./agents";
import { type ThreadChild, type ThreadRequest, type ThreadTool, emptyThread } from "./thread";

function child(id: string, patch: Partial<ThreadChild> = {}): ThreadChild {
  return {
    id,
    threadId: `${id}-thread`,
    roundId: "r1",
    order: 10,
    title: id,
    state: "working",
    startedAt: 1,
    endedAt: null,
    result: null,
    brief: null,
    activity: "working",
    executor: null,
    mode: null,
    isolated: false,
    ...patch,
  };
}

function tool(id: string, patch: Partial<ThreadTool> = {}): ThreadTool {
  return {
    type: "tool",
    id,
    roundId: "r1",
    order: 20,
    at: 20,
    endedAt: 30,
    name: "Task",
    kind: "agent",
    subject: "Audit",
    input: null,
    output: null,
    status: "completed",
    exitCode: null,
    files: 0,
    facts: null,
    parentId: null,
    ...patch,
  };
}

test("a child's phase follows what its thread is doing now", () => {
  expect(childPhase(child("a"))).toBe("working");
  expect(childPhase(child("a", { state: "completed", activity: "idle" }))).toBe("completed");
  expect(childPhase(child("a", { state: "completed", activity: "working" }))).toBe("working");
  expect(childPhase(child("a", { state: "working", activity: "waiting" }))).toBe("waiting");
  expect(childPhase(child("a", { state: "queued", activity: "working" }))).toBe("queued");
});

test("agents list children and top-level native agents in order with their steps", () => {
  const ask = {
    id: "q1",
    threadId: "b-thread",
    from: "b",
    roundId: "r9",
    order: 1,
    state: "open",
  } as unknown as ThreadRequest;
  const agents = agentsOf({
    ...emptyThread,
    children: [
      child("b", { order: 30, state: "working", activity: "waiting" }),
      child("a", { order: 5, state: "completed", activity: "idle", endedAt: 9 }),
    ],
    requests: [ask],
    items: [
      tool("n1"),
      tool("s2", { kind: "read", parentId: "s1", order: 23 }),
      tool("s1", { kind: "agent", parentId: "n1", order: 22 }),
      tool("x", { kind: "command", order: 40 }),
    ],
  });
  expect(agents.map((agent) => [agent.kind, agent.id, agent.phase, agent.active])).toEqual([
    ["thread", "a", "completed", false],
    ["native", "n1", "completed", false],
    ["thread", "b", "waiting", true],
  ]);
  const native = agents[1];
  expect(native?.kind === "native" ? native.steps.map((step) => step.id) : null).toEqual([
    "s1",
    "s2",
  ]);
  expect(agentsSignal(agents)).toEqual({ total: 3, active: 1, asks: 1 });
});

test("the overview previews what came back and what a waiting agent asks", () => {
  const ask = {
    id: "q1",
    threadId: "b-thread",
    from: "b",
    roundId: "r9",
    order: 1,
    state: "open",
    body: {
      kind: "approval",
      command: "cargo test",
      title: "Run tests",
      reason: null,
      choices: [
        { key: "always", scope: "session" },
        { key: "just-once", scope: "once" },
      ],
    },
  } as unknown as ThreadRequest;
  const snapshot = {
    ...emptyThread,
    requests: [ask],
    children: [
      child("a", {
        order: 1,
        state: "completed",
        activity: "idle",
        result: "**Two** advisories.\n\n| a | b |",
      }),
      child("b", {
        order: 2,
        title: "Run the tests",
        brief: "Run the tests. Use the release profile.",
        activity: "waiting",
      }),
      child("c", { order: 3, state: "failed", activity: "idle", result: "Timed out", endedAt: 50 }),
    ],
  };
  const [done, waiting, failed] = agentsOf(snapshot);
  expect(agentPreview(done as never)).toEqual({ text: "Two advisories.", tone: "plain" });
  expect(agentPreview(waiting as never)).toBeNull();
  expect(agentPreview(failed as never)).toEqual({ text: "Timed out", tone: "alert" });
  expect(agentBrief(waiting as never)).toBe("Use the release profile.");
  expect(agentAsk(snapshot, waiting as never)).toEqual({
    id: "q1",
    threadId: "b-thread",
    from: null,
    kind: "approval",
    text: "cargo test",
    once: "just-once",
  });
  expect(conversationOrder(agentsOf(snapshot)).map((agent) => agent.id)).toEqual(["b", "c", "a"]);
  const deeper = {
    id: "q2",
    threadId: "grand",
    from: "Grandchild",
    via: "c",
    roundId: "r3",
    order: 2,
    state: "open",
    body: { kind: "question", questions: [{ text: "Which env?" }] },
  } as unknown as ThreadRequest;
  expect(agentAsk({ ...snapshot, requests: [deeper] }, failed as never)).toEqual({
    id: "q2",
    threadId: "grand",
    from: "Grandchild",
    kind: "question",
    text: "Which env?",
    once: null,
  });
  expect(agentAsk(snapshot, failed as never)).toBeNull();
});

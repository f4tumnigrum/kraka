import { expect, test } from "bun:test";
import { type ListRow, Refusal, type ThreadChild, inputOf, sayIn } from "@kraka/interface-core";
import type { Timers } from "../src/dev/sample-thread";
import { sampleWork } from "../src/dev/sample-world";
import type { ThreadSession } from "../src/platform/contract";

const now = Date.UTC(2026, 10, 20, 12);
const say = sayIn("en");
const release = "Get the gateway ready for the 2.9 release";
const audit = "Audit the dependency advisories";
const bump = "Bump tokio to 1.47 and fix the fallout";
const suite = "Run the limiter suite on the release branch";
const docs = "Update the rate-limit docs";
const notes = "Write migration notes for operators";
const example = "Draft the example configuration for 2.9";
const once = { key: "once", decision: "allow", scope: "once" } as const;

function clockwork() {
  const waiting = new Map<number, { readonly at: number; readonly run: () => void }>();
  let time = 0;
  let serial = 0;
  const timers: Timers = {
    set: (run, ms) => {
      serial += 1;
      waiting.set(serial, { at: time + ms, run });
      return serial;
    },
    clear: (handle) => {
      waiting.delete(handle as number);
    },
  };
  const flush = (): void => {
    for (let turn = 0; turn < 500_000 && waiting.size > 0; turn += 1) {
      let next: number | null = null;
      for (const [id, entry] of waiting) {
        if (next === null || entry.at < (waiting.get(next)?.at ?? 0)) {
          next = id;
        }
      }
      const entry = next === null ? undefined : waiting.get(next);
      if (next === null || entry === undefined) {
        return;
      }
      waiting.delete(next);
      time = entry.at;
      entry.run();
    }
  };
  return { timers, flush };
}

function world() {
  const clock = clockwork();
  const { work, threads } = sampleWork({ language: "en", now, timers: clock.timers, pace: 1 });
  const rows = (): readonly ListRow[] => threads.state.get().rows;
  const titled = (title: string): ListRow => {
    const found = rows().find((held) => held.summary.title === title);
    if (found === undefined) {
      throw new Error(`no thread titled ${title}`);
    }
    return found;
  };
  const open = (title: string): ThreadSession => work.openThread(titled(title).summary.threadId);
  return { work, threads, rows, titled, open, flush: clock.flush };
}

function childOf(session: ThreadSession, title: string): ThreadChild {
  const found = session.state.get().children.find((held) => held.title === title);
  if (found === undefined) {
    throw new Error(`no child titled ${title}`);
  }
  return found;
}

function openRequests(session: ThreadSession) {
  return session.state.get().requests.filter((request) => request.state === "open");
}

async function refusal(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof Refusal) {
      return error.key;
    }
    throw error;
  }
  throw new Error("expected a refusal");
}

test("a delegated child keeps the mode it was given", async () => {
  const sample = world();
  const child = sample.work.openThread(childOf(sample.open(release), bump).threadId);
  const before = child.state.get().facts;
  expect(before?.modeChange).toBe(false);
  expect(await refusal(child.setMode("ask"))).toBe("err.mode.delegation");
  expect(child.state.get().facts?.mode).toBe(before?.mode ?? null);
});

test("delegated children are threads of their own, listed under their parent", () => {
  const sample = world();
  const parent = sample.titled(release);
  const session = sample.open(release);
  const children = session.state.get().children;
  const [first, second] = session.state.get().rounds;
  expect(children.map((child) => [child.title, child.state, child.roundId])).toEqual([
    [audit, "completed", first?.id ?? ""],
    ["Check the changelog against merged pull requests", "failed", first?.id ?? ""],
    ["Benchmark the limiter under a 10× burst", "cancelled", first?.id ?? ""],
    [bump, "working", second?.id ?? ""],
    [suite, "waiting", second?.id ?? ""],
    [docs, "queued", second?.id ?? ""],
    [notes, "working", second?.id ?? ""],
  ]);
  expect(session.state.get().rounds.map((round) => round.state)).toEqual(["finished", "working"]);
  for (const child of children) {
    const row = sample.rows().find((held) => held.summary.threadId === child.threadId);
    expect(row?.summary).toMatchObject({
      lineage: "child",
      parentThreadId: parent.summary.threadId,
      title: child.title,
      projectId: parent.summary.projectId,
      executor: child.executor,
    });
    expect(sample.work.openThread(child.threadId).state.get().ready).toBe(true);
  }
  const grandchild = sample.titled(example);
  expect(grandchild.summary).toMatchObject({
    lineage: "child",
    parentThreadId: childOf(session, notes).threadId,
  });
  expect(new Set(children.map((child) => child.executor?.model)).size).toBeGreaterThan(4);
  expect(new Set(children.map((child) => child.mode))).toEqual(new Set(["ask", "edits", "open"]));
  expect(children.filter((child) => child.isolated).map((child) => child.title)).toEqual([
    "Benchmark the limiter under a 10× burst",
    bump,
  ]);
  expect(sample.titled(bump).summary.branch).toBe("kraka/agent-tokio-bump");
  expect(children.every((child) => (child.brief ?? "").length > child.title.length + 60)).toBe(
    true,
  );
  expect(childOf(session, audit).result).toContain("| `tokio` | 1.44.1 |");
  expect(children.find((child) => child.state === "failed")?.result).toBe(
    "Gemini CLI stopped responding: no output for 120 seconds.",
  );
  expect(openRequests(session).map((request) => [request.from, request.body.kind])).toEqual([
    [suite, "approval"],
    [example, "question"],
  ]);
  expect(parent).toMatchObject({ state: "approval", summary: { openTodos: 2, activeRounds: 1 } });
  expect(sample.titled(say("say.sample.review_the_auth_middleware")).state).toBe("wait");
  expect(sample.rows().filter((row) => row.summary.lineage === "child")).toHaveLength(75);
});

test("a child thread knows the task and the round it came from", () => {
  const sample = world();
  const parent = sample.open(release);
  const [first, second] = parent.state.get().rounds;
  const waiting = childOf(parent, suite);
  const child = sample.work.openThread(waiting.threadId).state.get();
  expect(child.origin).toEqual({
    parentId: sample.titled(release).summary.threadId,
    taskId: waiting.id,
    roundId: second?.id ?? "",
    mode: "ask",
  });
  expect(child.facts?.mode).toBe("ask");
  const prompt = child.messages.find((message) => message.id === child.rounds[0]?.messageId);
  expect([prompt?.author, prompt?.text]).toEqual(["executor", waiting.brief ?? ""]);
  expect(child.rounds.map((round) => round.state)).toEqual(["working"]);
  expect(child.requests.map((request) => [request.threadId, request.state])).toEqual([
    [null, "open"],
  ]);
  const done = childOf(parent, audit);
  const audited = sample.work.openThread(done.threadId).state.get();
  expect(audited.origin).toMatchObject({ taskId: done.id, roundId: first?.id ?? "" });
  expect(audited.rounds.map((round) => round.state)).toEqual(["finished", "finished"]);
  expect(audited.items.filter((item) => item.type === "tool").length).toBeGreaterThan(2);
  const follow = audited.messages.find((message) => message.id === audited.rounds[1]?.messageId);
  expect(follow?.author).toBe("person");
  const returned = parent.state
    .get()
    .messages.filter((message) => message.roundId === first?.id && message.text === done.result);
  expect(returned.map((message) => message.author)).toEqual(["executor"]);
  expect(sample.open(release).state.get().origin).toBeNull();
  const queued = sample.work.openThread(childOf(parent, docs).threadId).state.get();
  expect(queued.rounds.map((round) => round.state)).toEqual(["queued"]);
});

test("approving a child's request from the parent continues the child", async () => {
  const sample = world();
  const parent = sample.open(release);
  const child = sample.work.openThread(childOf(parent, suite).threadId);
  const request = openRequests(parent).find((held) => held.body.kind === "approval");
  expect(request?.threadId).toBe(childOf(parent, suite).threadId);
  expect(openRequests(child).map((held) => held.id)).toEqual([request?.id ?? ""]);
  await parent.decide(request?.id ?? "", once);
  const answered = child.state.get().requests.find((held) => held.id === request?.id);
  expect([answered?.state, answered?.reply]).toEqual([
    "answered",
    { kind: "approval", decision: "allow", scope: "once" },
  ]);
  expect(child.state.get().rounds.map((round) => round.state)).toEqual(["working"]);
  expect([childOf(parent, suite).state, childOf(parent, suite).activity]).toEqual([
    "working",
    "working",
  ]);
  expect(openRequests(parent).map((held) => held.from)).toEqual([example]);
  expect(sample.titled(release)).toMatchObject({ state: "answer", summary: { openTodos: 1 } });
  sample.flush();
  expect(child.state.get().rounds.map((round) => round.state)).toEqual(["finished"]);
  const settled = childOf(parent, suite);
  expect([settled.state, settled.activity]).toEqual(["completed", "idle"]);
  expect(settled.result).toContain("All 4 limiter tests pass");
  expect(settled.endedAt).not.toBeNull();
  expect(
    parent.state
      .get()
      .messages.filter((message) => message.text === settled.result)
      .map((message) => [message.author, message.roundId]),
  ).toEqual([["executor", settled.roundId]]);
  expect(childOf(parent, docs).state).toBe("completed");
  expect(parent.state.get().rounds.at(-1)?.state).toBe("working");
});

test("an answer given inside a grandchild settles the request on every ancestor", async () => {
  const sample = world();
  const parent = sample.open(release);
  const middle = sample.open(notes);
  const leaf = sample.open(example);
  const [question] = openRequests(leaf);
  expect(openRequests(middle).map((held) => [held.id, held.threadId])).toEqual([
    [question?.id ?? "", sample.titled(example).summary.threadId],
  ]);
  expect(openRequests(parent).some((held) => held.id === question?.id)).toBe(true);
  expect(childOf(middle, example)).toMatchObject({ state: "waiting", activity: "waiting" });
  await leaf.answer(question?.id ?? "", [{ key: "burst", answer: "Twice the rate" }]);
  expect(openRequests(middle)).toHaveLength(0);
  expect(openRequests(parent).map((held) => held.from)).toEqual([suite]);
  expect(childOf(middle, example).state).toBe("working");
  sample.flush();
  expect(childOf(middle, example).state).toBe("completed");
  expect(middle.state.get().rounds.map((round) => round.state)).toEqual(["finished"]);
  const returned = childOf(parent, notes);
  expect(returned.state).toBe("completed");
  expect(returned.result).toContain("docs/migrating-to-2.9.md");
  expect(parent.state.get().messages.some((message) => message.text === returned.result)).toBe(
    true,
  );
});

test("a question of a grandchild can be answered from the top parent", async () => {
  const sample = world();
  const parent = sample.open(release);
  const leaf = sample.open(example);
  const question = openRequests(parent).find((held) => held.body.kind === "question");
  await parent.answer(question?.id ?? "", [{ key: "burst", answer: "Same as the rate" }]);
  expect(leaf.state.get().requests.map((held) => [held.state, held.reply])).toEqual([
    ["answered", { kind: "question", answers: [{ key: "burst", answer: "Same as the rate" }] }],
  ]);
  expect(openRequests(parent).map((held) => held.from)).toEqual([suite]);
});

test("cancelling one child stops it and everything it delegated", async () => {
  const sample = world();
  const parent = sample.open(release);
  const middle = sample.open(notes);
  const leaf = sample.open(example);
  await parent.cancelChild(childOf(parent, notes).id);
  expect(childOf(parent, notes)).toMatchObject({ state: "cancelled", activity: "idle" });
  expect(childOf(parent, notes).endedAt).not.toBeNull();
  expect(middle.state.get().rounds.map((round) => round.state)).toEqual(["stopped"]);
  expect(childOf(middle, example).state).toBe("cancelled");
  expect(leaf.state.get().rounds.map((round) => round.state)).toEqual(["stopped"]);
  expect(leaf.state.get().requests.map((held) => held.state)).toEqual(["expired"]);
  expect(openRequests(parent).map((held) => held.from)).toEqual([suite]);
  expect(childOf(parent, docs).state).toBe("working");
  expect(childOf(parent, bump).state).toBe("working");
  expect(parent.state.get().rounds.at(-1)?.state).toBe("working");
  expect(sample.titled(release)).toMatchObject({ state: "approval", summary: { openTodos: 1 } });
  expect(await refusal(parent.cancelChild("task_unknown"))).toBe("err.conv.not_found");
  expect(await refusal(middle.cancelChild(childOf(parent, bump).id))).toBe("err.conv.not_found");
});

test("stopping all children counts them and leaves the parent's round running", async () => {
  const sample = world();
  const parent = sample.open(release);
  const leaf = sample.open(example);
  expect(await parent.stopChildren()).toBe(4);
  expect(parent.state.get().children.map((child) => child.state)).toEqual([
    "completed",
    "failed",
    "cancelled",
    "cancelled",
    "cancelled",
    "cancelled",
    "cancelled",
  ]);
  expect(leaf.state.get().rounds.map((round) => round.state)).toEqual(["stopped"]);
  expect(openRequests(parent)).toHaveLength(0);
  expect(parent.state.get().rounds.at(-1)?.state).toBe("working");
  expect(sample.titled(release)).toMatchObject({ state: "work", summary: { openTodos: 0 } });
  expect(await parent.stopChildren()).toBe(0);
  sample.flush();
  expect(parent.state.get().rounds.at(-1)?.state).toBe("finished");
  expect(sample.titled(release).state).toBe("check");
});

test("a follow-up inside a completed child shows as activity, not as a new task state", async () => {
  const sample = world();
  const parent = sample.open(release);
  const child = sample.open(audit);
  const before = childOf(parent, audit);
  const messages = parent.state.get().messages.length;
  expect([before.state, before.activity]).toEqual(["completed", "idle"]);
  await child.send(inputOf("Does the same advisory affect the admin events stream?"));
  expect(child.state.get().rounds.map((round) => round.state)).toEqual([
    "finished",
    "finished",
    "working",
  ]);
  expect([childOf(parent, audit).state, childOf(parent, audit).activity]).toEqual([
    "completed",
    "working",
  ]);
  sample.flush();
  const after = childOf(parent, audit);
  expect([after.state, after.activity, after.result, after.endedAt]).toEqual([
    "completed",
    "idle",
    before.result,
    before.endedAt,
  ]);
  expect(parent.state.get().messages).toHaveLength(messages);
});

test("a child stopped from inside on its first round is cancelled for the parent", async () => {
  const sample = world();
  const parent = sample.open(release);
  const child = sample.open(bump);
  await child.stop();
  expect(child.state.get().rounds.map((round) => round.state)).toEqual(["stopping"]);
  sample.flush();
  expect(child.state.get().rounds.map((round) => round.state)).toEqual(["stopped"]);
  expect(childOf(parent, bump)).toMatchObject({ state: "cancelled", activity: "idle" });
  expect(childOf(parent, bump).result).toBeNull();
  expect(childOf(parent, docs).state).toBe("completed");
  await child.send(inputOf("Try again, but keep the old feature set"));
  expect([childOf(parent, bump).state, childOf(parent, bump).activity]).toEqual([
    "cancelled",
    "working",
  ]);
});

test("stopping the parent's round cancels the children it was waiting for", async () => {
  const sample = world();
  const parent = sample.open(release);
  const leaf = sample.open(example);
  await parent.stop();
  sample.flush();
  expect(parent.state.get().rounds.map((round) => round.state)).toEqual(["finished", "stopped"]);
  expect(parent.state.get().children.map((child) => child.state)).toEqual([
    "completed",
    "failed",
    "cancelled",
    "cancelled",
    "cancelled",
    "cancelled",
    "cancelled",
  ]);
  expect(leaf.state.get().rounds.map((round) => round.state)).toEqual(["stopped"]);
  expect(sample.titled(release)).toMatchObject({ state: "ready", summary: { openTodos: 0 } });
});

test("a working child plays when opened, returns its result and frees the queued one", () => {
  const sample = world();
  const title = say("say.sample.review_the_auth_middleware");
  const parent = sample.open(title);
  const working = childOf(parent, say("say.sample.child_review"));
  const queued = childOf(parent, say("say.sample.child_tests"));
  expect([working.state, queued.state, queued.startedAt]).toEqual(["working", "queued", null]);
  sample.flush();
  expect(sample.titled(title).state).toBe("wait");
  const child = sample.work.openThread(working.threadId);
  sample.flush();
  expect(child.state.get().rounds.map((round) => round.state)).toEqual(["finished"]);
  expect(sample.rows().find((row) => row.summary.threadId === working.threadId)?.state).toBe(
    "ready",
  );
  const children = parent.state.get().children;
  expect(children.map((held) => held.state)).toEqual(["completed", "completed"]);
  expect(children.every((held) => held.startedAt !== null && held.endedAt !== null)).toBe(true);
  const results = children.map((held) => held.result);
  const texts = parent.state.get().messages.map((message) => message.text);
  expect(results.every((result) => result !== null && texts.includes(result))).toBe(true);
  expect(parent.state.get().rounds.at(-1)?.state).toBe("finished");
  expect(sample.titled(title).state).toBe("check");
});

test("a denied approval ends the child's round without running the command", async () => {
  const sample = world();
  const parent = sample.open(release);
  const child = sample.open(suite);
  const [request] = openRequests(child);
  await parent.decide(request?.id ?? "", { key: "once", decision: "deny", scope: "once" });
  sample.flush();
  const command = child.state
    .get()
    .items.find((item) => item.type === "tool" && item.kind === "command");
  expect(command).toMatchObject({ status: "failed" });
  expect(child.state.get().rounds.map((round) => round.state)).toEqual(["finished"]);
  expect(childOf(parent, suite).state).toBe("completed");
  expect(childOf(parent, suite).result).toContain("not approved");
});

test("renaming and removing a child thread show on its parent", async () => {
  const sample = world();
  const parent = sample.open(release);
  const middle = sample.titled(notes).summary;
  await sample.threads.rename(sample.titled(suite).summary, "Limiter suite");
  expect(parent.state.get().children.map((child) => child.title)).toContain("Limiter suite");
  expect(openRequests(parent).map((request) => request.from)).toEqual(["Limiter suite", example]);
  await sample.threads.remove(middle);
  expect(parent.state.get().children.map((child) => child.title)).not.toContain(notes);
  expect(sample.rows().some((row) => row.summary.title === example)).toBe(false);
  expect(openRequests(parent).map((request) => request.from)).toEqual(["Limiter suite"]);
  expect(sample.work.openThread(middle.threadId).state.get().rounds).toHaveLength(0);
  expect(await refusal(parent.cancelChild(`${middle.threadId}-task`))).toBe("err.conv.not_found");
  await sample.threads.remove(sample.titled(release).summary);
  expect(sample.rows().some((row) => row.summary.title === bump)).toBe(false);
  expect(sample.threads.state.get().counts.active).toBe(17);
});

import { expect, test } from "bun:test";
import { Refusal } from "@kraka/interface-core";
import { ProjectIdSchema, ThreadIdSchema } from "@kraka/protocol";
import * as v from "valibot";
import { liveWork } from "../src/platform/live/live-platform";
import { threadList } from "../src/platform/live/live-list";
import { LinkDouble, listCounts, listThread } from "./link-double";
import {
  childChange,
  messageChange,
  phases,
  roundChange,
  threadChange,
  threadId,
  todoChange,
  toolChange,
} from "./thread-changes";

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

async function refusedWithin(name: string, call: () => Promise<unknown>): Promise<string> {
  let promise: Promise<unknown>;
  try {
    promise = call();
  } catch (error) {
    throw Error(`${name} threw synchronously: ${String(error)}`);
  }
  const outcome = await Promise.race([
    promise.then(
      () => ({ kind: "resolved" as const }),
      (error: unknown) => ({ kind: "rejected" as const, error }),
    ),
    new Promise<{ readonly kind: "hung" }>((resolve) => {
      setTimeout(() => resolve({ kind: "hung" }), 2_000);
    }),
  ]);
  if (outcome.kind !== "rejected") throw Error(`${name} ${outcome.kind} instead of refusing`);
  if (!(outcome.error instanceof Refusal))
    throw Error(`${name} rejected with ${String(outcome.error)} instead of a refusal`);
  return outcome.error.key;
}

const notFound = { kind: "notFound" } as const;

test("every thread session member maps a rejected receipt to a refusal without hanging", async () => {
  const link = new LinkDouble();
  link.connect({ minor: 12 });
  link.fallback = notFound;
  const { work } = liveWork(link);
  await link
    .thread(v.parse(ThreadIdSchema, threadId))
    .install([
      threadChange(1, { directory: { kind: "projectRoot", directoryId: "dir", generation: "1" } }),
      messageChange("r1-prompt", "r1", "person", "First", 900),
      roundChange("r1", 1, phases.finished()),
      messageChange("r2-prompt", "r2", "person", "Second", 950),
      roundChange("r2", 2, phases.working()),
      messageChange("r3-prompt", "r3", "person", "Third", 990),
      roundChange("r3", 3, phases.filed()),
      toolChange("tool-1", "r2", "call-1", 2_000),
      todoChange("ask-approval", "r2", "approval"),
      todoChange("ask-question", "r2", "question"),
      todoChange("ask-secret", "r2", "secret"),
      childChange("task-1", "child-1", { kind: "working" }),
    ]);
  const session = work.openThread(threadId);
  const stop = session.state.subscribe(() => undefined);
  await tick();
  const keys: Record<string, string> = {};
  const calls: Record<string, () => Promise<unknown>> = {
    send: () => session.send({ text: "Hi", mentions: [], attachments: [] }),
    stop: () => session.stop(),
    forceStop: () => session.forceStop(),
    decide: () => session.decide("ask-approval", { key: "once", decision: "allow", scope: "once" }),
    answer: () => session.answer("ask-question", [{ key: "pick", answer: "a" }]),
    readReply: () => session.readReply("missing"),
    submitSecret: () => session.submitSecret("ask-secret", "x"),
    sendQueuedNow: () => session.sendQueuedNow("r3"),
    editQueued: () => session.editQueued("r3", "Third, edited"),
    cancelQueued: () => session.cancelQueued("r3"),
    reorderQueue: () => session.reorderQueue(["r3"]),
    releaseQueue: () => session.releaseQueue(),
    revertDialogue: () => session.revert("r1", "dialogue"),
    revertBoth: () => session.revert("r1", "both"),
    fork: () => session.fork("r1"),
    toolDetail: () => session.toolDetail("tool-1"),
    cancelChild: () => session.cancelChild("task-1"),
    stopChildren: () => session.stopChildren(),
    retry: () => session.retry("r1"),
    compact: () => session.compact(null),
    previewSwitch: () =>
      session.previewSwitch({ instanceId: "codex", model: { id: "gpt-5", options: {} } }),
    switchSession: () => session.switchSession("00000000-0000-4000-8000-000000000001"),
    clear: () => session.clear(),
    markReviewed: () => session.markReviewed(),
    takeReturned: () => session.takeReturned("missing"),
    changes: () => session.changes({ kind: "workingTree" }),
    branches: () => session.branches(),
    createBranch: () => session.createBranch("feature"),
    checkoutBranch: () => session.checkoutBranch("main"),
    pullBranch: () => session.pullBranch(),
    publish: () => session.publish({ paths: ["a"], message: "m", push: false, pull: null }),
    linkPull: () => session.linkPull("1"),
    unlinkPull: () => session.unlinkPull(1),
    watchPull: () => session.watchPull(1, true),
    checkLog: () => session.checkLog(1, "check"),
    setMode: () => session.setMode("edits"),
  };
  for (const [name, call] of Object.entries(calls)) keys[name] = await refusedWithin(name, call);
  expect(keys.decide).toBe("local.client.scope_removed");
  expect(keys.answer).toBe("local.client.scope_removed");
  expect(keys.cancelQueued).toBe("local.client.scope_removed");
  expect(keys.fork).toBe("local.client.scope_removed");
  expect(keys.clear).toBe("local.client.scope_removed");
  expect(keys.compact).toBe("local.client.scope_removed");
  expect(keys.setMode).toBe("err.proto.version_unsupported");
  expect(Object.keys(keys)).toHaveLength(Object.keys(calls).length);
  stop();
  session.close();
  expect(link.held.watches).toBe(0);
});

test("every work and list member maps a rejected receipt to a refusal without hanging", async () => {
  const link = new LinkDouble();
  link.fallback = notFound;
  const project = v.parse(ProjectIdSchema, "project");
  const { work } = liveWork(link);
  const list = threadList(link);
  link.connect({ minor: 12, project });
  await link.list(project).install([...listThread("thread-a", "A"), listCounts(1)]);
  await tick();
  const row = list.state.get().rows[0]?.summary;
  if (row === undefined) throw Error("No listed thread");
  const listed = { ...row, threadVersion: "1" };
  const calls: Record<string, () => Promise<unknown>> = {
    refreshQuota: () => work.refreshQuota("codex"),
    usageHistory: () => work.usageHistory("day"),
    startThread: () =>
      work.startThread({
        projectId: "project",
        checkout: "current",
        base: null,
        executor: { instanceId: "codex", model: { id: "gpt-5", options: {} } },
        mode: "ask",
        input: { text: "Hi", mentions: [], attachments: [] },
      }),
    addProject: () => work.projects.add("/srv/elsewhere", false),
    openScratch: () => work.openScratch(),
    projectBranches: () => work.projectBranches("project"),
    listFiles: () => work.listFiles({ projectId: "project", worktreeId: null }, ""),
    searchFiles: () => work.searchFiles({ projectId: "project", worktreeId: null }, "amb"),
    change: () => list.change(listed, { kind: "archive" }),
    rename: () => list.rename(listed, "Renamed"),
    remove: () => list.remove(listed),
    readArchived: () => list.readArchived(),
    search: () => list.search("a"),
  };
  const keys: Record<string, string> = {};
  for (const [name, call] of Object.entries(calls)) keys[name] = await refusedWithin(name, call);
  expect(keys.change).toBe("local.client.scope_removed");
  expect(keys.rename).toBe("local.client.scope_removed");
  expect(keys.remove).toBe("local.client.scope_removed");
  expect(Object.keys(keys)).toHaveLength(Object.keys(calls).length);
});

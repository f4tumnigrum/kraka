// Live cases 3; required groups ["1.", "2.", "3."]
// Live junit claude-workflow-stop.xml
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import {
  CAPABILITY_IDS,
  CommandIdSchema,
  type AttemptId,
  type ThreadId,
  type WorkflowActivityResult,
} from "@kraka/protocol";
import { buildClaudePeer, openClaudeWorkflow } from "../fixtures/claude-workflow-daemon";
import { claudeWorkflowIds as ids } from "../fixtures/claude-workflow-peer";
import { removeFixtureState } from "../fixtures/replay-process";

let root: string, peer: string;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "kraka-s44-peer-"));
  peer = await buildClaudePeer(root);
}, 120000);
afterAll(async () => {
  if (root) await removeFixtureState(root);
}, 60000);

type Fixture = Awaited<ReturnType<typeof openClaudeWorkflow>>;
const command = () => v.parse(CommandIdSchema, crypto.randomUUID());
async function start(f: Fixture, text: string) {
  const refreshed = await f.rpc(
    0,
    "executor.refresh",
    { projectId: f.projectId, instanceId: f.instanceId },
    "executorRefreshed",
  );
  const started = await f.rpc(
    0,
    "thread.start",
    {
      projectId: f.projectId,
      instanceId: f.instanceId,
      worktreeId: null,
      requestedMode: "ask",
      content: { text, references: [], attachments: [] },
    },
    "threadStarted",
  );
  await f.follow(0, started.threadId);
  await f.follow(1, started.threadId);
  return { refreshed, ...started };
}
/** A thread whose parent round is working with both coordinators, the members and the subtask reported. */
async function running(f: Fixture) {
  const t = await start(f, "Run the release workflows");
  const { phase } = await f.round(0, t.roundId, "working");
  const session = phase.root.sessionId;
  await f.control.waitFor("ready", session, t.messageId);
  const reported = await f.workflows(
    0,
    t.threadId,
    t.attemptId,
    (a) =>
      a.workflows.length === 2 &&
      a.nativeTasks.length === 1 &&
      a.workflows.some((w) => w.members.some((m) => m.state === "completed")),
  );
  return { ...t, session, reported };
}
const target = (t: { threadId: ThreadId; attemptId: AttemptId }, w: { id: string; run: string }) => ({
  threadId: t.threadId,
  attemptId: t.attemptId,
  coordinatorId: w.id,
  expectedRun: w.run,
});
const coordinator = (activity: WorkflowActivityResult, id: string) => {
  const found = activity.workflows.find((w) => w.coordinatorId === id);
  if (!found) throw Error("Missing coordinator " + id);
  return found;
};

test("1. The owner stops one named run (S-THREAD-037)", async () => {
  const f = await openClaudeWorkflow(peer, "workflow");
  let session = "";
  try {
    const t = await running(f);
    session = t.session;
    // The daemon publishes all 46 rows of this instance, with a reason for each unavailable one.
    const matrix = t.refreshed.snapshot?.matrix;
    if (!matrix) throw Error("Missing capability snapshot");
    expect(Object.keys(matrix)).toEqual([...CAPABILITY_IDS]);
    for (const key of ["reportChildWork", "stopRound", "compactContext", "clearSession"] as const)
      expect(matrix[key]).toEqual({ kind: "native" });
    expect(
      CAPABILITY_IDS.every((key) => matrix[key].kind === "native" || matrix[key].reason.length > 20),
    ).toBe(true);
    // Coordinators and the ordinary native subtask are read separately.
    expect(t.reported.workflows).toMatchObject([
      {
        coordinatorId: ids.first.id,
        run: ids.first.run,
        name: ids.name,
        state: "running",
        stop: null,
        members: [
          { memberId: ids.activeMember.id, state: "active" },
          { memberId: ids.finishedMember.id, state: "completed" },
        ],
      },
      { coordinatorId: ids.sibling.id, run: ids.sibling.run, name: ids.name, state: "running" },
    ]);
    expect(t.reported.nativeTasks).toMatchObject([
      { taskId: ids.subtask.id, run: ids.subtask.run, state: "active" },
    ]);
    // Neither a wrong run nor the ordinary subtask is a workflow stop target.
    for (const wrong of [
      { ...target(t, ids.first), expectedRun: ids.sibling.run },
      target(t, ids.subtask),
    ])
      expect(await f.receipt(0, "thread.stopWorkflow", wrong)).toMatchObject({
        kind: "rejected",
        failure: { kind: "notFound" },
      });
    const stopId = command();
    const stop = await f.rpc(0, "thread.stopWorkflow", target(t, ids.first), "workflowStop", stopId);
    expect(stop.workflow).toMatchObject({
      coordinatorId: ids.first.id,
      state: "running",
      stop: { commandId: stopId, delivery: { kind: "requested" } },
    });
    await f.control.waitFor("stopReceived", session, ids.first.id);
    // The CLI holds its notification. Another client reads the request beside a run still running.
    const requested = await f.workflows(
      1,
      t.threadId,
      t.attemptId,
      (a) => coordinator(a, ids.first.id).stop?.delivery.kind === "accepted",
    );
    expect(coordinator(requested, ids.first.id)).toMatchObject({
      state: "running",
      members: [{ state: "active" }, { state: "completed" }],
    });
    // The same command returns its receipt. A second command for the run sends nothing more.
    expect(
      (await f.rpc(0, "thread.stopWorkflow", target(t, ids.first), "workflowStop", stopId)).workflow,
    ).toEqual(stop.workflow);
    expect(
      (await f.rpc(1, "thread.stopWorkflow", target(t, ids.first), "workflowStop")).workflow.stop,
    ).toMatchObject({ commandId: stopId, delivery: { kind: "accepted" } });
    f.control.command(session, "stopped", { taskId: ids.first.id });
    const stopped = await f.workflows(0, t.threadId, t.attemptId, (a) =>
      coordinator(a, ids.first.id).members.some((m) => m.state === "stopped"),
    );
    expect(coordinator(stopped, ids.first.id)).toMatchObject({
      state: "stopped",
      members: [
        { memberId: ids.activeMember.id, state: "stopped" },
        { memberId: ids.finishedMember.id, state: "completed" },
      ],
    });
    expect(coordinator(stopped, ids.sibling.id)).toMatchObject({ state: "running", stop: null });
    expect(stopped.nativeTasks).toMatchObject([{ taskId: ids.subtask.id, state: "active" }]);
    // The same parent round goes on to its next reply and its own end.
    f.control.command(session, "text");
    await f.control.waitFor("text", session, t.messageId);
    expect(String((await f.round(0, t.roundId, "working")).phase.root.id)).toBe(t.messageId);
    f.control.command(session, "finish");
    await f.round(0, t.roundId, "finished");
    expect(await f.receipt(0, "thread.stopWorkflow", target(t, ids.sibling))).toMatchObject({
      kind: "rejected",
      failure: { kind: "expired" },
    });
  } finally {
    await f.close();
  }
  expect(f.control.countFor("stopReceived", session)).toBe(1);
  expect(f.control.countFor("interrupt", session)).toBe(0);
}, 90000);

test("2. The current executor can stop its workflow", async () => {
  const f = await openClaudeWorkflow(peer, "workflow");
  let session = "";
  try {
    const t = await running(f);
    session = t.session;
    /** The CLI calls the provided tool and reports the environment's signed receipt. */
    const call = async (payload: object, commandId = command()) => {
      f.control.command(session, "callTool", {
        name: "stopWorkflow",
        arguments: { commandId, payload },
      });
      return (await f.control.waitFor("toolResult", session, commandId)).detail;
    };
    // Another thread or another attempt is outside this grant. Neither reaches the CLI.
    expect(await call({ ...target(t, ids.first), threadId: crypto.randomUUID() })).toMatchObject({
      kind: "rejected",
      failure: { kind: "notFound" },
    });
    expect(await call({ ...target(t, ids.first), attemptId: crypto.randomUUID() })).toMatchObject({
      kind: "rejected",
      failure: { kind: "notFound" },
    });
    expect(f.control.countFor("stopReceived", session)).toBe(0);
    const stopId = command(),
      receipt = await call(target(t, ids.first), stopId);
    expect(receipt).toMatchObject({
      kind: "accepted",
      commandId: stopId,
      result: {
        kind: "workflowStop",
        workflow: {
          coordinatorId: ids.first.id,
          run: ids.first.run,
          state: "running",
          stop: { commandId: stopId, delivery: { kind: "requested" } },
        },
      },
    });
    expect((await f.control.waitFor("stopReceived", session, ids.first.id)).detail).toEqual({
      run: ids.first.run,
    });
    // The same command reads back its first receipt.
    expect(await call(target(t, ids.first), stopId)).toEqual(receipt);
    f.control.command(session, "stopped", { taskId: ids.first.id });
    const stopped = await f.workflows(0, t.threadId, t.attemptId, (a) =>
      coordinator(a, ids.first.id).members.some((m) => m.state === "stopped"),
    );
    expect(coordinator(stopped, ids.first.id)).toMatchObject({
      state: "stopped",
      stop: { commandId: stopId, delivery: { kind: "accepted" } },
    });
    // The sibling finishes by itself while its stop is in flight. Its first outcome stands.
    expect(await call(target(t, ids.sibling))).toMatchObject({ kind: "accepted" });
    await f.control.waitFor("stopReceived", session, ids.sibling.id);
    f.control.command(session, "completed", { taskId: ids.sibling.id });
    f.control.command(session, "stopped", { taskId: ids.sibling.id });
    f.control.command(session, "text");
    await f.control.waitFor("text", session, t.messageId);
    const raced = await f.workflows(
      1,
      t.threadId,
      t.attemptId,
      (a) =>
        coordinator(a, ids.sibling.id).state !== "running" &&
        coordinator(a, ids.sibling.id).stop?.delivery.kind === "accepted",
    );
    expect(coordinator(raced, ids.sibling.id)).toMatchObject({ state: "completed", members: [] });
    expect(f.control.countFor("stopReceived", session)).toBe(2);
    // The instance is reconfigured, so the grant no longer matches its attempt.
    f.store.db.run(
      "UPDATE executor_registrations SET data=json_set(data,'$.version','2') WHERE id=?",
      [f.instanceId],
    );
    expect(await call(target(t, ids.first))).toMatchObject({
      kind: "rejected",
      failure: { kind: "expired" },
    });
    expect((await f.round(0, t.roundId, "working")).round.attempt.attemptId).toBe(t.attemptId);
    f.control.command(session, "finish");
    await f.round(0, t.roundId, "finished");
  } finally {
    await f.close();
  }
  // One native stop for each selected run, and none for the parent round.
  expect(f.control.count("stopReceived", session, ids.first.id)).toBe(1);
  expect(f.control.count("stopReceived", session, ids.sibling.id)).toBe(1);
  expect(f.control.countFor("interrupt", session)).toBe(0);
}, 90000);

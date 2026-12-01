// Live cases 3; exact names [
//   "1. The owner stops one named run (S-THREAD-037)",
//   "2. The current executor can stop its workflow",
//   "3. SDK history and context changes"
// ]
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
import { buildClaudePeer, openClaudeWorkflow } from "../fixtures/claude/claude-workflow-daemon";
import { claudeWorkflowIds as ids } from "@kraka/adapter-claude-code/testing";
import { removeFixtureState } from "../fixtures/shared/replay-process";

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
const target = (
  t: { threadId: ThreadId; attemptId: AttemptId },
  w: { id: string; run: string },
) => ({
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
      CAPABILITY_IDS.every(
        (key) => matrix[key].kind === "native" || matrix[key].reason.length > 20,
      ),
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
    const stop = await f.rpc(
      0,
      "thread.stopWorkflow",
      target(t, ids.first),
      "workflowStop",
      stopId,
    );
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
      (await f.rpc(0, "thread.stopWorkflow", target(t, ids.first), "workflowStop", stopId))
        .workflow,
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
    // The stop's own receipt and the run's notification are committed in either order.
    const stopped = await f.workflows(
      0,
      t.threadId,
      t.attemptId,
      (a) =>
        coordinator(a, ids.first.id).members.some((m) => m.state === "stopped") &&
        coordinator(a, ids.first.id).stop?.delivery.kind === "accepted",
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

test("3. SDK history and context changes", async () => {
  const f = await openClaudeWorkflow(peer, "history");
  let session = "";
  try {
    const send = (threadId: ThreadId, text: string) =>
      f.rpc(
        0,
        "input.send",
        { threadId, content: { text, references: [], attachments: [] } },
        "inputScheduled",
      );
    /** The sessions the SDK lists for this project under the instance's own account. */
    const saved = async (index: 0 | 1) => {
      const { listing } = await f.rpc(
        index,
        "executor.listNativeSessions",
        { projectId: f.projectId, instanceId: f.instanceId, cursor: null },
        "nativeSessionsListed",
      );
      if (listing.kind !== "available") throw Error(JSON.stringify(listing));
      return listing.sessions.map((row) => String(row.source.nativeSessionId)).sort();
    };
    const first = await start(f, "Draft the notes"),
      one = await f.round(0, first.roundId, "finished");
    session = one.phase.root.sessionId;
    const second = await send(first.threadId, "Shorten them"),
      two = await f.round(0, second.roundId, "finished");
    // The second round continued the saved conversation in a new CLI process.
    expect(two.phase.root.sessionId).toBe(one.phase.root.sessionId);
    expect(await saved(0)).toEqual([session]);

    // Fork at the first round. The branch has its own ID, and both histories are listed while idle.
    const { fork } = await f.rpc(
      0,
      "thread.fork",
      { sourceThreadId: first.threadId, sourceRoundId: first.roundId },
      "threadForked",
    );
    await f.follow(0, fork.targetThreadId);
    const branched = await send(fork.targetThreadId, "Take another direction");
    expect(branched.roundId).toBe(fork.firstRoundId);
    const branch = (await f.round(0, branched.roundId, "finished")).phase.root.sessionId;
    expect(branch).not.toBe(one.phase.root.sessionId);
    expect(await saved(1)).toEqual([session, String(branch)].sort());
    expect(
      (
        await f.rpc(
          0,
          "thread.readRelationships",
          { threadId: fork.targetThreadId },
          "threadRelationships",
        )
      ).fork?.state,
    ).toBe("consumed");

    // Rewind the dialogue to the end of the first round. The files have a result of their own.
    const rewindId = command(),
      checkout = f.threads(0).find((thread) => thread.id === first.threadId)?.directory;
    if (!checkout) throw Error("Missing thread checkout");
    await f.rpc(
      0,
      "checkpoint.rollbackDialogue",
      {
        threadId: first.threadId,
        directoryId: checkout.directoryId,
        generation: checkout.generation,
        roundId: first.roundId,
        attemptId: first.attemptId,
        captureId: one.phase.captureId,
        boundary: "after",
      },
      "checkpointRollback",
      rewindId,
    );
    await f.rollback(0, rewindId, (p) => p.dialogue.kind === "succeeded");
    const part = (name: "dialogue" | "files") =>
      f.rpc(
        1,
        "checkpoint.readRollbackPart",
        { threadId: first.threadId, operationId: rewindId, part: name },
        "checkpointRollback",
      );
    expect((await part("dialogue")).progress.dialogue).toMatchObject({ kind: "succeeded" });
    expect((await part("files")).progress.files).toEqual({ kind: "notRequested" });
    // One CLI start named the entry the conversation was cut back to.
    await f.control.where(
      "boot",
      session,
      (boot) => !!boot && typeof boot === "object" && "resumeAt" in boot && boot.resumeAt !== null,
    );
    expect(
      f.control
        .details("boot", session)
        .filter((boot) => !Bun.deepEquals(boot, { resume: session, resumeAt: null })),
    ).toEqual([
      { resume: null, resumeAt: null },
      { resume: session, resumeAt: expect.any(String) },
    ]);

    // Compact during a working round: accepted, then unknown, then settled by its own boundary.
    const third = await send(first.threadId, "[hold] summarize the work");
    await f.round(0, third.roundId, "working");
    await f.control.waitFor("ready", session, third.messageId);
    // A message sent into the working round reaches the CLI as an insertion.
    expect(
      await f.receipt(0, "input.steer", {
        threadId: first.threadId,
        attemptId: third.attemptId,
        mode: "insertCurrent",
        content: { text: "Mention the tests", references: [], attachments: [] },
      }),
    ).toMatchObject({ kind: "accepted" });
    expect((await f.control.until("steer", session)).detail).toMatchObject({ priority: "next" });
    const compact = await f.rpc(
      0,
      "thread.compact",
      { threadId: first.threadId, instructions: null },
      "contextOperation",
    );
    expect(compact.operation).toMatchObject({
      action: "compact",
      version: "1",
      state: { kind: "accepted" },
    });
    const compactId = compact.operation.deliveryId,
      acceptedAt = compact.operation.state.acceptedAt;
    expect((await f.control.until("compact", session)).detail).toEqual({ text: "/compact" });
    f.control.command(session, "commandResult", { action: "compact" });
    expect(
      await f.operation(1, compactId, (op) => op.state.kind === "unknown", "compact unknown"),
    ).toMatchObject({ version: "2", state: { kind: "unknown", acceptedAt } });
    // An automatic boundary leaves it unknown. The linked manual one settles it, once.
    f.control.command(session, "boundary", { trigger: "auto", key: "auto" });
    f.control.command(session, "boundary", { trigger: "manual" });
    const settled = {
      action: "compact",
      deliveryId: compactId,
      version: "3",
      state: { kind: "completed", acceptedAt, summary: null, firstKeptEntryId: null },
    };
    expect(
      await f.operation(0, compactId, (op) => op.state.kind === "completed", "compact completed"),
    ).toMatchObject(settled);
    f.control.command(session, "boundary", { trigger: "manual" });
    await f.control.until("boundary", session, f.control.length);
    f.control.command(session, "finish");
    await f.round(0, third.roundId, "finished");
    expect(
      await f.operation(1, compactId, (op) => op.state.kind === "completed", "compact repeat"),
    ).toMatchObject(settled);
    expect(f.control.countFor("compact", session)).toBe(1);
    // Each finished round left its token counters, and the session its dollar estimate.
    const usage = await f.rpc(1, "thread.readUsage", { threadId: first.threadId }, "threadUsage");
    expect(usage.buckets).toContainEqual(
      expect.objectContaining({
        scope: { kind: "round", roundId: third.roundId },
        counters: expect.objectContaining({ uncachedInput: 114, output: 19, cacheRead: 7 }),
      }),
    );
    expect(usage.buckets).toContainEqual(
      expect.objectContaining({
        scope: { kind: "session" },
        amount: 0.0004,
        currency: "USD",
        priceSource: "providerEstimated",
      }),
    );

    // Clear: the reset has arrived and the binding write is held. Then the write goes through.
    const held = Promise.withResolvers<void>(),
      reached = Promise.withResolvers<string>();
    f.store.services.context.bindingCommitHeld = async (deliveryId) => {
      reached.resolve(deliveryId);
      await held.promise;
    };
    const clear = await f.rpc(0, "thread.clear", { threadId: first.threadId }, "contextOperation");
    const clearId = clear.operation.deliveryId;
    await f.control.until("clear", session);
    f.control.command(session, "reset");
    const fresh = (await f.control.until("reset", session)).key;
    expect(await reached.promise).toBe(clearId);
    expect(
      await f.operation(1, clearId, (op) => op.version === "1", "clear accepted"),
    ).toMatchObject({ action: "clear", state: { kind: "accepted" } });
    held.resolve();
    // A second client reads the new conversation. The old one is still listed with the branch.
    expect(
      await f.operation(1, clearId, (op) => op.state.kind === "completed", "clear completed"),
    ).toMatchObject({
      version: "2",
      state: {
        kind: "completed",
        nativeSessionId: fresh,
        acceptedAt: clear.operation.state.acceptedAt,
      },
    });
    expect(fresh).not.toBe(session);
    expect(await saved(1)).toEqual([session, String(branch)].sort());
    expect(f.control.countFor("clear", session)).toBe(1);
  } finally {
    f.store.services.context.bindingCommitHeld = null;
    await f.close();
  }
}, 120000);

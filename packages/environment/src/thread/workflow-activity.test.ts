import { expect, test } from "bun:test";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import {
  AttemptIdSchema,
  CommandIdSchema,
  HostInstanceIdSchema,
  NativeRootTurnIdSchema,
  PrincipalIdSchema,
  RoundIdSchema,
  ThreadIdSchema,
} from "@kraka/protocol";
import { removeFixtureState } from "../../../../tools/fixtures/shared/replay-process";
import type { AdapterCallResult } from "../executor/adapter-contract";
import type { LocalActor } from "../store/command-receipts";
import { openStore } from "../store-features/composition";
import type { ChildObservation, WorkflowStopEndpoint } from "./workflow-activity";
import { openWriter } from "../store/writer";

const threadId = v.parse(ThreadIdSchema, "thread-one"),
  attemptId = v.parse(AttemptIdSchema, "attempt-one"),
  roundId = v.parse(RoundIdSchema, "round-one"),
  root = v.parse(NativeRootTurnIdSchema, "root-one"),
  coordinatorId = v.parse(NativeRootTurnIdSchema, "wf-a");
const target = { threadId, attemptId, roundId },
  selected = { threadId, attemptId, coordinatorId, expectedRun: "run-1" };
const command = () => v.parse(CommandIdSchema, crypto.randomUUID());
const child = (
  childId: string,
  state: ChildObservation["state"],
  more: Partial<ChildObservation> = {},
): ChildObservation => ({
  kind: "childChanged",
  attemptId,
  childId: v.parse(NativeRootTurnIdSchema, childId),
  parentId: root,
  origin: "workflow",
  state,
  run: "run-1",
  workflow: { role: "coordinator", name: "release-notes" },
  ...more,
});
const member = (id: string, state: ChildObservation["state"], coordinatorRun = "run-1") =>
  child(id, state, {
    parentId: coordinatorId,
    run: id + "-run",
    workflow: { role: "member", coordinatorRun },
  });

async function open(dir: string) {
  const lock = await openWriter(
    join(dir, "state"),
    v.parse(HostInstanceIdSchema, crypto.randomUUID()),
    performance.now() + 5000,
  );
  if (lock.kind !== "writer") throw Error("Missing writer");
  const store = openStore(lock.lease);
  const actor = (allowed: boolean): LocalActor => ({
    id: v.parse(PrincipalIdSchema, "owner"),
    environmentId: store.writer.environmentId,
    allows: () => allowed,
  });
  return {
    store,
    workflows: store.services.workflows,
    stop: (allowed = true, commandId = command(), to = selected) =>
      store.services.workflows.stop({ actor: actor(allowed), commandId, transaction: store }, to),
    close() {
      store.db.close(true);
      lock.close();
    },
  };
}
function endpoint(reply: () => Promise<AdapterCallResult<unknown>>) {
  const calls: string[] = [];
  const value: WorkflowStopEndpoint = {
    threadId,
    attemptId,
    support: { kind: "native" },
    current: () => true,
    stop(_delivery, id, run) {
      calls.push(id + "/" + run);
      return reply();
    },
  };
  return { value, calls };
}
const first = (f: Awaited<ReturnType<typeof open>>) => {
  const [workflow] = f.workflows.read(threadId, attemptId).workflows;
  if (!workflow) throw Error("Missing coordinator");
  return workflow;
};

test("A coordinator keeps its first outcome and only proven members join it", async () => {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "kraka-workflows-")));
  const f = await open(dir);
  try {
    // A member of an unknown coordinator, or of another run, is left unassigned.
    expect(f.workflows.observe(target, member("m-early", "started"))).toBe("unassigned");
    expect(f.workflows.observe(target, child("wf-a", "started"))).toBe("stored");
    expect(f.workflows.observe(target, child("wf-a", "started"))).toBe("unchanged");
    expect(f.workflows.observe(target, member("m-other", "started", "run-0"))).toBe("unassigned");
    expect(f.workflows.observe(target, child("wf-a", "started", { run: null }))).toBe("unassigned");
    expect(f.workflows.observe(target, member("m-1", "started"))).toBe("stored");
    expect(f.workflows.observe(target, member("m-1", "started"))).toBe("unchanged");
    expect(f.workflows.observe(target, member("m-1", "completed"))).toBe("stored");
    expect(f.workflows.observe(target, member("m-1", "stopped"))).toBe("unchanged");
    const { workflow: _, ...subtask } = child("task-1", "started", { run: "t-run" });
    expect(f.workflows.observe(target, { ...subtask, origin: "nativeTask" })).toBe("stored");
    expect(f.workflows.observe(target, child("wf-a", "completed"))).toBe("stored");
    expect(f.workflows.observe(target, child("wf-a", "stopped"))).toBe("unchanged");
    expect(f.workflows.read(threadId, attemptId)).toMatchObject({
      revision: 5,
      workflows: [
        {
          coordinatorId,
          run: "run-1",
          name: "release-notes",
          state: "completed",
          version: "4",
          stop: null,
          members: [{ memberId: "m-1", run: "m-1-run", state: "completed" }],
        },
      ],
      nativeTasks: [{ taskId: "task-1", run: "t-run", state: "active", version: "1" }],
    });
  } finally {
    f.close();
    await removeFixtureState(dir);
  }
}, 30000);

test("A stop is authorized first, sent once and never changes a member", async () => {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "kraka-workflows-")));
  const f = await open(dir);
  try {
    // Without the right, an unknown target and a known one read the same.
    const denied = { kind: "rejected", failure: { kind: "missingPermission" } };
    expect(f.stop(false)).toMatchObject(denied);
    f.workflows.observe(target, child("wf-a", "started"));
    f.workflows.observe(target, member("m-1", "started"));
    expect(f.stop(false)).toMatchObject(denied);
    expect(f.stop(true, command(), { ...selected, expectedRun: "run-2" })).toMatchObject({
      failure: { kind: "notFound" },
    });
    // The session that reported the run is gone, or cannot stop.
    expect(f.stop()).toMatchObject({ failure: { kind: "expired" } });
    const answer = Promise.withResolvers<AdapterCallResult<unknown>>(),
      live = endpoint(() => answer.promise);
    f.workflows.live.set(attemptId, {
      ...live.value,
      support: { kind: "unsupported", reason: "none" },
    });
    expect(f.stop()).toMatchObject({ failure: { kind: "unsupported" } });
    f.workflows.live.set(attemptId, live.value);
    const id = command(),
      receipt = f.stop(true, id);
    expect(receipt).toMatchObject({
      kind: "accepted",
      result: {
        kind: "workflowStop",
        workflow: { state: "running", stop: { commandId: id, delivery: { kind: "requested" } } },
      },
    });
    expect(f.stop(true, id)).toEqual(receipt);
    // Another command for the same run returns the recorded request and sends nothing.
    expect(f.stop()).toMatchObject({ result: { workflow: { stop: { commandId: id } } } });
    answer.resolve({ kind: "ok", value: null });
    await Promise.all(f.workflows.active);
    expect(live.calls).toEqual(["wf-a/run-1"]);
    expect(first(f)).toMatchObject({
      state: "running",
      stop: { delivery: { kind: "accepted" } },
      members: [{ memberId: "m-1", state: "active" }],
    });
    // Only the run's own notification ends it.
    f.workflows.observe(target, child("wf-a", "stopped"));
    expect(first(f)).toMatchObject({ state: "stopped", members: [{ state: "active" }] });
    expect(f.stop()).toMatchObject({ result: { workflow: { state: "stopped" } } });
    expect(live.calls).toHaveLength(1);
  } finally {
    f.close();
    await removeFixtureState(dir);
  }
}, 30000);

test("A stop without a receipt is unknown, also after a restart", async () => {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "kraka-workflows-")));
  let f = await open(dir);
  try {
    f.workflows.observe(target, child("wf-a", "started"));
    f.workflows.observe(target, child("wf-b", "started", { run: "run-b" }));
    const lost = endpoint(async () => ({
      kind: "rejected",
      reason: "unsafeToRetry",
      message: null,
    }));
    f.workflows.live.set(attemptId, lost.value);
    f.stop();
    await Promise.all(f.workflows.active);
    expect(first(f)).toMatchObject({ state: "running", stop: { delivery: { kind: "unknown" } } });
    // The second run's stop was sent and the writer stops before any reply.
    const silent = endpoint(() => new Promise(() => {}));
    f.workflows.live.set(attemptId, silent.value);
    f.stop(true, command(), {
      ...selected,
      coordinatorId: v.parse(NativeRootTurnIdSchema, "wf-b"),
      expectedRun: "run-b",
    });
    await Promise.resolve();
    f.close();
    f = await open(dir);
    expect(f.workflows.read(threadId, attemptId).workflows).toMatchObject([
      { coordinatorId: "wf-a", state: "running", stop: { delivery: { kind: "unknown" } } },
      { coordinatorId: "wf-b", state: "running", stop: { delivery: { kind: "unknown" } } },
    ]);
    // Recovery sends no second stop, and a new command finds the first request.
    const again = endpoint(async () => ({ kind: "ok", value: null }));
    f.workflows.live.set(attemptId, again.value);
    expect(f.stop()).toMatchObject({
      result: { workflow: { stop: { delivery: { kind: "unknown" } } } },
    });
    expect(again.calls).toEqual([]);
    expect(silent.calls).toEqual(["wf-b/run-b"]);
  } finally {
    f.close();
    await removeFixtureState(dir);
  }
}, 30000);

import { DirectoryRecordSchema, ProjectSchema, ThreadSchema } from "@kraka/protocol";
import { hashId, worktreeName } from "./worktree-storage";
import { WorktreeIdSchema } from "@kraka/protocol";
import { directoryForThread } from "./worktrees";
import { expect, test } from "bun:test";
import * as v from "valibot";
import {
  AttemptIdSchema,
  CommandIdSchema,
  GitObjectIdSchema,
  WorktreeAddressSchema,
  WorktreeGenerationSchema,
  type WorktreeOrigin,
} from "@kraka/protocol";
import {
  cancelTarget,
  submodulePlan,
  inspectCleanup,
  reconcileWorktree,
  projectWorktree,
  reserveWorktree,
  selectRebuildOrigin,
  transitionWorktree,
  type WorktreeClaim,
  type WorktreeEvent,
  type WorktreeObservation,
  type CleanupInspection,
} from "./worktrees";
const address = v.parse(WorktreeAddressSchema, {
  environmentId: "env",
  projectId: "repo",
  threadId: "thread",
  worktreeId: "slot",
});
const generation = v.parse(WorktreeGenerationSchema, "1"),
  op = v.parse(CommandIdSchema, "create"),
  cleanOp = v.parse(CommandIdSchema, "cleanup");
const commit = v.parse(GitObjectIdSchema, "1".repeat(40));
const origin: WorktreeOrigin = { kind: "selected", ref: "main", commit, prior: { kind: "first" } };
const reservation = reserveWorktree(address, "feature", generation, op, origin),
  ticket = { generation, operationId: op };
const cleanup: Extract<CleanupInspection, { kind: "inspected" }> = {
  kind: "inspected",
  head: commit,
  occupied: false,
  publication: "published",
  staged: [],
  unstaged: [],
  untracked: [],
  ignored: [],
};
const nothing: WorktreeObservation = {
  address,
  generation,
  operationId: op,
  branch: "absent",
  registration: "absent",
  disk: "absent",
  child: { kind: "none" },
  setup: { kind: "unobserved" },
  buildResult: "interrupted",
  cleanup,
};
const complete: WorktreeObservation = {
  ...nothing,
  branch: "expected",
  registration: "owned",
  disk: "verifiedCheckout",
};
const proc = { pid: 310, startedAt: 2000 };
const attempt = v.parse(AttemptIdSchema, "setup");
function step(c: WorktreeClaim, e: WorktreeEvent): WorktreeClaim {
  const r = transitionWorktree(c, e);
  if (r.kind === "rejected") throw new Error(r.reason);
  return r.value;
}
test("recovers crashes before reservation, after reservation, after branch creation, during checkout and after registration", () => {
  expect(reconcileWorktree(null, { ...nothing, operationId: null }).action).toBe("idle");
  expect(reconcileWorktree(null, complete).action).toBe("inspect");
  expect(reconcileWorktree(reservation, nothing).action).toBe("build");
  expect(reconcileWorktree(reservation, { ...nothing, buildResult: "failed" }).action).toBe(
    "recordBuildUndone",
  );
  expect(reconcileWorktree(reservation, { ...nothing, branch: "expected" }).action).toBe(
    "registerCheckout",
  );
  for (const partial of [
    { ...complete, disk: "absent" },
    { ...complete, disk: "ownedPartial" },
    { ...complete, registration: "absent", disk: "ownedPartial" },
  ] as const)
    expect(reconcileWorktree(reservation, partial).action).toBe("repairUnpublishedCheckout");
  expect(reconcileWorktree(reservation, complete).action).toBe("recordVerified");
  for (const foreign of [
    { ...complete, registration: "foreign" },
    { ...complete, disk: "foreign" },
    { ...complete, branch: "foreign" },
    { ...complete, disk: "unknown" },
  ] as const)
    expect(reconcileWorktree(reservation, foreign).action).toBe("inspect");
}, 30000);

test("waits or stops only the recorded Git process and fences PID reuse and late exits", () => {
  const building = step(reservation, { ...ticket, kind: "gitStarted", process: proc });
  const alive = { ...complete, child: { kind: "alive" as const, process: proc } };
  expect(reconcileWorktree(building, alive)).toEqual({ action: "waitForGit", process: proc });
  expect(reconcileWorktree(building, alive, "stop")).toEqual({ action: "stopGit", process: proc });
  const reused = { ...proc, startedAt: proc.startedAt + 1 };
  expect(
    reconcileWorktree(building, { ...alive, child: { kind: "alive", process: reused } }, "stop")
      .action,
  ).toBe("inspect");
  expect(reconcileWorktree(reservation, alive, "stop").action).toBe("inspect");
  expect(reconcileWorktree(building, { ...complete, child: { kind: "unknown" } }).action).toBe(
    "inspect",
  );
  expect(transitionWorktree(building, { ...ticket, kind: "verified" }).kind).toBe("rejected");
  expect(transitionWorktree(building, { ...ticket, kind: "gitExited", process: reused }).kind).toBe(
    "rejected",
  );
  expect(reconcileWorktree(building, complete).action).toBe("clearChild");
  const exited = step(building, { ...ticket, kind: "gitExited", process: proc });
  expect(reconcileWorktree(exited, complete).action).toBe("recordVerified");
}, 30000);

test("recovers a setup crash without rerunning a script or accepting a late result from the prior attempt", () => {
  const preparing = step(reservation, { ...ticket, kind: "verified" });
  expect(reconcileWorktree(preparing, complete).action).toBe("resumeSetup");
  const started = step(preparing, { ...ticket, kind: "startSetup", attemptId: attempt });
  expect(reconcileWorktree(started, complete).action).toBe("recordSetupUnknown");
  for (const [kind, action] of [
    ["running", "waitForSetup"],
    ["passed", "recordSetupPassed"],
    ["failed", "recordSetupFailed"],
  ] as const)
    expect(
      reconcileWorktree(started, {
        ...complete,
        setup: { kind, attemptId: attempt, reason: "exit 1" },
      }).action,
    ).toBe(action);
  const lost = step(started, { ...ticket, kind: "setupLost", attemptId: attempt });
  expect(reconcileWorktree(lost, complete).action).toBe("awaitSetupDecision");
  const next = v.parse(AttemptIdSchema, "retry");
  const retry = step(lost, {
    ...ticket,
    kind: "retrySetup",
    previousAttemptId: attempt,
    attemptId: next,
  });
  expect(
    transitionWorktree(retry, { ...ticket, kind: "setupPassed", attemptId: attempt }).kind,
  ).toBe("rejected");
  const ready = step(retry, { ...ticket, kind: "setupPassed", attemptId: next });
  expect(reconcileWorktree(ready, complete).action).toBe("useReady");
  expect(projectWorktree(ready, complete).availability).toBe("usable");
  expect(projectWorktree(ready, { ...complete, registration: "foreign" }).availability).toBe(
    "needsInspection",
  );
  expect(reconcileWorktree(ready, { ...complete, disk: "ownedPartial" }).action).toBe("inspect");
}, 30000);

test("keeps ignored, staged, modified, untracked, occupied and unpublished worktrees by default", () => {
  const ready = step(step(reservation, { ...ticket, kind: "verified" }), {
    ...ticket,
    kind: "skipSetup",
  });
  for (const category of ["ignored", "staged", "unstaged", "untracked"] as const) {
    const observation = { ...cleanup, [category]: ["keep-me"] };
    expect(inspectCleanup(observation)).toEqual({
      kind: "keep",
      reason: { kind: "files", paths: ["keep-me"] },
    });
    expect(
      transitionWorktree(ready, {
        generation,
        operationId: cleanOp,
        kind: "clean",
        inspection: observation,
      }).kind,
    ).toBe("rejected");
  }
  expect(inspectCleanup({ ...cleanup, occupied: true })).toEqual({
    kind: "keep",
    reason: { kind: "occupied" },
  });
  expect(inspectCleanup({ ...cleanup, publication: "unpublished" })).toEqual({
    kind: "keep",
    reason: { kind: "unpublished" },
  });
  expect(inspectCleanup({ kind: "unreadable" })).toEqual({
    kind: "keep",
    reason: { kind: "uncertain" },
  });
}, 30000);

test("rechecks removal after a crash on either side of deregistration and protects a rebuilt generation", () => {
  const ready = step(step(reservation, { ...ticket, kind: "verified" }), {
    ...ticket,
    kind: "skipSetup",
  });
  const removing = step(ready, {
    generation,
    operationId: cleanOp,
    kind: "clean",
    inspection: cleanup,
  });
  const seen = { ...complete, operationId: cleanOp };
  for (const half of [
    seen,
    { ...seen, disk: "absent" },
    { ...seen, registration: "absent" },
  ] as const)
    expect(reconcileWorktree(removing, half).action).toBe("continueCleanup");
  expect(
    reconcileWorktree(removing, { ...seen, cleanup: { ...cleanup, ignored: ["new-file"] } }).action,
  ).toBe("keep");
  expect(reconcileWorktree(removing, { ...seen, cleanup: { ...cleanup, head: null } }).action).toBe(
    "inspect",
  );
  expect(reconcileWorktree(removing, { ...nothing, operationId: cleanOp }).action).toBe(
    "recordRemoved",
  );
  const absent = step(removing, { kind: "removed", generation, operationId: cleanOp });
  expect(absent.phase).toEqual({ kind: "absent", previousHead: commit });
  const next = v.parse(WorktreeGenerationSchema, "2");
  const revived = step(absent, {
    kind: "rebuild",
    generation,
    nextGeneration: next,
    operationId: v.parse(CommandIdSchema, "rebuild"),
    origin: {
      kind: "localBranch",
      commit,
      ref: "feature",
      prior: { kind: "rebuild", previousHead: commit, oldFiles: "notRestored" },
    },
  });
  expect(reconcileWorktree(revived, seen).action).toBe("inspect");
  expect(
    transitionWorktree(revived, { kind: "removed", generation, operationId: cleanOp }).kind,
  ).toBe("rejected");
}, 30000);

test("rebuilds from the first confirmed ref and never treats an unreadable ref as missing", () => {
  const local = { kind: "present" as const, ref: "feature", commit },
    missing = { kind: "missing" as const };
  expect(
    selectRebuildOrigin(commit, { localBranch: local, remoteTracking: local, projectHead: local })
      ?.kind,
  ).toBe("localBranch");
  expect(
    selectRebuildOrigin(commit, { localBranch: missing, remoteTracking: local, projectHead: local })
      ?.kind,
  ).toBe("remoteTracking");
  expect(
    selectRebuildOrigin(commit, {
      localBranch: missing,
      remoteTracking: missing,
      projectHead: local,
    })?.kind,
  ).toBe("projectHead");
  expect(
    selectRebuildOrigin(commit, {
      localBranch: { kind: "unreadable" },
      remoteTracking: local,
      projectHead: local,
    }),
  ).toBeNull();
}, 30000);

test("a stale or foreign temporary directory never resolves to the project root", () => {
  const project = v.parse(ProjectSchema, { id: "p", environmentId: "env", version: "1" });
  const directory = v.parse(DirectoryRecordSchema, {
    binding: { kind: "temporary", directoryId: "temp", generation: "1", ownerThreadId: "owner" },
    projectId: "p",
    environmentId: "env",
    realPath: "/scratch/owner",
  });
  const thread = v.parse(ThreadSchema, {
    id: "owner",
    projectId: "p",
    worktreeId: null,
    title: "work",
    lineage: { kind: "root" },
    version: "1",
    directory: directory.binding,
  });
  expect(directoryForThread(thread, project, directory, null)).toBe(directory.realPath);
  expect(
    directoryForThread(v.parse(ThreadSchema, { ...thread, id: "other" }), project, directory, null),
  ).toBeNull();
  const stale = v.parse(DirectoryRecordSchema, {
    ...directory,
    binding: { ...directory.binding, generation: "2" },
  });
  expect(directoryForThread(thread, project, stale, null)).toBeNull();
}, 30000);

test("branch policy is frozen at reservation, the path always hashes the original UUID", () => {
  const id = v.parse(WorktreeIdSchema, "12345678-1234-4123-8123-123456789abc");
  const first = worktreeName(id, { kind: "generated" });
  const second = worktreeName(id, { kind: "fixedPrefix", prefix: "feature" });
  expect(first).toBe("kraka/wt-12345678123441238123123456789abc");
  expect(second).toBe("feature-56789abc");
  expect(hashId(id)).toBe(
    new Bun.CryptoHasher("sha256").update("12345678-1234-4123-8123-123456789abc").digest("hex"),
  );
  const claim = reserveWorktree({ ...address, worktreeId: id }, first, generation, op, origin);
  const ready = step(step(claim, { ...ticket, kind: "verified" }), {
    ...ticket,
    kind: "skipSetup",
  });
  const observed = { ...complete, address: { ...address, worktreeId: id } };
  expect(projectWorktree(ready, observed)).toMatchObject({
    availability: "usable",
    status: { branch: first },
  });
  expect(
    projectWorktree(ready, { ...observed, generation: v.parse(WorktreeGenerationSchema, "2") })
      .availability,
  ).toBe("needsInspection");
  expect(
    projectWorktree(ready, {
      ...observed,
      child: { kind: "alive", process: { ...proc, startedAt: proc.startedAt + 1 } },
    }).availability,
  ).toBe("needsInspection");
}, 30000);

test("an old claim with unknown submodule depth needs inspection", () => {
  // A claim written before settings were recorded carries none. Current values prove nothing about it.
  expect(reservation.settings).toBeUndefined();
  expect(submodulePlan(reservation, true)).toBe("inspect");
  expect(submodulePlan(reservation, false)).toBe("skip");
  const settings = {
    worktreeLocation: { kind: "default" },
    worktreeBranchNaming: { kind: "generated" },
    worktreeSubmodules: "topLevel",
  } as const;
  const recorded = reserveWorktree(address, "feature", generation, op, origin, settings);
  expect(submodulePlan(recorded, true)).toBe("topLevel");
  expect(
    submodulePlan({ ...recorded, settings: { ...settings, worktreeSubmodules: "none" } }, true),
  ).toBe("skip");
  expect(
    submodulePlan(
      { ...recorded, settings: { ...settings, worktreeSubmodules: "recursive" } },
      true,
    ),
  ).toBe("recursive");
  // Verified completed work of the old claim is preserved: path, branch and setup stay usable.
  const verified = step(reservation, { ...ticket, kind: "verified" });
  expect(submodulePlan(verified, true)).toBe("skip");
  const started = step(verified, { ...ticket, kind: "startSetup", attemptId: attempt });
  const old = step(started, { ...ticket, kind: "setupPassed", attemptId: attempt });
  expect(old.settings).toBeUndefined();
  expect(projectWorktree(old, complete)).toMatchObject({
    availability: "usable",
    status: { branch: "feature", phase: { kind: "ready", setup: "passed" } },
  });
  expect(reconcileWorktree(old, complete).action).toBe("useReady");
}, 30000);

test("cancel cannot stop a replacement process", () => {
  const first = v.parse(AttemptIdSchema, "first-attempt"),
    second = v.parse(AttemptIdSchema, "second-attempt");
  const original = { kind: "setup" as const, process: { pid: 410, startedAt: 3000 } },
    replacement = { kind: "setup" as const, process: { pid: 411, startedAt: 4000 } };
  const preparing = step(reservation, { ...ticket, kind: "verified" });
  expect(cancelTarget(preparing, null, { generation, attemptId: first })).toEqual({
    kind: "none",
    reason: "invalidState",
  });
  const running = step(preparing, { ...ticket, kind: "startSetup", attemptId: first });
  expect(cancelTarget(running, original, { generation, attemptId: first })).toEqual({
    kind: "cancel",
    process: original.process,
  });
  // The attempt is committed before launch. Nothing is cancelled until its process is recorded.
  expect(cancelTarget(running, null, { generation, attemptId: first }).kind).toBe("none");
  // A Git writer of the same claim is never a setup target.
  expect(
    cancelTarget(running, { ...original, kind: "git" }, { generation, attemptId: first }),
  ).toEqual({ kind: "none", reason: "invalidState" });
  const failed = step(running, {
    ...ticket,
    kind: "setupFailed",
    attemptId: first,
    reason: "workspace_preparation_failed: setup cancelled",
  });
  // A stopped attempt returns no cancellation and stays held with its own attempt ID.
  expect(cancelTarget(failed, null, { generation, attemptId: first })).toEqual({
    kind: "none",
    reason: "invalidState",
  });
  expect(projectWorktree(failed, complete)).toMatchObject({
    availability: "unavailable",
    status: { phase: { script: { kind: "failed", attemptId: first } } },
  });
  const retried = step(failed, {
    ...ticket,
    kind: "retrySetup",
    attemptId: second,
    previousAttemptId: first,
  });
  // A late request for the first attempt names no process, even while its replacement runs.
  expect(cancelTarget(retried, replacement, { generation, attemptId: first })).toEqual({
    kind: "none",
    reason: "wrongAttempt",
  });
  expect(cancelTarget(retried, replacement, { generation, attemptId: second })).toEqual({
    kind: "cancel",
    process: replacement.process,
  });
  expect(
    cancelTarget(retried, replacement, {
      generation: v.parse(WorktreeGenerationSchema, "2"),
      attemptId: second,
    }),
  ).toEqual({ kind: "none", reason: "idConflict" });
  // Late success of the first attempt cannot release the replacement.
  expect(transitionWorktree(retried, { ...ticket, kind: "setupPassed", attemptId: first })).toEqual(
    { kind: "rejected", reason: "wrongAttempt" },
  );
  const lost = step(retried, { ...ticket, kind: "setupLost", attemptId: second });
  expect(cancelTarget(lost, null, { generation, attemptId: second }).kind).toBe("none");
  expect(projectWorktree(lost, complete).availability).toBe("needsInspection");
  // Each protection keeps its own retained reason.
  const ready = step(retried, { ...ticket, kind: "setupPassed", attemptId: second });
  for (const [inspection, reason] of [
    [{ ...cleanup, occupied: true }, { kind: "occupied" }],
    [
      { ...cleanup, ignored: [".env"] },
      { kind: "files", paths: [".env"] },
    ],
    [{ ...cleanup, publication: "unpublished" }, { kind: "unpublished" }],
    [{ ...cleanup, publication: "unknown" }, { kind: "uncertain" }],
    [{ kind: "unreadable" }, { kind: "uncertain" }],
  ] as const)
    expect(
      transitionWorktree(ready, {
        kind: "clean",
        generation,
        operationId: cleanOp,
        inspection,
      }),
    ).toMatchObject({ kind: "rejected", reason: "worktreeRetained", protection: reason });
}, 30000);

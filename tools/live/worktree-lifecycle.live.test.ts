// Live cases 6; required groups ["1.", "2.", "3.", "4.", "5.", "6."]
import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import * as v from "valibot";
import { CommandIdSchema, GitObjectIdSchema } from "@kraka/protocol";
import {
  checkoutLease,
  hashId,
  readManaged,
  saveManaged,
  transitionWorktree,
} from "@kraka/environment";
import { accepted } from "../fixtures/common/writer-fixture";
import { peer } from "../fixtures/worktree/isolated-start";
import { withState } from "../fixtures/shared/replay-process";
import { git, lifecycleHost, type LifecycleHost } from "../fixtures/worktree/worktree-lifecycle";

const deadline = 180000;
function suite(
  options: Parameters<typeof lifecycleHost>[1],
  run: (f: LifecycleHost) => Promise<void>,
) {
  return () =>
    withState(async (dir) => {
      const f = await lifecycleHost(dir, options);
      try {
        await run(f);
      } catch (error) {
        console.error(f.diagnostics());
        throw error;
      } finally {
        // Barriers and owned process groups end with the writer before the roots are removed.
        await f.close();
      }
    });
}
const deliveries = (f: LifecycleHost) =>
  readdirSync(f.state).filter((name) => name.startsWith("peer-"));
const generated = (id: string) => `kraka/wt-${id.replaceAll("-", "")}`;
function target(f: LifecycleHost, kind: "environment" | "project") {
  return kind === "environment"
    ? { kind, environmentId: f.environmentId }
    : { kind, environmentId: f.environmentId, projectId: f.projectId };
}
async function write(
  f: LifecycleHost,
  field: "worktreeLocation" | "worktreeBranchNaming" | "worktreeSubmodules",
  change: unknown,
) {
  const address = {
    field,
    target: target(f, field === "worktreeLocation" ? "environment" : "project"),
    checkout: null,
  };
  const before = (await f.result("settingRead", "settings.read", address)).readback;
  const saved = await f.result("settingSaved", "settings.write", {
    ...address,
    baseVersion: before.fieldVersion,
    change,
  });
  expect(saved.readback).toMatchObject({ field, target: address.target, atLayer: change });
  return saved.readback;
}
async function prepared(f: LifecycleHost, worktreeId: string) {
  const from = f.events.items.length;
  const thread = await f.start(worktreeId);
  await f.settled(worktreeId, from);
  return { thread, ...(await f.inspect(worktreeId)) };
}
function exits(detail: Awaited<ReturnType<LifecycleHost["inspect"]>>["detail"]) {
  return detail.children.map((child) => [child.step, child.exit]);
}

test(
  "1. Default checkout builds the selected base under the hashed default root",
  suite({ modules: true }, async (f) => {
    writeFileSync(join(f.repo.path, "version.txt"), "edited in the original checkout");
    writeFileSync(join(f.repo.path, "local-note.txt"), "not committed");
    const worktreeId = crypto.randomUUID();
    const selected = await f.result("worktreeBaseSelected", "worktree.prepare", {
      projectId: f.projectId,
      worktreeId,
      branch: null,
      baseRef: "main",
    });
    expect(selected).toMatchObject({ baseRef: "main", commit: f.repo.base, branch: null });
    // The base is fixed at selection. A later commit on the same branch does not move it.
    git(f.repo.path, "commit", "--allow-empty", "-m", "later");
    const later = git(f.repo.path, "rev-parse", "HEAD");
    const from = f.events.items.length;
    const thread = await f.start(worktreeId);
    const watched = await f.watch(thread.threadId);
    await f.settled(worktreeId, from);
    await f.ended(thread.roundId);
    await watched.until(
      worktreeId,
      (state) => state.availability === "usable" && state.status.phase.kind === "ready",
      "ready worktree.state",
    );
    const { view, detail } = await f.inspect(worktreeId);
    expect(view).toMatchObject({
      availability: "usable",
      status: {
        threadId: thread.threadId,
        projectId: f.projectId,
        branch: generated(worktreeId),
        generation: "1",
        phase: {
          kind: "ready",
          setup: "skipped",
          origin: { kind: "selected", ref: "main", commit: f.repo.base, prior: { kind: "first" } },
        },
      },
    });
    expect(watched.view(worktreeId)).toEqual(view);
    expect(detail.path).toBe(
      join(f.stateDirectory, "worktrees", hashId(f.projectId), hashId(worktreeId)),
    );
    expect(detail.settings).toEqual({
      worktreeLocation: { kind: "default" },
      worktreeBranchNaming: { kind: "generated" },
      worktreeSubmodules: "recursive",
    });
    expect(detail.users).toEqual([thread.threadId]);
    expect(exits(detail)).toMatchObject(
      ["branch", "registration", "checkout", "checkout", "submodules"].map((step) => [
        step,
        { kind: "exited", code: 0 },
      ]),
    );
    expect(git(detail.path, "rev-parse", "HEAD")).toBe(f.repo.base);
    expect(git(detail.path, "branch", "--show-current")).toBe(generated(worktreeId));
    expect(peer(f.state, thread.deliveryId)).toMatchObject({
      cwd: detail.path,
      attemptId: thread.attemptId,
    });
    expect(readFileSync(join(detail.path, "modules/outer/outer.txt"), "utf8")).toBe("outer\n");
    expect(readFileSync(join(detail.path, "modules/outer/inner/inner.txt"), "utf8")).toBe(
      "inner\n",
    );
    // The original checkout keeps its branch, its newer commit and both uncommitted edits.
    expect(git(f.repo.path, "rev-parse", "HEAD")).toBe(later);
    expect(git(f.repo.path, "branch", "--show-current")).toBe("main");
    expect(readFileSync(join(f.repo.path, "version.txt"), "utf8")).toBe(
      "edited in the original checkout",
    );
    expect(readFileSync(join(f.repo.path, "local-note.txt"), "utf8")).toBe("not committed");
    expect(existsSync(join(detail.path, "local-note.txt"))).toBe(false);
    console.log(f.repo.version);
  }),
  deadline,
);

test(
  "2. Settings snapshot stays with the claim that read it",
  suite({ modules: true }, async (f) => {
    const customRoot = join(f.dir, "custom-root");
    mkdirSync(customRoot);
    const custom = { kind: "custom" as const, path: customRoot },
      prefix = { kind: "fixedPrefix" as const, prefix: "task" };
    expect(
      (await write(f, "worktreeLocation", { kind: "set", value: custom })).effective,
    ).toMatchObject({ value: custom, source: target(f, "environment") });
    expect(
      (await write(f, "worktreeBranchNaming", { kind: "set", value: prefix })).effective,
    ).toMatchObject({ value: prefix, source: target(f, "project") });
    expect(
      (await write(f, "worktreeSubmodules", { kind: "set", value: "topLevel" })).effective,
    ).toMatchObject({ value: "topLevel", source: target(f, "project") });

    const first = crypto.randomUUID();
    await f.hold(`claimed:${first}`);
    const from = f.events.items.length;
    const held = await f.start(first);
    await f.reached("claimed", first, from);
    expect((await f.inspect(first)).view.status.phase.kind).toBe("building");
    expect((await f.inspect(first)).detail.children).toEqual([]);
    // Every choice changes while the first claim has run no Git yet.
    await write(f, "worktreeBranchNaming", {
      kind: "set",
      value: { kind: "fixedPrefix", prefix: "later" },
    });
    await write(f, "worktreeSubmodules", { kind: "set", value: "none" });
    // An explicit default keeps its own row. Only a reset returns to the built-in source.
    expect(
      (await write(f, "worktreeLocation", { kind: "set", value: { kind: "default" } })).effective,
    ).toMatchObject({ value: { kind: "default" }, source: target(f, "environment") });
    expect((await write(f, "worktreeLocation", { kind: "absent" })).effective).toMatchObject({
      value: { kind: "default" },
      source: { kind: "builtin" },
      sourceVersion: null,
    });
    await f.release(`claimed:${first}`);
    await f.settled(first, from);
    const kept = await f.inspect(first);
    expect(kept.view).toMatchObject({
      availability: "usable",
      status: { threadId: held.threadId, branch: `task-${first.replaceAll("-", "").slice(-8)}` },
    });
    expect(kept.detail.path).toBe(join(customRoot, hashId(f.projectId), hashId(first)));
    expect(kept.detail.settings).toEqual({
      worktreeLocation: custom,
      worktreeBranchNaming: prefix,
      worktreeSubmodules: "topLevel",
    });
    expect(readFileSync(join(kept.detail.path, "modules/outer/outer.txt"), "utf8")).toBe("outer\n");
    expect(readdirSync(join(kept.detail.path, "modules/outer/inner"))).toEqual([]);

    // An explicit commit and branch win over naming. The claim reads the edited "none".
    const second = crypto.randomUUID();
    git(f.repo.path, "commit", "--allow-empty", "-m", "advance");
    await f.result("worktreeBaseSelected", "worktree.prepare", {
      projectId: f.projectId,
      worktreeId: second,
      branch: "explicit/branch",
      baseRef: f.repo.base,
    });
    const explicit = await prepared(f, second);
    expect(explicit.view).toMatchObject({
      availability: "usable",
      status: {
        branch: "explicit/branch",
        phase: { origin: { kind: "selected", ref: f.repo.base, commit: f.repo.base } },
      },
    });
    expect(explicit.detail.path).toBe(
      join(f.stateDirectory, "worktrees", hashId(f.projectId), hashId(second)),
    );
    expect(explicit.detail.settings).toMatchObject({
      worktreeLocation: { kind: "default" },
      worktreeSubmodules: "none",
    });
    expect(git(explicit.detail.path, "rev-parse", "HEAD")).toBe(f.repo.base);
    expect(readdirSync(join(explicit.detail.path, "modules/outer"))).toEqual([]);
    expect(exits(explicit.detail).map(([step]) => step)).not.toContain("submodules");

    for (const field of ["worktreeBranchNaming", "worktreeSubmodules"] as const)
      expect((await write(f, field, { kind: "absent" })).effective.source).toEqual({
        kind: "builtin",
      });
    const third = crypto.randomUUID();
    const fresh = await prepared(f, third);
    expect(fresh.view).toMatchObject({
      availability: "usable",
      status: { branch: generated(third) },
    });
    expect(fresh.detail.path).toBe(
      join(f.stateDirectory, "worktrees", hashId(f.projectId), hashId(third)),
    );
    expect(fresh.detail.settings).toEqual({
      worktreeLocation: { kind: "default" },
      worktreeBranchNaming: { kind: "generated" },
      worktreeSubmodules: "recursive",
    });
    expect(readFileSync(join(fresh.detail.path, "modules/outer/inner/inner.txt"), "utf8")).toBe(
      "inner\n",
    );
    // The first claim still reports what it was built with.
    expect((await f.inspect(first)).detail).toEqual(kept.detail);
  }),
  deadline,
);

test(
  "3. Failure and cancellation keep the first input held on its attempt",
  suite({}, async (f) => {
    f.setupPolicy(f.setupCommand);
    const worktreeId = crypto.randomUUID();
    const address = { projectId: f.projectId, worktreeId, generation: "1" };
    let from = f.events.items.length;
    const thread = await f.start(worktreeId);
    const watched = await f.watch(thread.threadId);
    await f.settled(worktreeId, from);
    const failed = await f.inspect(worktreeId);
    expect(failed.view).toMatchObject({
      availability: "unavailable",
      status: {
        threadId: thread.threadId,
        generation: "1",
        phase: {
          kind: "preparing",
          script: { kind: "failed", reason: "workspace_preparation_failed: setup exited 7" },
        },
      },
    });
    const failure = failed.view.status.phase;
    if (failure.kind !== "preparing" || failure.script.kind !== "failed")
      throw Error("Missing failed setup attempt");
    const firstAttempt = failure.script.attemptId;
    await watched.until(
      worktreeId,
      (state) =>
        state.status.phase.kind === "preparing" &&
        state.status.phase.script.kind === "failed" &&
        state.status.phase.script.attemptId === firstAttempt,
      "failed worktree.state",
    );
    // The script itself reported the attempt and directory it ran with.
    const firstRun = f.setup.items.find((e) => e.kind === "ready");
    expect(firstRun).toMatchObject({
      role: "script",
      attemptId: firstAttempt,
      worktreeId,
      generation: "1",
    });
    if (firstRun?.kind !== "ready") throw Error("Setup did not report");
    expect(realpathSync.native(firstRun.cwd)).toBe(failed.detail.path);
    expect(failed.detail.children.at(-1)).toMatchObject({
      step: "setup",
      attemptId: firstAttempt,
      exit: { kind: "exited", code: 7 },
    });
    expect(failed.detail.output).toMatchObject({
      attemptId: firstAttempt,
      truncated: false,
      text: expect.stringContaining(`setup script attempt ${firstAttempt}`),
    });
    const held = () =>
      expect(f.round(thread.roundId)).toMatchObject({
        id: thread.roundId,
        threadId: thread.threadId,
        attempt: { attemptId: thread.attemptId, phase: { kind: "filed", gate: "held" } },
      });
    held();
    expect(deliveries(f)).toEqual([]);

    writeFileSync(join(failed.detail.path, "setup-wait"), "wait");
    from = f.events.items.length;
    const reported = f.setup.items.length;
    const retried = await f.result("worktreeStatus", "worktree.retrySetup", {
      ...address,
      threadId: thread.threadId,
      previousAttemptId: firstAttempt,
    });
    const retry = retried.view.status.phase;
    if (retry.kind !== "preparing" || retry.script.kind !== "started")
      throw Error("Missing retried setup attempt");
    const secondAttempt = retry.script.attemptId;
    expect(secondAttempt).not.toBe(firstAttempt);
    const running = [];
    for (const role of ["script", "descendant"] as const) {
      const ready = await f.setupReady(role, reported);
      expect(ready).toMatchObject({ attemptId: secondAttempt, worktreeId });
      running.push(ready);
    }
    expect((await f.inspect(worktreeId)).detail.children.at(-1)).toMatchObject({
      step: "setup",
      attemptId: secondAttempt,
      exit: { kind: "running" },
    });
    // A late request for the stopped attempt cancels nothing.
    const cancel = (attemptId: string) =>
      f.rpc("worktree.cancelSetup", { ...address, threadId: thread.threadId, attemptId } as never);
    expect(await cancel(firstAttempt)).toMatchObject({
      kind: "rejected",
      failure: { kind: "invalidState" },
    });
    expect(f.setup.items.slice(reported).filter((e) => e.kind === "exit")).toEqual([]);
    accepted(await cancel(secondAttempt), "worktreeStatus");
    for (const process of running) await f.setupExit(process.pid, reported);
    await f.settled(worktreeId, from);
    const stopped = await f.inspect(worktreeId);
    expect(stopped.view).toMatchObject({
      availability: "unavailable",
      status: {
        phase: {
          kind: "preparing",
          script: {
            kind: "failed",
            attemptId: secondAttempt,
            reason: "workspace_preparation_failed: setup cancelled",
          },
        },
      },
    });
    expect(stopped.detail.children.at(-1)).toMatchObject({
      step: "setup",
      attemptId: secondAttempt,
      exit: { kind: "cancelled", reason: "requested" },
    });
    // Output belongs to the attempt that wrote it.
    expect(stopped.detail.output).toMatchObject({
      attemptId: secondAttempt,
      text: expect.stringContaining(`setup script attempt ${secondAttempt}`),
    });
    expect(await cancel(secondAttempt)).toMatchObject({ kind: "rejected" });
    // Both processes are gone and the directory lease is free before anything reuses the checkout.
    const directoryId = f.thread(thread.threadId)?.directory?.directoryId;
    if (!directoryId) throw Error("Missing directory binding");
    checkoutLease(f.state, directoryId).close(true);
    held();
    expect(deliveries(f)).toEqual([]);

    writeFileSync(join(failed.detail.path, "setup-pass"), "pass");
    from = f.events.items.length;
    await f.result("worktreeStatus", "worktree.retrySetup", {
      ...address,
      threadId: thread.threadId,
      previousAttemptId: secondAttempt,
    });
    await f.settled(worktreeId, from);
    await f.ended(thread.roundId);
    expect((await f.inspect(worktreeId)).view).toMatchObject({
      availability: "usable",
      status: { phase: { kind: "ready", setup: "passed" } },
    });
    // The one accepted input reached the peer once, in the prepared directory, on its own attempt.
    expect(deliveries(f)).toEqual([`peer-${thread.deliveryId}`]);
    expect(peer(f.state, thread.deliveryId)).toMatchObject({
      cwd: failed.detail.path,
      attemptId: thread.attemptId,
    });
  }),
  deadline,
);

test(
  "4. Shared tree and deletion release one binding at a time",
  suite({ remote: true }, async (f) => {
    // Ordinary removal is the only removal (design 11 §5). Git for Windows refuses it when the
    // checkout path plus "/.git" passes 220 characters, and this suite's state directory is deep.
    // A short custom root keeps the path inside that limit on every platform.
    const shortRoot = join(f.dir, "w");
    mkdirSync(shortRoot);
    await write(f, "worktreeLocation", { kind: "set", value: { kind: "custom", path: shortRoot } });
    const worktreeId = crypto.randomUUID();
    const owner = await prepared(f, worktreeId);
    expect(owner.detail.path).toBe(join(shortRoot, hashId(f.projectId), hashId(worktreeId)));
    const first = owner.thread.threadId,
      path = owner.detail.path,
      branch = owner.view.status.branch;
    await (await f.watch(first)).finished(owner.thread.roundId);
    // Naming the existing checkout binds a second thread to the same directory record.
    const sharer = await f.start(worktreeId);
    const second = sharer.threadId;
    const shared = await f.watch(second);
    await shared.finished(sharer.roundId);
    expect(peer(f.state, sharer.deliveryId).cwd).toBe(path);
    expect(f.thread(second)).toMatchObject({
      worktreeId,
      directory: { kind: "managedWorktree", ownerThreadId: first, generation: "1" },
    });
    expect(f.thread(second)?.directory).toEqual(f.thread(first)?.directory);
    expect([...(await f.inspect(worktreeId)).detail.users].sort()).toEqual([first, second].sort());

    await f.hold(`dispatch:${first}`);
    const from = f.events.items.length;
    const unfinished = await f.result("inputScheduled", "input.send", {
      threadId: first,
      content: f.content,
    });
    await f.dispatching(first, from);
    const byPath = await f.result("worktreeStatus", "worktree.inspect", {
      projectId: f.projectId,
      target: { kind: "path", path },
    });
    expect(byPath.view.status).toMatchObject({ worktreeId, generation: "1" });
    const occupied = await f.result("worktreeRetained", "worktree.clean", {
      projectId: f.projectId,
      threadId: first,
      worktreeId: byPath.view.status.worktreeId,
      generation: byPath.view.status.generation,
    });
    expect(occupied.reason).toEqual({ kind: "occupied" });
    expect(occupied.view).toMatchObject({ availability: "usable", status: { branch } });

    const before = f.thread(first);
    if (!before) throw Error("Missing first thread");
    const removal = { threadId: first, baseVersion: before.version };
    const receipt = await f.rpc("thread.delete", removal as never);
    const deleted = accepted(receipt, "threadDeleted");
    expect(deleted).toMatchObject({
      threadId: first,
      cancelledRounds: [unfinished.roundId],
      stoppingRounds: [],
      worktree: {
        worktreeId,
        generation: "1",
        cleanup: { kind: "retained", reason: { kind: "occupied" } },
      },
    });
    expect(deleted.deletedAt).toBeGreaterThan(0);
    const gone = f.thread(first);
    expect(gone).toMatchObject({
      deletedAt: deleted.deletedAt,
      version: deleted.version,
      worktreeId,
    });
    expect(gone?.directory).toBeUndefined();
    expect(f.round(unfinished.roundId)?.attempt.phase).toEqual({
      kind: "notDelivered",
      reason: "threadDeleted",
      lateReceipt: null,
    });
    expect(await f.rpc("thread.delete", removal as never, receipt.commandId)).toEqual(receipt);
    await f.release(`dispatch:${first}`);
    expect(
      await f.rpc("input.send", { threadId: first, content: f.content } as never),
    ).toMatchObject({ kind: "rejected" });
    // The first thread's history stays readable after its deletion.
    expect(f.round(owner.thread.roundId)?.attempt.phase.kind).toBe("finished");

    // The other thread still reads the original files and receives its next turn there.
    expect(readFileSync(join(path, "version.txt"), "utf8")).toBe("first");
    expect((await f.inspect(worktreeId)).view.availability).toBe("usable");
    const next = await f.result("inputScheduled", "input.send", {
      threadId: second,
      content: f.content,
    });
    await shared.finished(next.roundId);
    expect(peer(f.state, next.deliveryId).cwd).toBe(path);
    expect(deliveries(f)).not.toContain(`peer-${unfinished.deliveryId}`);

    git(path, "push", "-u", "origin", branch);
    const head = git(path, "rev-parse", "HEAD");
    const remaining = f.thread(second);
    if (!remaining) throw Error("Missing second thread");
    const last = await f.result("threadDeleted", "thread.delete", {
      threadId: second,
      baseVersion: remaining.version,
    });
    expect(last.worktree).toMatchObject({ worktreeId, cleanup: { kind: "pending" } });
    await shared.until(worktreeId, (state) => state.status.phase.kind === "absent", "absent state");
    const retired = await f.inspect(worktreeId);
    expect(retired.view).toMatchObject({
      availability: "unavailable",
      status: { branch, phase: { kind: "absent", previousHead: head } },
    });
    expect(retired.detail).toMatchObject({
      users: [],
      cleanup: { kind: "removed", previousHead: head },
    });
    expect(retired.detail.children.at(-1)).toMatchObject({
      step: "removal",
      exit: { kind: "exited", code: 0 },
    });
    expect(existsSync(path)).toBe(false);
    expect(git(f.repo.path, "worktree", "list", "--porcelain")).not.toContain(branch);
    // The project keeps the branch and its commits.
    expect(git(f.repo.path, "rev-parse", `refs/heads/${branch}`)).toBe(head);
  }),
  deadline,
);

test(
  "5. Protection and legacy state retain what cannot be proven removable",
  suite({ modules: true, remote: true }, async (f) => {
    await write(f, "worktreeSubmodules", { kind: "set", value: "none" });
    const worktreeId = crypto.randomUUID();
    const tree = await prepared(f, worktreeId);
    const threadId = tree.thread.threadId,
      path = tree.detail.path;
    await (await f.watch(threadId)).finished(tree.thread.roundId);
    git(path, "push", "-u", "origin", tree.view.status.branch);
    // Only an ignored file distinguishes this checkout from a removable one.
    const sentinel = join(path, ".env");
    writeFileSync(sentinel, "SECRET=kept\n");
    const kept = await f.result("worktreeRetained", "worktree.clean", {
      projectId: f.projectId,
      threadId,
      worktreeId,
      generation: "1",
    });
    expect(kept.reason).toEqual({ kind: "files", paths: [".env"] });
    expect(kept.view).toMatchObject({
      availability: "usable",
      status: { phase: { kind: "ready" } },
    });
    expect(kept.detail?.cleanup).toEqual({ kind: "retained", reason: kept.reason });
    expect(readFileSync(sentinel, "utf8")).toBe("SECRET=kept\n");

    // Git's own refusal changes nothing. The checkout is ready again and the result says why.
    rmSync(sentinel);
    git(f.repo.path, "worktree", "lock", path);
    const refused = await f.result("worktreeRetained", "worktree.clean", {
      projectId: f.projectId,
      threadId,
      worktreeId,
      generation: "1",
    });
    expect(refused.reason).toEqual({ kind: "uncertain" });
    expect(refused.view).toMatchObject({
      availability: "usable",
      status: { phase: { kind: "ready" } },
    });
    expect(refused.detail?.cleanup).toMatchObject({
      kind: "retained",
      reason: { kind: "uncertain" },
      lastError: { code: "git exit 128", path, message: expect.stringContaining("locked") },
    });
    expect(refused.detail?.children.at(-1)).toMatchObject({
      step: "removal",
      exit: { kind: "exited", code: 128 },
    });
    expect(readFileSync(join(path, "version.txt"), "utf8")).toBe("first");
    git(f.repo.path, "worktree", "unlock", path);
    writeFileSync(sentinel, "SECRET=kept\n");

    // A second claim stops before its first Git writer. Both records then lose their settings.
    await write(f, "worktreeSubmodules", { kind: "absent" });
    const interrupted = crypto.randomUUID();
    await f.hold(`claimed:${interrupted}`);
    let from = f.events.items.length;
    const waiting = await f.start(interrupted);
    await f.reached("claimed", interrupted, from);
    await f.stop(true);
    const db = new Database(join(f.state, "environment.sqlite"));
    try {
      for (const id of [worktreeId, interrupted]) {
        const saved = readManaged(db, id);
        if (!saved) throw Error("Missing claim " + id);
        const { settings: _, ...claim } = saved.claim;
        saveManaged(db, { ...saved, claim });
      }
    } finally {
      db.close(true);
    }
    from = f.events.items.length;
    await f.launch();
    await f.settled(interrupted, from);

    // The old ready claim keeps its verified path, branch and completed work.
    const old = await f.inspect(worktreeId);
    expect(old.detail.settings).toBeNull();
    // A cleanup takes over the claim's operation ID (design 11 §3). Everything else is as built.
    expect(old.view).toEqual(refused.view);
    expect(old.view.status).toMatchObject({ ...tree.view.status, operationId: expect.anything() });
    expect(old.detail).toMatchObject({
      path,
      children: refused.detail?.children,
      users: [threadId],
    });
    const reopened = await f.watch(threadId);
    const followup = await f.result("inputScheduled", "input.send", {
      threadId,
      content: f.content,
    });
    await reopened.finished(followup.roundId);
    expect(peer(f.state, followup.deliveryId).cwd).toBe(path);

    // The interrupted build cannot learn its submodule depth. It waits for inspection.
    const stuck = await f.inspect(interrupted);
    expect(stuck.view).toMatchObject({
      availability: "needsInspection",
      status: { threadId: waiting.threadId, phase: { kind: "building" } },
    });
    expect(stuck.detail).toMatchObject({ settings: null, children: [] });
    expect(existsSync(stuck.detail.path)).toBe(false);
    expect(git(f.repo.path, "worktree", "list", "--porcelain")).not.toContain(
      stuck.view.status.branch,
    );
    expect(git(f.repo.path, "branch", "--list", stuck.view.status.branch)).toBe("");
    expect(f.round(waiting.roundId)?.attempt.phase).toEqual({ kind: "filed", gate: "held" });
    expect(deliveries(f)).not.toContain(`peer-${waiting.deliveryId}`);

    // A directory that is not a claim's registered checkout never resolves to one.
    const scratch = join(f.state, "scratch", hashId(threadId));
    mkdirSync(scratch, { recursive: true });
    writeFileSync(join(scratch, "sentinel.txt"), "scratch bytes");
    expect(
      await f.rpc("worktree.inspect", {
        projectId: f.projectId,
        target: { kind: "path", path: scratch },
      } as never),
    ).toMatchObject({ kind: "rejected", failure: { kind: "notFound" } });
    expect(
      await f.rpc("worktree.clean", {
        projectId: f.projectId,
        threadId,
        worktreeId: crypto.randomUUID(),
        generation: "1",
      } as never),
    ).toMatchObject({ kind: "rejected", failure: { kind: "notFound" } });
    expect(readFileSync(join(scratch, "sentinel.txt"), "utf8")).toBe("scratch bytes");
    expect(readFileSync(sentinel, "utf8")).toBe("SECRET=kept\n");
    expect(f.round(tree.thread.roundId)?.attempt.phase.kind).toBe("finished");
    expect(f.thread(threadId)).toMatchObject({ id: threadId, worktreeId });
  }),
  deadline,
);

test(
  "6. An interrupted removal settles after restart",
  suite({ remote: true }, async (f) => {
    const trees = [];
    for (const worktreeId of [crypto.randomUUID(), crypto.randomUUID()]) {
      const tree = await prepared(f, worktreeId);
      await (await f.watch(tree.thread.threadId)).finished(tree.thread.roundId);
      git(tree.detail.path, "push", "-u", "origin", tree.view.status.branch);
      trees.push({ ...tree, worktreeId, head: git(tree.detail.path, "rev-parse", "HEAD") });
    }
    const [finished, foreign] = trees;
    if (!finished || !foreign) throw Error("Missing checkouts");
    await f.stop();
    // Leave both as Git leaves a checkout it has deregistered without deleting all of its directory.
    const db = new Database(join(f.state, "environment.sqlite"));
    try {
      for (const tree of trees) {
        const saved = readManaged(db, tree.worktreeId);
        if (!saved?.admin) throw Error("Missing claim " + tree.worktreeId);
        const removing = transitionWorktree(saved.claim, {
          kind: "clean",
          generation: saved.claim.generation,
          operationId: v.parse(CommandIdSchema, crypto.randomUUID()),
          inspection: {
            kind: "inspected",
            head: v.parse(GitObjectIdSchema, tree.head),
            occupied: false,
            staged: [],
            unstaged: [],
            untracked: [],
            ignored: [],
            publication: "published",
          },
        });
        if (removing.kind !== "ok") throw Error("Fixture could not begin removal");
        saveManaged(db, { ...saved, claim: { ...removing.value, settings: saved.claim.settings } });
        rmSync(saved.admin.realPath, { recursive: true });
        rmSync(join(tree.detail.path, ".gitignore"));
      }
    } finally {
      db.close(true);
    }
    // A file that is not part of the checked commit appeared while the second removal was under way.
    const note = join(foreign.detail.path, "notes.txt");
    writeFileSync(note, "written during the removal");
    expect(git(f.repo.path, "worktree", "list", "--porcelain")).not.toContain(
      finished.view.status.branch,
    );
    await f.launch();

    // Only unchanged files of the checked commit remained. The start finishes that removal.
    const settled = await f.watch(finished.thread.threadId);
    await settled.until(
      finished.worktreeId,
      (state) => state.status.phase.kind === "absent",
      "absent state after restart",
    );
    const gone = await f.inspect(finished.worktreeId);
    expect(gone.view).toMatchObject({
      availability: "unavailable",
      status: { phase: { kind: "absent", previousHead: finished.head } },
    });
    expect(gone.detail.cleanup).toMatchObject({ kind: "removed", previousHead: finished.head });
    expect(existsSync(finished.detail.path)).toBe(false);
    expect(git(f.repo.path, "rev-parse", `refs/heads/${finished.view.status.branch}`)).toBe(
      finished.head,
    );

    // The other directory holds bytes nothing can account for. It is kept for inspection.
    const waiting = await f.watch(foreign.thread.threadId);
    await waiting.until(
      foreign.worktreeId,
      (state) => state.availability === "needsInspection",
      "inspection state after restart",
    );
    const kept = await f.inspect(foreign.worktreeId);
    expect(kept.view).toMatchObject({
      availability: "needsInspection",
      status: { phase: { kind: "removing", checkedHead: foreign.head } },
    });
    expect(kept.detail.cleanup).toEqual({
      kind: "retained",
      reason: { kind: "uncertain" },
      lastError: { code: "leftoverUnproven", path: foreign.detail.path },
    });
    expect(readFileSync(note, "utf8")).toBe("written during the removal");
    expect(readFileSync(join(foreign.detail.path, "version.txt"), "utf8")).toBe("first");
    expect(f.round(foreign.thread.roundId)?.attempt.phase.kind).toBe("finished");
  }),
  deadline,
);

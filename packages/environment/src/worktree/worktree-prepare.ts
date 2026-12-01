import { mkdirSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import * as v from "valibot";
import {
  AttemptIdSchema,
  WorktreeGenerationSchema,
  type SignedRequest,
  type CommandReceipt,
} from "@kraka/protocol";
import { advanceQueue, nextVersion } from "../thread/input-store";
import { readRound, readThread, type EnvironmentStore } from "../store/store";
import {
  type CommandContext,
  checkCommand,
  recordCommand,
  reject,
} from "../store/command-receipts";
import { REQUEST_METHODS } from "@kraka/protocol";
import { managedView } from "./worktree-git";
import {
  exists,
  gitRead,
  gitText,
  matches,
  observe,
  ownerRef,
  rebuildSource,
} from "./worktree-git";
import {
  readManaged,
  recordChild,
  saveManaged,
  settleChild,
  touchWorktree,
  type Managed,
} from "./worktree-storage";
import { physicalDirectory } from "../project/project-directory";
import {
  reconcileWorktree,
  submodulePlan,
  transitionWorktree,
  type WorktreeEvent,
} from "./worktrees";
import {
  checkoutLease,
  runWriter,
  waitForOriginal,
  forgetOutcome,
  writerOutput,
  type WriterExit,
} from "./worktree-runner";
import type { AttemptId, WorktreeChild } from "@kraka/protocol";
import { setRoundPhase } from "../thread/round-phase";
import { threadDirectory } from "./thread-directory";
export type PreparationPoint =
  | "claimed"
  | "registered"
  | "beforeSetup"
  | "setupStarted"
  | "setupExited"
  | "settled";
/** Only the "claimed" point waits for a returned promise. No Git writer has run for the claim yet. */
export type PreparationHook = (point: PreparationPoint, claim: Managed) => void | Promise<void>;
type Event = WorktreeEvent extends infer E
  ? E extends WorktreeEvent
    ? Omit<E, "operationId" | "generation">
    : never
  : never;
type Exit = { code: number; stopped?: WriterExit["stopped"] | null };
function childExit(exit: Exit): WorktreeChild["exit"] {
  return exit.stopped === "requested" || exit.stopped === "deadline"
    ? { kind: "cancelled", reason: exit.stopped }
    : { kind: "exited", code: exit.code };
}
function setupFailure(exit: Exit) {
  const cause =
    exit.stopped === "requested"
      ? "setup cancelled"
      : exit.stopped === "deadline"
        ? "setup exceeded its deadline"
        : `setup exited ${exit.code}`;
  return `workspace_preparation_failed: ${cause}`;
}
export function applyWorktreeEvent(m: Managed, event: Event, operationId = m.claim.operationId) {
  apply(m, event, operationId);
}
function apply(m: Managed, event: Event, operationId = m.claim.operationId) {
  const next = transitionWorktree(m.claim, {
    ...event,
    generation: m.claim.generation,
    operationId,
  });
  if (next.kind !== "ok") throw Error("Stale worktree transition");
  m.claim = { ...next.value, settings: m.claim.settings };
}
function ownDirectory(path: string, allowExisting: boolean) {
  if (!exists(path)) mkdirSync(path, { mode: 0o700 });
  else if (!allowExisting) throw Error("Occupied directory");
  const dir = physicalDirectory(path);
  if (dir?.realPath !== path) throw Error("Replaced directory");
  return dir;
}
export async function prepareClaim({
  claim: m,
  transaction,
  hook,
  retry,
}: {
  claim: Managed;
  transaction: EnvironmentStore;
  hook?: PreparationHook | undefined;
  retry?: boolean;
}) {
  const { db, writer } = transaction,
    state = writer.stateDirectory,
    path = m.directory.realPath,
    repo = m.root.realPath;
  let lease: ReturnType<typeof checkoutLease> | undefined;
  const acquire = () => checkoutLease(state, m.directory.binding.directoryId);
  const persist = () => {
    saveManaged(db, m);
    touchWorktree(transaction, m.claim.worktreeId);
  };
  const change = (event: Event) => {
    apply(m, event);
    persist();
  };
  const ready = (event: Event) =>
    db.transaction(() => {
      const current = readManaged(db, m.claim.worktreeId);
      if (
        !current ||
        current.claim.generation !== m.claim.generation ||
        current.claim.operationId !== m.claim.operationId
      )
        throw Error("Replaced generation");
      change(event);
      const round = readRound(db, m.roundId),
        thread = readThread(db, m.claim.threadId);
      if (
        m.claim.operationId === m.firstCommand &&
        round?.attempt.phase.kind === "filed" &&
        round.attempt.phase.gate === "held" &&
        thread &&
        threadDirectory(transaction, thread)
      ) {
        setRoundPhase(transaction, round, { kind: "filed", gate: "eligible" });
        advanceQueue(transaction, m.claim.threadId);
        db.run("INSERT INTO ready_dispatch VALUES(?,?,?)", [
          round.id,
          m.claim.worktreeId,
          m.claim.generation,
        ]);
      }
    })();
  const keepOutput = (token: string, attemptId: AttemptId | null) => {
    const output = attemptId && writerOutput(state, token);
    if (output && attemptId) m.output = { attemptId, ...output };
  };
  async function execute(
    kind: "git" | "setup",
    step: WorktreeChild["step"],
    cwd: string,
    argv: string[],
    input: Buffer = Buffer.alloc(0),
    after?: PreparationPoint,
    attemptId: AttemptId | null = null,
  ) {
    if (
      !matches(m.root) ||
      !matches(m.common) ||
      !m.parent ||
      !matches(m.parent) ||
      (m.location && !matches(m.location)) ||
      (m.disk && !matches(m.disk))
    )
      throw Error("Directory changed");
    lease?.close();
    lease = undefined;
    let started: NonNullable<Managed["active"]> | undefined;
    const r = await runWriter(
      state,
      m.directory.binding.directoryId,
      kind,
      cwd,
      argv,
      input,
      (active) => {
        started = active;
        m.active = active;
        if (kind === "git") apply(m, { kind: "gitStarted", process: active.process });
        recordChild(m, { step, attemptId, process: active.process, exit: { kind: "running" } });
        persist();
        if (kind === "setup") hook?.("setupStarted", m);
      },
      attemptId
        ? {
            KRAKA_WORKTREE_ID: m.claim.worktreeId,
            KRAKA_WORKTREE_GENERATION: m.claim.generation,
            KRAKA_SETUP_ATTEMPT_ID: attemptId,
          }
        : undefined,
    ).catch((error) => {
      // No exit record exists. The child stays recorded as unknown for inspection.
      if (started)
        settleChild(m, started.process.pid, started.process.startedAt, { kind: "unknown" });
      throw error;
    });
    lease = acquire();
    if (after) hook?.(after, m);
    if (kind === "git") apply(m, { kind: "gitExited", process: r.active.process });
    settleChild(m, r.active.process.pid, r.active.process.startedAt, childExit(r));
    keepOutput(r.active.token, attemptId);
    m.active = null;
    persist();
    forgetOutcome(state, r.active.token);
    if (kind === "git" && r.code !== 0) throw Error(`Git exited ${r.code}`);
    return r;
  }
  try {
    if (m.inspection || m.claim.phase.kind === "ready") return;
    if (m.active) {
      const active = m.active,
        exit = await waitForOriginal(state, active);
      if (exit === null) {
        settleChild(m, active.process.pid, active.process.startedAt, { kind: "unknown" });
        throw Error("Unconfirmed writer");
      }
      lease = acquire();
      if (active.kind === "git") apply(m, { kind: "gitExited", process: active.process });
      settleChild(m, active.process.pid, active.process.startedAt, childExit(exit));
      const original = m.claim.phase;
      keepOutput(
        active.token,
        active.kind === "setup" &&
          original.kind === "preparing" &&
          original.script.kind === "started"
          ? original.script.attemptId
          : null,
      );
      m.active = null;
      persist();
      forgetOutcome(state, active.token);
      if (active.kind === "git" && exit.code !== 0) throw Error("Git failed");
      const phase = m.claim.phase;
      if (
        active.kind === "setup" &&
        phase.kind === "preparing" &&
        phase.script.kind === "started"
      ) {
        if (reconcileWorktree(m.claim, observe(m)).action === "inspect")
          throw Error("Checkout changed");
        if (exit.code === 0 && !exit.stopped)
          ready({ kind: "setupPassed", attemptId: phase.script.attemptId });
        else
          change({
            kind: "setupFailed",
            attemptId: phase.script.attemptId,
            reason: setupFailure(exit),
          });
        return;
      }
    }
    lease ??= acquire();
    if (m.claim.phase.kind === "building") {
      const origin = m.claim.phase.origin;
      if (origin.kind === "empty") throw Error("No pinned commit");
      await hook?.("claimed", m);
      // An unrecorded depth is decided before any Git writer runs for this claim.
      const listed = gitRead(repo, "ls-tree", "--name-only", origin.commit, "--", ".gitmodules");
      if (listed.exitCode !== 0) throw Error("Cannot read pinned tree");
      const modules = submodulePlan(m.claim, listed.stdout.length > 0);
      if (modules === "inspect") throw Error("Unrecorded submodule depth");
      if (!m.parent) {
        const parent = dirname(path),
          location = ownDirectory(dirname(parent), true);
        if (m.location && !Bun.deepEquals(m.location, location))
          throw Error("Managed root replaced");
        m.location ??= location;
        m.parent = ownDirectory(parent, true);
        persist();
      }
      const seen = observe(m),
        action = reconcileWorktree(m.claim, seen).action;
      if (
        !["build", "registerCheckout", "recordVerified", "repairUnpublishedCheckout"].includes(
          action,
        )
      )
        throw Error("Ownership unconfirmed");
      if (seen.branch === "absent") {
        const refs = `create refs/heads/${m.claim.branch} ${origin.commit}\ncreate ${ownerRef(m)} ${origin.commit}\n`;
        await execute("git", "branch", repo, ["git", "update-ref", "--stdin"], Buffer.from(refs));
      }
      if (observe(m).branch !== "expected") throw Error("Unexpected ref");
      m.branchOwned = true;
      persist();
      if (!m.disk) {
        m.disk = ownDirectory(path, false);
        persist();
      }
      if (seen.registration === "absent") {
        if (readdirSync(path).length) throw Error("Occupied checkout");
        await execute(
          "git",
          "registration",
          repo,
          ["git", "worktree", "add", "--no-checkout", "--", path, m.claim.branch],
          Buffer.alloc(0),
          "registered",
        );
      }
      if (observe(m).registration !== "owned") throw Error("Unverified registration");
      m.admin = physicalDirectory(gitText(path, "rev-parse", "--absolute-git-dir"));
      persist();
      if (observe(m).disk !== "verifiedCheckout") {
        if (
          gitRead(path, "diff-index", "--cached", "--quiet", origin.commit, "--").exitCode !== 0
        ) {
          if (gitText(path, "ls-files", "-z") || readdirSync(path).some((f) => f !== ".git"))
            throw Error("Partially occupied checkout");
          await execute("git", "checkout", path, ["git", "read-tree", origin.commit]);
        }
        const missing = gitRead(path, "ls-files", "--deleted", "-z");
        if (missing.exitCode !== 0) throw Error("Cannot read index");
        if (missing.stdout.length)
          await execute(
            "git",
            "checkout",
            path,
            ["git", "checkout-index", "-u", "-z", "--stdin"],
            missing.stdout,
          );
      }
      if (modules !== "skip" && exists(join(path, ".gitmodules")))
        await execute("git", "submodules", path, [
          "git",
          "submodule",
          "update",
          "--init",
          ...(modules === "recursive" ? ["--recursive"] : []),
        ]);
      if (reconcileWorktree(m.claim, observe(m)).action !== "recordVerified")
        throw Error("Incomplete checkout");
      change({ kind: "verified" });
    }
    const p = m.claim.phase;
    if (p.kind !== "preparing") return;
    const decision = reconcileWorktree(m.claim, observe(m)).action;
    if (decision === "inspect") throw Error("Checkout changed before setup");
    if (decision === "recordSetupUnknown" && p.script.kind === "started" && !retry) {
      change({ kind: "setupLost", attemptId: p.script.attemptId });
      return;
    }
    if (decision !== "resumeSetup" && !retry) return;
    if (!m.setup) {
      ready({ kind: "skipSetup" });
      return;
    }
    const attemptId =
      retry && p.script.kind === "started"
        ? p.script.attemptId
        : v.parse(AttemptIdSchema, crypto.randomUUID());
    if (!retry) change({ kind: "startSetup", attemptId });
    hook?.("beforeSetup", m);
    const exit = await execute(
      "setup",
      "setup",
      path,
      m.setup,
      Buffer.alloc(0),
      "setupExited",
      attemptId,
    );
    if (exit.code === 0 && !exit.stopped) ready({ kind: "setupPassed", attemptId });
    else change({ kind: "setupFailed", attemptId, reason: setupFailure(exit) });
  } catch {
    const p = m.claim.phase;
    if (p.kind === "preparing" && p.script.kind === "started")
      apply(m, { kind: "setupLost", attemptId: p.script.attemptId });
    m.inspection = true;
    persist();
  } finally {
    lease?.close();
    hook?.("settled", m);
  }
}
export function retryPreparation(
  ctx: CommandContext,
  p: Extract<SignedRequest, { method: "worktree.retrySetup" }>["payload"],
) {
  return recordCommand(
    ctx,
    REQUEST_METHODS.retryWorktreeSetup,
    p,
    { kind: "project", projectId: p.projectId },
    () => {
      const m = readManaged(ctx.transaction.db, p.worktreeId);
      if (!m || m.claim.threadId !== p.threadId || m.claim.projectId !== p.projectId)
        return reject(ctx.commandId, "notFound");
      if (
        m.claim.generation !== p.generation ||
        m.active ||
        m.inspection ||
        observe(m).disk !== "verifiedCheckout"
      )
        return reject(ctx.commandId, "invalidState");
      const result = transitionWorktree(m.claim, {
        ...p,
        kind: "retrySetup",
        operationId: m.claim.operationId,
        attemptId: v.parse(AttemptIdSchema, crypto.randomUUID()),
      });
      if (result.kind !== "ok") return reject(ctx.commandId, "invalidState");
      m.claim = { ...result.value, settings: m.claim.settings };
      saveManaged(ctx.transaction.db, m);
      touchWorktree(ctx.transaction, m.claim.worktreeId);
      return { kind: "worktreeStatus", view: managedView(m) };
    },
  );
}
export async function restoreForInput(
  ctx: CommandContext,
  p: Extract<SignedRequest, { method: "input.send" }>["payload"],
  prepare: (m: Managed) => Promise<void>,
  send: () => CommandReceipt,
) {
  const { db } = ctx.transaction,
    target = { kind: "thread" as const, threadId: p.threadId },
    method = REQUEST_METHODS.sendInput;
  // Ordinary queues keep their existing admission and receipt transaction.
  const addressed = readThread(db, p.threadId);
  // A deleted thread released its binding. It never rebuilds the checkout.
  if (!addressed?.worktreeId || addressed.deletedAt !== undefined) return send();
  const begin = db.transaction(() => {
    const checked = checkCommand(ctx, method, p, target);
    if (checked.receipt) return checked.receipt;
    const thread = readThread(db, p.threadId),
      m = thread?.worktreeId && readManaged(db, thread.worktreeId);
    if (!thread || !m) return null;
    if (m.claim.phase.kind === "absent") {
      const seen = observe(m);
      if (
        seen.disk !== "absent" ||
        seen.registration !== "absent" ||
        seen.child.kind !== "none" ||
        m.inspection
      )
        return null;
      const origin = rebuildSource(m);
      if (!origin) return null;
      const nextGeneration = v.parse(
        WorktreeGenerationSchema,
        String(BigInt(m.claim.generation) + 1n),
      );
      apply(m, { kind: "rebuild", nextGeneration, origin }, ctx.commandId);
      m.disk = null;
      m.admin = null;
      m.branchOwned = false;
      m.children = [];
      delete m.output;
      delete m.cleanup;
      delete m.cleanupFor;
      delete m.removal;
      m.directory.binding.generation = nextGeneration;
      thread.directory = m.directory.binding;
      thread.version = nextVersion(thread.version);
      ctx.transaction.sync.record([{ objectType: "thread", value: thread }]);
      db.run("UPDATE threads SET data=? WHERE id=?", [JSON.stringify(thread), thread.id]);
      saveManaged(db, m);
      touchWorktree(ctx.transaction, m.claim.worktreeId);
    }
    const phase = m.claim.phase;
    if (
      "origin" in phase &&
      phase.origin.prior.kind === "rebuild" &&
      (phase.kind === "building" || phase.kind === "preparing")
    ) {
      db.run("INSERT OR IGNORE INTO restoring_commands VALUES(?,?,?)", [
        ctx.actor.id,
        ctx.commandId,
        checked.intent,
      ]);
      return m;
    }
    return null;
  })();
  if (begin && "commandId" in begin) return begin;
  if (begin) {
    ctx.transaction.sync.notify();
    await prepare(begin);
  }
  return db.transaction(() => {
    const thread = readThread(db, p.threadId);
    const m = thread?.worktreeId && readManaged(db, thread.worktreeId);
    if (!m) return send();
    const phase = m.claim.phase,
      view = managedView(m);
    db.run("DELETE FROM restoring_commands WHERE actor=? AND command=?", [
      ctx.actor.id,
      ctx.commandId,
    ]);
    if (view.availability === "usable") return send();
    const reason =
      phase.kind === "preparing" && phase.script.kind === "failed"
        ? "setupFailed"
        : phase.kind === "absent" &&
            (!exists(m.root.realPath) || view.availability !== "needsInspection")
          ? "sourceUnavailable"
          : "ownershipUnconfirmed";
    return recordCommand(
      ctx,
      method,
      p,
      target,
      () =>
        ({
          kind: "rejected",
          commandId: ctx.commandId,
          failure: {
            kind: "worktreeRestoreFailed",
            threadId: m.claim.threadId,
            worktreeId: m.claim.worktreeId,
            generation: m.claim.generation,
            reason,
            view,
          },
        }) satisfies CommandReceipt,
    );
  })();
}

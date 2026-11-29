import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import * as v from "valibot";
import {
  CommandIdSchema,
  GitObjectIdSchema,
  REQUEST_METHODS,
  type CommandId,
  type CommandReceipt,
  type GitObjectId,
  type SignedRequest,
  type ThreadId,
  type WorktreeRetained,
} from "@kraka/protocol";
import { checkCommand, recordCommand, reject, type FirstSendContext } from "./command-receipts";
import { readThread, type FirstSendStore } from "./first-send-store";
import { exists, gitRead, managedView, matches, observe, pinned } from "./worktree-git";
import { applyWorktreeEvent } from "./worktree-prepare";
import {
  cancelWriter,
  checkoutLease,
  forgetOutcome,
  runWriter,
  waitForOriginal,
} from "./worktree-runner";
import {
  managedAt,
  managedDetail,
  readManaged,
  recordChild,
  saveManaged,
  settleChild,
  touchWorktree,
  worktreeUsers,
  type Managed,
} from "./worktree-storage";
import {
  cancelTarget,
  inspectCleanup,
  transitionWorktree,
  type CleanupInspection,
} from "./worktrees";

type Clean = Extract<SignedRequest, { method: "worktree.clean" }>["payload"];
type Cancel = Extract<SignedRequest, { method: "worktree.cancelSetup" }>["payload"];
type Inspect = Extract<SignedRequest, { method: "worktree.inspect" }>["payload"];
/** A receipt names at most this many protected paths. Any one of them retains the checkout. */
export const retainedPathLimit = 64;
// Each of these in the checkout's administrative directory means Git state cannot be summarized by a clean status.
const unsettledGit = [
  "MERGE_HEAD",
  "CHERRY_PICK_HEAD",
  "REVERT_HEAD",
  "BISECT_LOG",
  "rebase-merge",
  "rebase-apply",
  "sequencer",
  "index.lock",
  "modules",
];
const privateRefs = ["refs/bisect", "refs/worktree", "refs/rewritten"];
function names(cwd: string, ...args: string[]) {
  const read = gitRead(cwd, ...args);
  return read.exitCode === 0 ? read.stdout.toString().split("\0").filter(Boolean) : null;
}
function hasEntries(path: string) {
  try {
    return readdirSync(path).length > 0;
  } catch {
    return false;
  }
}
/** The upstream's current commit is read at its source. Offline, absent or unreadable all stay unknown. */
async function publication(path: string, head: GitObjectId) {
  const branch = gitRead(path, "symbolic-ref", "--quiet", "--short", "HEAD");
  if (branch.exitCode !== 0) return "unknown" as const;
  const name = branch.stdout.toString().trim();
  const setting = (key: string) => {
    const read = gitRead(path, "config", "--get", `branch.${name}.${key}`);
    return read.exitCode === 0 ? read.stdout.toString().trim() : null;
  };
  const remote = setting("remote"),
    merge = setting("merge");
  if (!remote || !merge) return "unknown" as const;
  let tip: GitObjectId | null = null;
  if (remote === ".") tip = pinned(path, merge);
  else {
    const child = Bun.spawn(
      ["git", "--no-optional-locks", "-C", path, "ls-remote", "--", remote, merge],
      {
        stdin: "ignore",
        stdout: "pipe",
        stderr: "ignore",
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
        timeout: 15000,
      },
    );
    const [code, listed] = await Promise.all([child.exited, new Response(child.stdout).text()]);
    if (code !== 0) return "unknown" as const;
    for (const line of listed.split(/\r?\n/)) {
      const [oid, ref] = line.split("\t");
      const parsed = v.safeParse(GitObjectIdSchema, oid);
      if (ref === merge && parsed.success) tip = parsed.output;
    }
  }
  if (!tip) return "unknown" as const;
  const contained = gitRead(path, "merge-base", "--is-ancestor", head, tip).exitCode;
  return contained === 0 ? ("published" as const) : contained === 1 ? "unpublished" : "unknown";
}
function unfinishedRounds(store: FirstSendStore, thread: ThreadId) {
  return (
    store.db
      .query<{ n: number }, [string]>(
        "SELECT COUNT(*) n FROM rounds WHERE json_extract(data,'$.threadId')=? AND json_extract(data,'$.attempt.phase.kind') NOT IN ('finished','endedEarly','notDelivered','handled','interrupted')",
      )
      .get(thread)?.n ?? 0
  );
}
function liveTerminals(store: FirstSendStore, thread: ThreadId) {
  return (
    store.db
      .query<{ n: number }, [string]>(
        "SELECT COUNT(*) n FROM terminal_generations WHERE thread=? AND current=1 AND json_extract(session,'$.kind') IN ('starting','running')",
      )
      .get(thread)?.n ?? 0
  );
}
/** Everything that can be read without leaving this host. `exempt` is the idle binding this request disposes of. Any other binding occupies the checkout. */
export function inspectLocal(
  store: FirstSendStore,
  m: Managed,
  exempt: ThreadId | null,
): CleanupInspection {
  const unreadable = { kind: "unreadable" } as const;
  const path = m.directory.realPath,
    seen = observe(m);
  if (
    m.inspection ||
    seen.disk !== "verifiedCheckout" ||
    seen.registration !== "owned" ||
    seen.branch !== "expected" ||
    !m.admin ||
    !matches(m.admin) ||
    (m.location && !matches(m.location))
  )
    return unreadable;
  const users = worktreeUsers(store.db, m.claim.worktreeId);
  // The claimant row is history. A missing one leaves the checkout without a known owner.
  if (!readThread(store.db, m.claim.threadId)) return unreadable;
  const occupied =
    m.active !== null ||
    users.some(
      (id) => id !== exempt || unfinishedRounds(store, id) > 0 || liveTerminals(store, id) > 0,
    );
  const admin = m.admin.realPath;
  if (
    unsettledGit.some((name) => existsSync(join(admin, name))) ||
    privateRefs.some((name) => hasEntries(join(admin, name)))
  )
    return unreadable;
  const head = pinned(path, "HEAD");
  // Assume-unchanged and skip-worktree entries hide edits from every status command.
  const flags = names(path, "ls-files", "-v", "-z"),
    staged = names(path, "diff-index", "--cached", "--name-only", "-z", "HEAD", "--"),
    unstaged = names(path, "diff-files", "--name-only", "-z", "--"),
    untracked = names(path, "ls-files", "--others", "--exclude-standard", "--directory", "-z"),
    ignored = names(
      path,
      "ls-files",
      "--others",
      "--ignored",
      "--exclude-standard",
      "--directory",
      "-z",
    );
  if (
    !head ||
    !flags ||
    !staged ||
    !unstaged ||
    !untracked ||
    !ignored ||
    flags.some((entry) => !entry.startsWith("H "))
  )
    return unreadable;
  return {
    kind: "inspected",
    head,
    occupied,
    staged,
    unstaged,
    untracked,
    ignored,
    publication: "unknown",
  };
}
/** Add the upstream proof only when nothing local already retains the checkout. */
export async function inspectCheckout(
  store: FirstSendStore,
  m: Managed,
  exempt: ThreadId | null,
): Promise<CleanupInspection> {
  const local = inspectLocal(store, m, exempt);
  if (local.kind !== "inspected" || !local.head) return local;
  const quiet =
    !local.occupied &&
    !local.staged.length &&
    !local.unstaged.length &&
    !local.untracked.length &&
    !local.ignored.length;
  return quiet
    ? { ...local, publication: await publication(m.directory.realPath, local.head) }
    : local;
}
function bounded(reason: WorktreeRetained): WorktreeRetained {
  if (reason.kind !== "files") return reason;
  const [first, ...rest] = reason.paths;
  return { kind: "files", paths: [first, ...rest.slice(0, retainedPathLimit - 1)] };
}
export type CleanupOutcome =
  | { kind: "removed"; previousHead: GitObjectId | null }
  | { kind: "retained"; reason: WorktreeRetained }
  | { kind: "invalidState" };
class Retained extends Error {
  constructor(readonly reason: WorktreeRetained) {
    super("Checkout retained");
  }
}
const cleaning = new Map<string, Promise<CleanupOutcome>>();
/** Requests that arrive together share one running cleanup of a checkout. */
export function removeCheckout(
  store: FirstSendStore,
  worktreeId: string,
  operationId: CommandId,
  exempt: ThreadId | null,
) {
  const running = cleaning.get(worktreeId);
  if (running) return running;
  const work = removeOnce(store, worktreeId, operationId, exempt).finally(() =>
    cleaning.delete(worktreeId),
  );
  cleaning.set(worktreeId, work);
  return work;
}
async function removeOnce(
  store: FirstSendStore,
  worktreeId: string,
  operationId: CommandId,
  exempt: ThreadId | null,
): Promise<CleanupOutcome> {
  const { db, writer } = store,
    state = writer.stateDirectory;
  const m = readManaged(db, worktreeId);
  if (!m) return { kind: "invalidState" };
  const directoryId = m.directory.binding.directoryId,
    path = m.directory.realPath,
    repo = m.root.realPath;
  const settle = (outcome: CleanupOutcome) => {
    if (outcome.kind === "invalidState") delete m.cleanup;
    else m.cleanup = outcome;
    delete m.cleanupFor;
    db.transaction(() => {
      saveManaged(db, m);
      db.run("DELETE FROM worktree_cleanups WHERE worktree=?", [worktreeId]);
      touchWorktree(store, worktreeId);
    })();
    return outcome;
  };
  const retained = (reason: WorktreeRetained) =>
    settle({ kind: "retained", reason: bounded(reason) });
  if (m.claim.phase.kind === "absent") {
    // Already removed. Its recorded result stays as it is.
    db.run("DELETE FROM worktree_cleanups WHERE worktree=?", [worktreeId]);
    return { kind: "invalidState" };
  }
  if (m.claim.phase.kind !== "ready" || m.active)
    return retained({ kind: m.active ? "occupied" : "uncertain" });
  let lease: ReturnType<typeof checkoutLease> | undefined;
  let started: NonNullable<Managed["active"]> | undefined;
  try {
    try {
      lease = checkoutLease(state, directoryId);
    } catch {
      // Another operation holds the directory. Nothing was inspected or changed.
      return retained({ kind: "occupied" });
    }
    const first = transitionWorktree(m.claim, {
      kind: "clean",
      generation: m.claim.generation,
      operationId,
      inspection: await inspectCheckout(store, m, exempt),
    });
    if (first.kind === "rejected")
      return "protection" in first ? retained(first.protection) : settle({ kind: "invalidState" });
    m.claim = { ...first.value, settings: m.claim.settings };
    saveManaged(db, m);
    touchWorktree(store, worktreeId);
    const checked = first.value.phase.kind === "removing" ? first.value.phase.checkedHead : null;
    lease.close();
    lease = undefined;
    const exit = await runWriter(
      state,
      directoryId,
      "git",
      repo,
      ["git", "worktree", "remove", "--", path],
      Buffer.alloc(0),
      (active) => {
        // The removal process now holds the exclusive lease and has no permit yet.
        // Reread every local protection. The upstream proof stands while HEAD is unchanged.
        const again = inspectLocal(store, m, exempt);
        const verdict = inspectCleanup(
          again.kind === "inspected" ? { ...again, publication: "published" } : again,
        );
        if (verdict.kind === "keep") throw new Retained(verdict.reason);
        if (verdict.head !== checked) throw new Retained({ kind: "uncertain" });
        started = active;
        m.active = active;
        applyWorktreeEvent(m, { kind: "gitStarted", process: active.process });
        recordChild(m, {
          step: "removal",
          attemptId: null,
          process: active.process,
          exit: { kind: "running" },
        });
        saveManaged(db, m);
      },
    );
    lease = checkoutLease(state, directoryId);
    applyWorktreeEvent(m, { kind: "gitExited", process: exit.active.process });
    settleChild(m, exit.active.process.pid, exit.active.process.startedAt, {
      kind: "exited",
      code: exit.code,
    });
    m.active = null;
    started = undefined;
    forgetOutcome(state, exit.active.token);
    const after = observe(m);
    if (after.disk === "absent" && after.registration === "absent" && !exists(path)) {
      applyWorktreeEvent(m, { kind: "removed" });
      m.disk = null;
      m.admin = null;
      return settle({ kind: "removed", previousHead: checked });
    }
    if (after.disk === "verifiedCheckout" && after.registration === "owned") {
      applyWorktreeEvent(m, { kind: "retain" });
      return retained({ kind: "uncertain" });
    }
    // One side remains. Nothing here proves which process should finish the removal.
    m.inspection = true;
    return retained({ kind: "uncertain" });
  } catch (error) {
    if (started) {
      // The removal writer left no exit proof. Keep the claim in removing for inspection.
      settleChild(m, started.process.pid, started.process.startedAt, { kind: "unknown" });
      m.inspection = true;
      return retained({ kind: "uncertain" });
    }
    if (m.claim.phase.kind === "removing") applyWorktreeEvent(m, { kind: "retain" });
    return retained(error instanceof Retained ? error.reason : { kind: "uncertain" });
  } finally {
    lease?.close();
  }
}
function owns(store: FirstSendStore, m: Managed, p: Pick<Clean, "projectId" | "threadId">) {
  return (
    m.claim.projectId === p.projectId &&
    (m.claim.threadId === p.threadId ||
      worktreeUsers(store.db, m.claim.worktreeId).includes(p.threadId))
  );
}
/** The receipt reports removal as absent with its previous HEAD, or the first protection that retained the checkout. */
export async function cleanWorktree(ctx: FirstSendContext, p: Clean): Promise<CommandReceipt> {
  const { db } = ctx.transaction,
    method = REQUEST_METHODS.cleanWorktree,
    target = { kind: "project" as const, projectId: p.projectId };
  const prior = checkCommand(ctx, method, p, target).receipt;
  if (prior) return prior;
  const m = readManaged(db, p.worktreeId);
  const refuse = (kind: "notFound" | "invalidState" | "idConflict") =>
    recordCommand(ctx, method, p, target, () => reject(ctx.commandId, kind));
  if (!m || !owns(ctx.transaction, m, p)) return refuse("notFound");
  if (m.claim.generation !== p.generation) return refuse("idConflict");
  // The removal took this command's ID. A retry after a lost receipt reads the same result.
  if (m.claim.phase.kind === "absent" && m.claim.operationId === ctx.commandId)
    return recordCommand(ctx, method, p, target, () => ({
      kind: "worktreeStatus",
      view: managedView(m),
      detail: managedDetail(db, m),
    }));
  if (m.claim.phase.kind !== "ready") return refuse("invalidState");
  const outcome = await removeCheckout(ctx.transaction, p.worktreeId, ctx.commandId, p.threadId);
  return recordCommand(ctx, method, p, target, () => {
    const current = readManaged(db, p.worktreeId);
    if (!current || outcome.kind === "invalidState") return reject(ctx.commandId, "invalidState");
    const view = managedView(current),
      detail = managedDetail(db, current);
    return outcome.kind === "removed"
      ? { kind: "worktreeStatus", view, detail }
      : { kind: "worktreeRetained", view, reason: outcome.reason, detail };
  });
}
/** A stopped, replaced or mismatched attempt is left alone and the request is refused. */
export async function cancelPreparation(ctx: FirstSendContext, p: Cancel): Promise<CommandReceipt> {
  const { db } = ctx.transaction,
    method = REQUEST_METHODS.cancelWorktreeSetup,
    target = { kind: "project" as const, projectId: p.projectId };
  const prior = checkCommand(ctx, method, p, target).receipt;
  if (prior) return prior;
  const m = readManaged(db, p.worktreeId);
  const refuse = (kind: "notFound" | "invalidState" | "idConflict") =>
    recordCommand(ctx, method, p, target, () => reject(ctx.commandId, kind));
  if (!m || !owns(ctx.transaction, m, p)) return refuse("notFound");
  const selected = cancelTarget(m.claim, m.active, p);
  if (selected.kind === "none")
    return refuse(selected.reason === "idConflict" ? "idConflict" : "invalidState");
  const active = m.active;
  if (!active || !(await cancelWriter(active))) return refuse("invalidState");
  return recordCommand(ctx, method, p, target, () => {
    const current = readManaged(db, p.worktreeId) ?? m;
    return {
      kind: "worktreeStatus",
      view: managedView(current),
      detail: managedDetail(db, current),
    };
  });
}
/** Reads are not recorded. A path resolves only when it is the registered directory of a claim in this project. */
export function inspectWorktree(ctx: FirstSendContext, p: Inspect): CommandReceipt {
  const { actor, transaction, commandId } = ctx,
    target = { kind: "project" as const, projectId: p.projectId };
  if (
    actor.environmentId !== transaction.writer.environmentId ||
    !actor.allows("thread.view", target)
  )
    return {
      kind: "rejected",
      commandId,
      failure: { kind: "missingPermission", permission: "thread.view", target },
    };
  const m =
    p.target.kind === "worktree"
      ? readManaged(transaction.db, p.target.worktreeId)
      : managedAt(transaction.db, p.target.path);
  if (!m || m.claim.projectId !== p.projectId) return reject(commandId, "notFound");
  return {
    kind: "accepted",
    commandId,
    result: {
      kind: "worktreeStatus",
      view: managedView(m),
      detail: managedDetail(transaction.db, m),
    },
  };
}
/** A restart finds a claim in removing. Wait for its recorded Git writer, then record what the disk and registry prove. */
async function reconcileRemoval(store: FirstSendStore, worktreeId: string) {
  const { db, writer } = store,
    state = writer.stateDirectory;
  const m = readManaged(db, worktreeId);
  if (!m || m.claim.phase.kind !== "removing" || m.inspection) return;
  const save = () =>
    db.transaction(() => {
      saveManaged(db, m);
      touchWorktree(store, worktreeId);
    })();
  if (m.active) {
    const active = m.active,
      exit = await waitForOriginal(state, active);
    if (exit === null) {
      // Nothing proves the removal process stopped. The claim stays in removing for inspection.
      settleChild(m, active.process.pid, active.process.startedAt, { kind: "unknown" });
      m.inspection = true;
      m.cleanup = { kind: "retained", reason: { kind: "uncertain" } };
      return save();
    }
    applyWorktreeEvent(m, { kind: "gitExited", process: active.process });
    settleChild(m, active.process.pid, active.process.startedAt, {
      kind: "exited",
      code: exit.code,
    });
    m.active = null;
    forgetOutcome(state, active.token);
  }
  const checked = m.claim.phase.checkedHead,
    seen = observe(m);
  if (seen.disk === "absent" && seen.registration === "absent") {
    applyWorktreeEvent(m, { kind: "removed" });
    m.disk = null;
    m.admin = null;
    m.cleanup = { kind: "removed", previousHead: checked };
    delete m.cleanupFor;
    db.run("DELETE FROM worktree_cleanups WHERE worktree=?", [worktreeId]);
  } else if (seen.disk === "verifiedCheckout" && seen.registration === "owned") {
    // Both sides remain. The checkout returns to ready and any pending cleanup inspects it again.
    applyWorktreeEvent(m, { kind: "retain" });
    m.cleanup = { kind: "retained", reason: { kind: "uncertain" } };
  } else {
    m.inspection = true;
    m.cleanup = { kind: "retained", reason: { kind: "uncertain" } };
  }
  save();
}
/** Settle interrupted removals, then start or resume the cleanup that a deleted thread left pending. */
export async function resumeCleanups(store: FirstSendStore) {
  for (const { id } of store.db
    .query<{ id: string }, []>(
      "SELECT id FROM managed_worktrees WHERE json_extract(data,'$.claim.phase.kind')='removing'",
    )
    .all())
    await reconcileRemoval(store, id);
  await Promise.all(pendingCleanups(store));
}
function pendingCleanups(store: FirstSendStore) {
  return store.db
    .query<{ worktree: string; operation: string }, []>(
      "SELECT worktree,operation FROM worktree_cleanups",
    )
    .all()
    .map(({ worktree, operation }) =>
      removeCheckout(
        store,
        worktree,
        v.parse(CommandIdSchema, operation),
        readManaged(store.db, worktree)?.cleanupFor ?? null,
      ),
    );
}
/** Background checkout work the writer must finish before it closes. */
export class WorktreeLifecycle {
  private readonly work = new Set<Promise<unknown>>();
  /** The writer installs its preparation runner here. A retry continues on the original directory. */
  retry?: (claim: Managed) => unknown;
  constructor(private readonly store: FirstSendStore) {}
  get draining() {
    return this.work.values();
  }
  track<T>(work: Promise<T>) {
    this.work.add(work);
    void work.then(
      () => this.work.delete(work),
      () => this.work.delete(work),
    );
    return work;
  }
  clean(worktreeId: string, operationId: CommandId, exempt: ThreadId | null) {
    return this.track(removeCheckout(this.store, worktreeId, operationId, exempt));
  }
  resume() {
    void this.track(resumeCleanups(this.store)).catch(() => {});
  }
}

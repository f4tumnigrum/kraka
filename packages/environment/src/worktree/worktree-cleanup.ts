import { existsSync, readdirSync } from "node:fs";
import { rm } from "node:fs/promises";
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
import {
  checkCommand,
  recordCommand,
  reject,
  type CommandContext,
} from "../store/command-receipts";
import { readThread, type EnvironmentStore } from "../store/store";
import { exists, gitRead, managedView, matches, observe, pinned } from "./worktree-git";
import { applyWorktreeEvent } from "./worktree-prepare";
import {
  cancelWriter,
  checkoutLease,
  forgetOutcome,
  runWriter,
  waitForOriginal,
  writerOutput,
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
export const retainedPathLimit = 64;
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
function unfinishedRounds(store: EnvironmentStore, thread: ThreadId) {
  return (
    store.db
      .query<{ n: number }, [string]>(
        "SELECT COUNT(*) n FROM rounds WHERE json_extract(data,'$.threadId')=? AND json_extract(data,'$.attempt.phase.kind') NOT IN ('finished','endedEarly','notDelivered','handled','interrupted')",
      )
      .get(thread)?.n ?? 0
  );
}
function liveTerminals(store: EnvironmentStore, thread: ThreadId) {
  return (
    store.db
      .query<{ n: number }, [string]>(
        "SELECT COUNT(*) n FROM terminal_generations WHERE thread=? AND current=1 AND json_extract(session,'$.kind') IN ('starting','running')",
      )
      .get(thread)?.n ?? 0
  );
}
export function inspectLocal(
  store: EnvironmentStore,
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
export async function inspectCheckout(
  store: EnvironmentStore,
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
type RemovalError = { code: string; path: string | null; detail: string };
export type CleanupOutcome =
  | { kind: "removed"; previousHead: GitObjectId | null }
  | { kind: "retained"; reason: WorktreeRetained }
  | { kind: "pending" }
  | { kind: "invalidState" };
class Retained extends Error {
  constructor(readonly reason: WorktreeRetained) {
    super("Checkout retained");
  }
}
export const leftoverFileLimit = 256;
const cleaning = new Map<string, Promise<CleanupOutcome>>();
export function removeCheckout(
  store: EnvironmentStore,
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
function attempted(m: Managed, lastError?: RemovalError) {
  m.removal = {
    attempts: m.removal?.attempts ?? 1,
    ...(lastError && { lastError }),
  };
}
function reported(failure: RemovalError | null | undefined) {
  if (!failure) return {};
  const message = failure.detail.trim().slice(-1024);
  return {
    lastError: {
      code: failure.code || "unknown",
      path: failure.path || null,
      ...(message && { message }),
    },
  };
}
function settle(
  store: EnvironmentStore,
  m: Managed,
  operationId: CommandId,
  outcome: CleanupOutcome,
  refusal: RemovalError | null = null,
): CleanupOutcome {
  const { db } = store,
    worktreeId = m.claim.worktreeId;
  if (outcome.kind === "invalidState") delete m.cleanup;
  else if (outcome.kind === "pending")
    m.cleanup = {
      kind: "pending",
      ...(m.removal && { attempts: m.removal.attempts }),
      ...reported(m.removal?.lastError),
    };
  else {
    m.cleanup =
      outcome.kind === "retained"
        ? { kind: "retained", reason: bounded(outcome.reason), ...reported(refusal) }
        : outcome;
    delete m.cleanupFor;
  }
  db.transaction(() => {
    saveManaged(db, m);
    if (outcome.kind === "pending")
      db.run("INSERT OR REPLACE INTO worktree_cleanups VALUES(?,?,?)", [
        worktreeId,
        m.claim.generation,
        operationId,
      ]);
    else db.run("DELETE FROM worktree_cleanups WHERE worktree=?", [worktreeId]);
    touchWorktree(store, worktreeId);
  })();
  return outcome;
}
function leftoverRemovable(m: Managed, checked: GitObjectId | null) {
  if (!checked || !m.disk || !matches(m.disk)) return false;
  const repo = m.root.realPath,
    root = m.directory.realPath;
  const tree = gitRead(repo, "ls-tree", "-r", "-z", checked);
  if (tree.exitCode !== 0) return false;
  const blobs = new Map<string, string>();
  for (const entry of tree.stdout.toString().split("\0")) {
    const [meta, path] = entry.split("\t");
    const [mode, type, oid] = (meta ?? "").split(" ");
    if (path && oid && type === "blob" && mode !== "120000") blobs.set(path, oid);
  }
  let files = 0;
  const walk = (directory: string, prefix: string): boolean => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const relative = prefix + entry.name,
        absolute = join(directory, entry.name);
      if (entry.isDirectory()) {
        if (!walk(absolute, relative + "/")) return false;
        continue;
      }
      if (relative === ".git" && entry.isFile()) continue;
      const expected = blobs.get(relative);
      if (!entry.isFile() || !expected || ++files > leftoverFileLimit) return false;
      const hashed = gitRead(repo, "hash-object", `--path=${relative}`, "--", absolute);
      if (hashed.exitCode !== 0 || hashed.stdout.toString().trim() !== expected) return false;
    }
    return true;
  };
  try {
    return walk(root, "");
  } catch {
    return false;
  }
}
async function concludeRemoval(
  store: EnvironmentStore,
  m: Managed,
  operationId: CommandId,
  git: RemovalError | null,
): Promise<CleanupOutcome> {
  const path = m.directory.realPath,
    phase = m.claim.phase,
    checked = phase.kind === "removing" ? phase.checkedHead : null,
    seen = observe(m);
  const removed = () => {
    applyWorktreeEvent(m, { kind: "removed" });
    m.disk = null;
    m.admin = null;
    return settle(store, m, operationId, { kind: "removed", previousHead: checked });
  };
  const inspect = (failure: RemovalError | null) => {
    if (failure) attempted(m, failure);
    m.inspection = true;
    return settle(
      store,
      m,
      operationId,
      { kind: "retained", reason: { kind: "uncertain" } },
      failure,
    );
  };
  if (seen.registration === "absent" && !exists(path)) return removed();
  if (seen.disk === "verifiedCheckout" && seen.registration === "owned") {
    if (git) attempted(m, git);
    applyWorktreeEvent(m, { kind: "retain" });
    return settle(store, m, operationId, { kind: "retained", reason: { kind: "uncertain" } }, git);
  }
  if (seen.registration !== "absent") return inspect(git);
  if (!leftoverRemovable(m, checked))
    return inspect(git ?? { code: "leftoverUnproven", path, detail: "" });
  try {
    await rm(path, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
  } catch (error) {
    const failure = error as NodeJS.ErrnoException;
    attempted(m, {
      code: failure.code ?? "unknown",
      path: failure.path ?? path,
      detail: [git?.detail, failure.message].filter(Boolean).join("\n").slice(-2048),
    });
    return settle(store, m, operationId, { kind: "pending" });
  }
  return exists(path)
    ? (attempted(m, { code: "stillPresent", path, detail: git?.detail ?? "" }),
      settle(store, m, operationId, { kind: "pending" }))
    : removed();
}
async function removeOnce(
  store: EnvironmentStore,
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
  const retained = (reason: WorktreeRetained) =>
    settle(store, m, operationId, { kind: "retained", reason });
  if (m.claim.phase.kind === "absent") {
    db.run("DELETE FROM worktree_cleanups WHERE worktree=?", [worktreeId]);
    return { kind: "invalidState" };
  }
  if (m.claim.phase.kind === "removing")
    return m.cleanup?.kind === "pending"
      ? { kind: "pending" }
      : { kind: "retained", reason: { kind: "uncertain" } };
  if (m.claim.phase.kind !== "ready" || m.active)
    return retained({ kind: m.active ? "occupied" : "uncertain" });
  let lease: ReturnType<typeof checkoutLease> | undefined;
  let started: NonNullable<Managed["active"]> | undefined;
  try {
    try {
      lease = checkoutLease(state, directoryId);
    } catch {
      return retained({ kind: "occupied" });
    }
    const first = transitionWorktree(m.claim, {
      kind: "clean",
      generation: m.claim.generation,
      operationId,
      inspection: await inspectCheckout(store, m, exempt),
    });
    if (first.kind === "rejected")
      return "protection" in first
        ? retained(first.protection)
        : settle(store, m, operationId, { kind: "invalidState" });
    m.claim = { ...first.value, settings: m.claim.settings };
    m.removal = { attempts: (m.removal?.attempts ?? 0) + 1 };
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
      undefined,
      true,
    );
    lease = checkoutLease(state, directoryId);
    applyWorktreeEvent(m, { kind: "gitExited", process: exit.active.process });
    settleChild(m, exit.active.process.pid, exit.active.process.startedAt, {
      kind: "exited",
      code: exit.code,
    });
    const said = writerOutput(state, exit.active.token)?.text.trim() ?? "";
    m.active = null;
    started = undefined;
    forgetOutcome(state, exit.active.token);
    return await concludeRemoval(
      store,
      m,
      operationId,
      exit.code === 0 ? null : { code: `git exit ${exit.code}`, path, detail: said.slice(-2048) },
    );
  } catch (error) {
    if (started) {
      settleChild(m, started.process.pid, started.process.startedAt, { kind: "unknown" });
      m.inspection = true;
      return retained({ kind: "uncertain" });
    }
    if (m.claim.phase.kind === "removing" && !m.claim.gitChild)
      applyWorktreeEvent(m, { kind: "retain" });
    return retained(error instanceof Retained ? error.reason : { kind: "uncertain" });
  } finally {
    lease?.close();
  }
}
function owns(store: EnvironmentStore, m: Managed, p: Pick<Clean, "projectId" | "threadId">) {
  return (
    m.claim.projectId === p.projectId &&
    (m.claim.threadId === p.threadId ||
      worktreeUsers(store.db, m.claim.worktreeId).includes(p.threadId))
  );
}
export async function cleanWorktree(ctx: CommandContext, p: Clean): Promise<CommandReceipt> {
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
      : {
          kind: "worktreeRetained",
          view,
          reason: outcome.kind === "retained" ? bounded(outcome.reason) : { kind: "uncertain" },
          detail,
        };
  });
}
export async function cancelPreparation(ctx: CommandContext, p: Cancel): Promise<CommandReceipt> {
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
export function inspectWorktree(ctx: CommandContext, p: Inspect): CommandReceipt {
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
async function reconcileRemoval(store: EnvironmentStore, worktreeId: string) {
  const { db, writer } = store,
    state = writer.stateDirectory;
  const m = readManaged(db, worktreeId);
  if (!m || m.claim.phase.kind !== "removing" || m.inspection) return;
  if (m.active) {
    const active = m.active,
      exit = await waitForOriginal(state, active);
    if (exit === null) {
      settleChild(m, active.process.pid, active.process.startedAt, { kind: "unknown" });
      m.inspection = true;
      settle(store, m, m.claim.operationId, { kind: "retained", reason: { kind: "uncertain" } });
      return;
    }
    applyWorktreeEvent(m, { kind: "gitExited", process: active.process });
    settleChild(m, active.process.pid, active.process.startedAt, {
      kind: "exited",
      code: exit.code,
    });
    m.active = null;
    forgetOutcome(state, active.token);
  }
  if (m.cleanup?.kind === "pending" && m.removal)
    m.removal = { ...m.removal, attempts: m.removal.attempts + 1 };
  let lease: ReturnType<typeof checkoutLease> | undefined;
  try {
    lease = checkoutLease(state, m.directory.binding.directoryId);
    await concludeRemoval(store, m, m.claim.operationId, null);
  } catch {
  } finally {
    lease?.close();
  }
}
export async function resumeCleanups(store: EnvironmentStore) {
  for (const { id } of store.db
    .query<{ id: string }, []>(
      "SELECT id FROM managed_worktrees WHERE json_extract(data,'$.claim.phase.kind')='removing'",
    )
    .all())
    await reconcileRemoval(store, id);
  await Promise.all(
    store.db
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
      ),
  );
}
export class WorktreeLifecycle {
  private readonly work = new Set<Promise<unknown>>();
  retry?: (claim: Managed) => unknown;
  constructor(private readonly store: EnvironmentStore) {}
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

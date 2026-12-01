import { accessSync, constants } from "node:fs";
import { join } from "node:path";
import { physicalDirectory } from "../project/project-directory";
import * as v from "valibot";
import {
  WorktreeSelectionSchema,
  WorktreeSourceSelectionSchema,
  WorktreeGenerationSchema,
  type Project,
  type WorktreeSource,
  type ThreadId,
  type WorktreeId,
  type RoundId,
  type SignedRequest,
} from "@kraka/protocol";
import { settingsSnapshot } from "../settings/setting-store";
import { readProject } from "../store/first-send-store";
import { recordCommand, reject, type FirstSendContext } from "../store/command-receipts";
import { REQUEST_METHODS } from "@kraka/protocol";
import {
  commonDirectory,
  exists,
  gitRead,
  pinned,
  selectedCommit,
  validBranch,
} from "./worktree-git";
import {
  hashId,
  registeredRoot,
  policySnapshot,
  readManaged,
  saveManaged,
  selection,
  selectionLifetimeMs,
} from "./worktree-storage";
import { resolveNewWork, type NewWorkRefs } from "./new-work";
import { reserveWorktree } from "./worktrees";
import { managedView } from "./worktree-git";
type Prepare = Extract<SignedRequest, { method: "worktree.prepare" }>["payload"];
type PrepareFromCheckout = Extract<
  SignedRequest,
  { method: "worktree.prepareFromCheckout" }
>["payload"];
const uuid = v.pipe(
  v.string(),
  v.uuid("Expected worktree UUID"),
  v.regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i),
);
export function writableDirectory(path: string) {
  const physical = physicalDirectory(path);
  if (!physical) return null;
  try {
    accessSync(physical.realPath, constants.W_OK | constants.X_OK);
    return physical;
  } catch {
    return null;
  }
}
export function selectWorktreeBase(ctx: FirstSendContext, payload: Prepare) {
  return recordCommand(
    ctx,
    REQUEST_METHODS.prepareWorktree,
    payload,
    { kind: "project", projectId: payload.projectId },
    () => {
      const { db } = ctx.transaction;
      const { projectId, worktreeId, branch, baseRef } = payload;
      if ("threadId" in payload) {
        const m = readManaged(db, worktreeId);
        if (!m || m.claim.threadId !== payload.threadId || m.claim.projectId !== projectId)
          return reject(ctx.commandId, "notFound");
        if (
          m.claim.branch !== branch ||
          (baseRef !== null &&
            (!("origin" in m.claim.phase) ||
              !("ref" in m.claim.phase.origin) ||
              m.claim.phase.origin.ref !== baseRef))
        )
          return reject(ctx.commandId, "idConflict");
        return { kind: "worktreeStatus", view: managedView(m) };
      }
      if (!v.is(uuid, worktreeId) || !baseRef) return reject(ctx.commandId, "invalidState");
      const old = selection(db, ctx.actor.id, projectId, worktreeId);
      if (old)
        return old.kind === "worktreeBaseSelected" &&
          old.branch === branch &&
          old.baseRef === baseRef
          ? old
          : reject(ctx.commandId, "idConflict");
      if (readManaged(db, worktreeId)) return reject(ctx.commandId, "idConflict");
      const project = readProject(db, projectId);
      const root =
        project && project.environmentId === ctx.actor.environmentId && registeredRoot(db, project);
      if (!root) return reject(ctx.commandId, "notFound");
      const commit = selectedCommit(root.realPath, baseRef);
      if (!commit || (branch !== null && !validBranch(root.realPath, branch)))
        return reject(ctx.commandId, "invalidState");
      const result = v.parse(WorktreeSelectionSchema, {
        kind: "worktreeBaseSelected",
        projectId,
        worktreeId,
        branch,
        baseRef,
        commit,
      });
      db.run("INSERT OR REPLACE INTO worktree_selections VALUES(?,?,?,?,?)", [
        ctx.actor.id,
        projectId,
        worktreeId,
        JSON.stringify(result),
        Date.now() + selectionLifetimeMs,
      ]);
      return result;
    },
  );
}
function projectRefs(root: string): NewWorkRefs {
  return {
    resolve: (ref) => selectedCommit(root, ref),
    head: () => pinned(root, "HEAD"),
    validBranch: (name) => validBranch(root, name),
    branchExists(name) {
      const code = gitRead(root, "show-ref", "--exists", `refs/heads/${name}`).exitCode;
      return code === 0 ? true : code === 2 ? false : null;
    },
  };
}
function projectTarget(project: Project) {
  return {
    kind: "project" as const,
    environmentId: project.environmentId,
    projectId: project.id,
  };
}
/** The settings address of a new claim. The checkout context is the selected source, if any. */
function newWorkAddress(project: Project, source: WorktreeSource | null) {
  const target = projectTarget(project);
  return {
    target,
    checkout: source
      ? { ...target, kind: "checkout" as const, worktreeId: source.worktreeId }
      : null,
  };
}
/** Record the source checkout for the next thread.start of this worktree ID. Nothing is claimed yet. */
export function selectWorktreeSource(ctx: FirstSendContext, payload: PrepareFromCheckout) {
  return recordCommand(
    ctx,
    REQUEST_METHODS.prepareWorktreeFromCheckout,
    payload,
    { kind: "project", projectId: payload.projectId },
    () => {
      const { db } = ctx.transaction;
      const { projectId, worktreeId, branch, baseRef, source } = payload;
      if (!v.is(uuid, worktreeId)) return reject(ctx.commandId, "invalidState");
      const old = selection(db, ctx.actor.id, projectId, worktreeId);
      if (old)
        return old.kind === "worktreeSourceSelected" &&
          old.branch === branch &&
          old.baseRef === baseRef &&
          old.source.worktreeId === source.worktreeId &&
          old.source.generation === source.generation
          ? old
          : reject(ctx.commandId, "idConflict");
      if (readManaged(db, worktreeId)) return reject(ctx.commandId, "idConflict");
      const project = readProject(db, projectId);
      const root =
        project && project.environmentId === ctx.actor.environmentId && registeredRoot(db, project);
      if (!project || !root) return reject(ctx.commandId, "notFound");
      const from = readManaged(db, source.worktreeId);
      if (
        !from ||
        from.claim.projectId !== projectId ||
        from.claim.environmentId !== project.environmentId
      )
        return reject(ctx.commandId, "notFound");
      if (from.directory.binding.generation !== source.generation)
        return reject(ctx.commandId, "idConflict");
      // The same verified directory the settings reader uses must be usable now.
      if (
        !settingsSnapshot(ctx.transaction, newWorkAddress(project, source)) ||
        (baseRef !== null && !selectedCommit(root.realPath, baseRef)) ||
        (branch !== null && !validBranch(root.realPath, branch))
      )
        return reject(ctx.commandId, "invalidState");
      const result = v.parse(WorktreeSourceSelectionSchema, {
        kind: "worktreeSourceSelected",
        projectId,
        worktreeId,
        branch,
        baseRef,
        source,
      });
      db.run("INSERT OR REPLACE INTO worktree_selections VALUES(?,?,?,?,?)", [
        ctx.actor.id,
        projectId,
        worktreeId,
        JSON.stringify(result),
        Date.now() + selectionLifetimeMs,
      ]);
      return result;
    },
  );
}
export function acceptIsolatedStart({
  actor,
  commandId,
  project,
  threadId,
  roundId,
  worktreeId,
  selectedOrigin,
  transaction,
}: FirstSendContext & {
  project: Project;
  threadId: ThreadId;
  roundId: RoundId;
  worktreeId: WorktreeId;
  selectedOrigin: ReturnType<typeof selection>;
}) {
  const { db, writer } = transaction;
  const root = registeredRoot(db, project);
  if (!root) return null;
  const existing = readManaged(db, worktreeId);
  // Naming an existing checkout shares it. The claim stays with the thread that created it.
  if (existing)
    return existing.claim.projectId === project.id &&
      existing.claim.environmentId === project.environmentId &&
      existing.claim.phase.kind === "ready" &&
      existing.cleanup?.kind !== "pending" &&
      managedView(existing).availability === "usable"
      ? existing.directory.binding
      : null;
  if (!v.is(uuid, worktreeId)) return null;
  const source = selectedOrigin?.kind === "worktreeSourceSelected" ? selectedOrigin.source : null;
  const from = source && readManaged(db, source.worktreeId);
  if (source && (!from || from.claim.projectId !== project.id)) return null;
  const address = newWorkAddress(project, source);
  const refs = projectRefs(root.realPath);
  const resolve = (committed: ReturnType<typeof settingsSnapshot>) => {
    if (!committed) return null;
    const { snapshot, setup } = policySnapshot(writer.stateDirectory, project, committed);
    const resolved = resolveNewWork({
      snapshot,
      project,
      sourceCheckout: source,
      directoryBinding: from ? from.directory.binding : null,
      explicitRequest: selectedOrigin && {
        branch: selectedOrigin.branch,
        baseRef: selectedOrigin.baseRef,
        ...("commit" in selectedOrigin && { commit: selectedOrigin.commit }),
      },
      gitRefs: refs,
      worktreeId,
    });
    return resolved.kind === "resolved" ? { ...resolved.value, setup } : null;
  };
  let work = resolve(settingsSnapshot(transaction, address));
  if (!work) return null;
  // The source declaration is a file. Reading it again commits the import the claim was resolved from.
  const current = settingsSnapshot(transaction, address);
  if (current?.version !== work.snapshotVersion) work = resolve(current);
  if (!work) return null;
  const common = commonDirectory(root.realPath);
  const location = work.settings.worktreeLocation;
  // A custom root must already be a writable directory on this host. Its identity is kept with the claim.
  const customRoot = location.kind === "custom" ? writableDirectory(location.path) : null;
  if (location.kind === "custom" && !customRoot) return null;
  const path = join(
    customRoot?.realPath ?? join(writer.stateDirectory, "worktrees"),
    hashId(project.id),
    hashId(worktreeId),
  );
  if (!common || exists(path) || transaction.services.rollbacks.reserves(path)) return null;
  const generation = v.parse(WorktreeGenerationSchema, "1");
  const claim = reserveWorktree(
    { environmentId: project.environmentId, projectId: project.id, threadId, worktreeId },
    work.branch,
    generation,
    commandId,
    work.origin,
    work.settings,
  );
  const binding = {
    kind: "managedWorktree" as const,
    ownerThreadId: threadId,
    worktreeId,
    directoryId: crypto.randomUUID(),
    generation,
  };
  saveManaged(db, {
    claim: { ...claim, settings: work.settings },
    directory: {
      environmentId: project.environmentId,
      projectId: project.id,
      binding,
      realPath: path,
    },
    firstCommand: commandId,
    roundId,
    root,
    common,
    setup: work.setup,
    parent: null,
    disk: null,
    admin: null,
    active: null,
    inspection: false,
    branchOwned: false,
    children: [],
    newWork: {
      snapshotVersion: work.snapshotVersion,
      sourceBinding: work.sourceBinding,
      sources: work.sources,
    },
    ...(customRoot && { location: customRoot }),
  });
  db.run("DELETE FROM worktree_selections WHERE actor=? AND project=? AND worktree=?", [
    actor.id,
    project.id,
    worktreeId,
  ]);
  return binding;
}

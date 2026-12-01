import type { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import * as v from "valibot";
import {
  WorktreeStatusSchema,
  ProcessIdentitySchema,
  WorktreeBranchNamingSchema,
  WorktreeSubmodulesSchema,
  WorktreeLocationSchema,
  WorktreeSelectionSchema,
  WorktreeSourceSelectionSchema,
  WorktreeSourceSchema,
  SettingSourceSchema,
  ObjectVersionSchema,
  WorktreeChildSchema,
  WorktreeCleanupSchema,
  AttemptIdSchema,
  ThreadIdSchema,
  DirectoryRecordSchema,
  CommandIdSchema,
  RoundIdSchema,
  SettingRowSchema,
  sameSettingTarget,
  type WorktreeBranchNaming,
  type WorktreeChild,
  type WorktreeDetail,
  type Project,
  type ThreadId,
  type WorktreeId,
} from "@kraka/protocol";
import { readWorktreeSettings, type SettingsSnapshot } from "../settings/settings";
import { physicalDirectory } from "../project/project-directory";

export const selectionLifetimeMs = 24 * 60 * 60 * 1000;
export const selectionSweepMs = 60 * 60 * 1000;
/** A thread can hold several claims. Only the worktree ID and the managed path are unique. */
export const managedWorktreesTable =
  "CREATE TABLE IF NOT EXISTS managed_worktrees(id TEXT PRIMARY KEY,thread TEXT NOT NULL,path TEXT UNIQUE NOT NULL,unfinished INTEGER NOT NULL,data TEXT NOT NULL);";
export const worktreeTables = `
CREATE TABLE IF NOT EXISTS worktree_selections(actor TEXT,project TEXT,worktree TEXT,data TEXT NOT NULL,expires INTEGER NOT NULL,PRIMARY KEY(actor,project,worktree));
CREATE INDEX IF NOT EXISTS selection_expiry ON worktree_selections(expires);
CREATE TABLE IF NOT EXISTS ready_dispatch(round TEXT PRIMARY KEY,worktree TEXT NOT NULL,generation TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS restoring_commands(actor TEXT NOT NULL,command TEXT NOT NULL,intent TEXT NOT NULL,PRIMARY KEY(actor,command));
${managedWorktreesTable}
CREATE INDEX IF NOT EXISTS preparing_worktrees ON managed_worktrees(id) WHERE unfinished=1;
CREATE INDEX IF NOT EXISTS worktree_threads ON threads(json_extract(data,'$.directory.worktreeId')) WHERE json_extract(data,'$.directory.worktreeId') IS NOT NULL;
CREATE TABLE IF NOT EXISTS worktree_cleanups(worktree TEXT PRIMARY KEY,generation TEXT NOT NULL,operation TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS worktree_changes(worktree TEXT PRIMARY KEY,changed TEXT NOT NULL);
`;
export const childHistoryLimit = 32;
const settings = v.strictObject({
  worktreeBranchNaming: WorktreeBranchNamingSchema,
  worktreeLocation: WorktreeLocationSchema,
  worktreeSubmodules: WorktreeSubmodulesSchema,
});
const physical = v.strictObject({ realPath: v.string(), identity: v.string() });
const settingSource = v.strictObject({
  source: SettingSourceSchema,
  version: v.nullable(ObjectVersionSchema),
});
const activeWriter = v.strictObject({
  token: v.pipe(v.string(), v.uuid()),
  process: ProcessIdentitySchema,
  kind: v.picklist(["git", "setup"]),
});
export const managedSchema = v.strictObject({
  claim: v.strictObject({
    ...WorktreeStatusSchema.entries,
    gitChild: v.nullable(ProcessIdentitySchema),
    /** Claims written before settings were recorded omit this. Nothing else proves their choices. */
    settings: v.optional(settings),
  }),
  directory: DirectoryRecordSchema,
  root: physical,
  common: physical,
  parent: v.nullable(physical),
  disk: v.nullable(physical),
  admin: v.nullable(physical),
  roundId: RoundIdSchema,
  firstCommand: CommandIdSchema,
  setup: v.nullable(v.tupleWithRest([v.string()], v.string())),
  active: v.nullable(activeWriter),
  inspection: v.boolean(),
  branchOwned: v.boolean(),
  /** Where the frozen settings came from: the snapshot, the source checkout and each winning layer. */
  newWork: v.optional(
    v.strictObject({
      snapshotVersion: ObjectVersionSchema,
      sourceBinding: v.nullable(
        v.strictObject({ ...WorktreeSourceSchema.entries, directoryId: v.string() }),
      ),
      sources: v.strictObject({
        worktreeLocation: settingSource,
        worktreeBranchNaming: settingSource,
        worktreeSubmodules: settingSource,
      }),
    }),
  ),
  /** The verified managed root this claim was placed under. */
  location: v.optional(physical),
  /** Git and setup children of the current generation, oldest first. */
  children: v.optional(v.array(WorktreeChildSchema)),
  output: v.optional(
    v.strictObject({ attemptId: AttemptIdSchema, truncated: v.boolean(), text: v.string() }),
  ),
  cleanup: v.optional(WorktreeCleanupSchema),
  /** The thread whose departure requested the pending cleanup. */
  cleanupFor: v.optional(ThreadIdSchema),
  /** Removal attempts of this generation and what the last one could not delete. */
  removal: v.optional(
    v.strictObject({
      attempts: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
      lastError: v.optional(
        v.strictObject({ code: v.string(), path: v.nullable(v.string()), detail: v.string() }),
      ),
    }),
  ),
});
export type Managed = v.InferOutput<typeof managedSchema>;
export function hashId(id: string) {
  return createHash("sha256").update(id, "utf8").digest("hex");
}
export function worktreeName(id: WorktreeId, naming: WorktreeBranchNaming) {
  const digits = id.replaceAll("-", "").toLowerCase();
  return naming.kind === "generated"
    ? `kraka/wt-${digits}`
    : `${naming.prefix}-${digits.slice(-8)}`;
}
function projectPolicy(state: string, project: Project) {
  const path = join(state, "project-policies", `${hashId(project.id)}.json`);
  return v.parse(
    v.strictObject({
      rows: v.optional(v.array(SettingRowSchema), []),
      setup: v.optional(v.nullable(v.tupleWithRest([v.string()], v.string())), null),
    }),
    existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {},
  );
}

/** Committed rows win. A row that exists only in the operator's policy file fills the same layer. */
export function policySnapshot(state: string, project: Project, committed?: SettingsSnapshot) {
  const saved = projectPolicy(state, project);
  const fallback = saved.rows.filter(
    (old) =>
      !committed?.rows.some(
        (row) => row.field === old.field && sameSettingTarget(row.target, old.target),
      ),
  );
  const snapshot: SettingsSnapshot = committed
    ? { ...committed, rows: [...committed.rows, ...fallback] }
    : {
        environmentId: project.environmentId,
        version: project.version,
        projects: [project],
        worktrees: [],
        rows: saved.rows,
        overlays: [],
      };
  return { snapshot, setup: saved.setup };
}
/** The three worktree settings as the project alone resolves them, with no source checkout. */
export function policy(state: string, project: Project, committed?: SettingsSnapshot) {
  const { snapshot, setup } = policySnapshot(state, project, committed);
  const resolved = readWorktreeSettings(snapshot, { projectId: project.id });
  if (!resolved) throw Error("Project settings are unreadable");
  return { settings: v.parse(settings, resolved.settings), setup };
}
export function readManaged(db: Database, id: string) {
  const row = db
    .query<{ data: string }, [string]>("SELECT data FROM managed_worktrees WHERE id=?")
    .get(id);
  return row ? v.parse(managedSchema, JSON.parse(row.data)) : null;
}
export function saveManaged(db: Database, m: Managed) {
  const unfinished =
    !m.inspection &&
    (m.claim.phase.kind === "building" ||
      (m.claim.phase.kind === "preparing" &&
        ["queued", "started"].includes(m.claim.phase.script.kind)));
  db.run(
    "INSERT INTO managed_worktrees VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data,unfinished=excluded.unfinished",
    [
      m.claim.worktreeId,
      m.claim.threadId,
      m.directory.realPath,
      Number(unfinished),
      JSON.stringify(m),
    ],
  );
}
/** Every undeleted thread still bound to this checkout, archived ones included. */
export function worktreeUsers(db: Database, id: string): ThreadId[] {
  return db
    .query<{ id: string }, [string]>(
      "SELECT id FROM threads WHERE json_extract(data,'$.directory.worktreeId')=? ORDER BY id",
    )
    .all(id)
    .map((row) => v.parse(ThreadIdSchema, row.id));
}
export function recordChild(m: Managed, child: WorktreeChild) {
  m.children = [...(m.children ?? []), child].slice(-childHistoryLimit);
}
export function settleChild(
  m: Managed,
  pid: number,
  startedAt: number,
  exit: WorktreeChild["exit"],
) {
  m.children = (m.children ?? []).map((child) =>
    child.process.pid === pid &&
    child.process.startedAt === startedAt &&
    child.exit.kind === "running"
      ? { ...child, exit }
      : child,
  );
}
export function managedDetail(db: Database, m: Managed): WorktreeDetail {
  return {
    path: m.directory.realPath,
    settings: m.claim.settings ?? null,
    users: worktreeUsers(db, m.claim.worktreeId),
    children: m.children ?? [],
    output: m.output ?? null,
    cleanup: m.cleanup ?? null,
  };
}
/** Only the exact registered directory of a claim resolves. A path inside or beside it does not. */
export function managedAt(db: Database, path: string) {
  const physical = physicalDirectory(path);
  const row = db
    .query<{ id: string }, [string]>("SELECT id FROM managed_worktrees WHERE path=?")
    .get(physical?.realPath ?? path);
  const m = row && readManaged(db, row.id);
  if (!m) return null;
  // A replaced directory keeps its claim visible, but the caller must see the mismatch.
  return m;
}
/** Subscribers of every bound thread read the new view after this position. */
export function touchWorktree(
  store: { db: Database; sync: { advanceClock(): string; notify(): void } },
  id: string,
) {
  store.db.run(
    "INSERT INTO worktree_changes VALUES(?,?) ON CONFLICT(worktree) DO UPDATE SET changed=excluded.changed",
    [id, store.sync.advanceClock()],
  );
  store.sync.notify();
}
export function selection(db: Database, actor: string, project: string, worktree: string) {
  const row = db
    .query<{ data: string }, [string, string, string, number]>(
      "SELECT data FROM worktree_selections WHERE actor=? AND project=? AND worktree=? AND expires>?",
    )
    .get(actor, project, worktree, Date.now());
  return row
    ? v.parse(
        v.variant("kind", [WorktreeSelectionSchema, WorktreeSourceSelectionSchema]),
        JSON.parse(row.data),
      )
    : null;
}
export function registeredRoot(db: Database, project: Project) {
  const root = project.root && physicalDirectory(project.root.realPath);
  const saved = db
    .query<{ identity: string }, [string]>("SELECT identity FROM projects WHERE id=?")
    .get(project.id);
  return root && root.realPath === project.root?.realPath && root.identity === saved?.identity
    ? root
    : null;
}

import type { Database } from "bun:sqlite";
import { lstatSync, mkdirSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import * as v from "valibot";
import {
  DirectoryRecordSchema,
  ProjectSchema,
  ThreadSchema,
  WorktreeGenerationSchema,
  type DirectoryBinding,
  type EnvironmentId,
  type Project,
  type ProjectSource,
  type Thread,
  type ThreadId,
} from "@kraka/protocol";
import { physicalDirectory, projectRoot } from "./project-directory";
import { directoryForThread } from "../worktree/worktrees";

type Physical = NonNullable<ReturnType<typeof physicalDirectory>>;
type Writer = { environmentId: EnvironmentId; stateDirectory: string };
export const scratchTables = `
CREATE TABLE IF NOT EXISTS scratch_directories(thread TEXT PRIMARY KEY,path TEXT UNIQUE NOT NULL,identity TEXT,data TEXT NOT NULL);
`;
function present(path: string) {
  try {
    lstatSync(path);
    return true;
  } catch (e) {
    if (e instanceof Error && "code" in e && e.code === "ENOENT") return false;
    throw e;
  }
}
/**
 * Stores the project and the directory record of its root in the caller's transaction.
 * A real path that is already registered returns its project. Null means another directory took that path.
 */
export function installProject(
  db: Database,
  environmentId: EnvironmentId,
  physical: Physical,
  source?: ProjectSource,
) {
  const old = db
    .query<{ identity: string; data: string }, [string, string]>(
      "SELECT identity,data FROM projects WHERE environment=? AND path=?",
    )
    .get(environmentId, physical.realPath);
  if (old)
    return old.identity === physical.identity
      ? { kind: "existing" as const, project: v.parse(ProjectSchema, JSON.parse(old.data)) }
      : null;
  const root = projectRoot(physical.realPath);
  const project = v.parse(ProjectSchema, {
    id: crypto.randomUUID(),
    environmentId,
    version: "1",
    root,
    ...(source && { source }),
  });
  const directory = v.parse(DirectoryRecordSchema, {
    environmentId,
    projectId: project.id,
    realPath: physical.realPath,
    binding: { kind: "projectRoot", directoryId: root.directoryId, generation: root.generation },
  });
  db.query("INSERT INTO projects VALUES(?,?,?,?,?,?)").run(
    project.id,
    environmentId,
    physical.realPath,
    physical.identity,
    JSON.stringify(project),
    JSON.stringify(directory),
  );
  return { kind: "created" as const, project };
}

/** Each environment has one Scratch project. It owns no root. Its threads bind their own temporary directories. */
export function scratchProject(db: Database, writer: Writer): Project {
  const saved = db
    .query<{ data: string }, [string]>(
      "SELECT data FROM projects WHERE environment=? AND json_extract(data,'$.source.kind')='scratch'",
    )
    .get(writer.environmentId);
  if (saved) return v.parse(ProjectSchema, JSON.parse(saved.data));
  const path = join(writer.stateDirectory, "scratch");
  mkdirSync(path, { recursive: true, mode: 0o700 });
  const base = physicalDirectory(path);
  if (!base) throw Error("Scratch directory unavailable");
  const project = v.parse(ProjectSchema, {
    id: crypto.randomUUID(),
    environmentId: writer.environmentId,
    version: "1",
    source: { kind: "scratch" },
  });
  // The container is recorded for the path constraint only. No thread can bind it without a project root.
  const container = v.parse(DirectoryRecordSchema, {
    environmentId: writer.environmentId,
    projectId: project.id,
    realPath: base.realPath,
    binding: { kind: "projectRoot", directoryId: crypto.randomUUID(), generation: "1" },
  });
  db.query("INSERT INTO projects VALUES(?,?,?,?,?,?)").run(
    project.id,
    writer.environmentId,
    base.realPath,
    base.identity,
    JSON.stringify(project),
    JSON.stringify(container),
  );
  return project;
}
function scratchRow(db: Database, threadId: string) {
  const row = db
    .query<{ path: string; identity: string | null; data: string }, [string]>(
      "SELECT path,identity,data FROM scratch_directories WHERE thread=?",
    )
    .get(threadId);
  return row ? { ...row, record: v.parse(DirectoryRecordSchema, JSON.parse(row.data)) } : null;
}
function ownEmptyDirectory(path: string) {
  mkdirSync(path, { mode: 0o700 });
  const made = physicalDirectory(path);
  if (made?.realPath !== path) throw Error("Replaced scratch directory");
  return made;
}
/** Runs in the transaction that starts the thread. The directory name is the new thread's ID, so no other thread can receive it. */
export function allocateScratch(
  db: Database,
  writer: Writer,
  project: Project,
  threadId: ThreadId,
): DirectoryBinding | null {
  if (project.source?.kind !== "scratch" || project.environmentId !== writer.environmentId)
    return null;
  const container = db
    .query<{ path: string; identity: string }, [string]>(
      "SELECT path,identity FROM projects WHERE id=?",
    )
    .get(project.id);
  const base = container && physicalDirectory(container.path);
  if (!base || base.realPath !== container.path || base.identity !== container.identity)
    return null;
  const path = join(base.realPath, threadId);
  if (present(path) || scratchRow(db, threadId)) return null;
  const made = ownEmptyDirectory(path);
  const binding = {
    kind: "temporary" as const,
    directoryId: crypto.randomUUID(),
    generation: v.parse(WorktreeGenerationSchema, "1"),
    ownerThreadId: threadId,
  };
  const record = v.parse(DirectoryRecordSchema, {
    environmentId: project.environmentId,
    projectId: project.id,
    realPath: path,
    binding,
  });
  db.query("INSERT INTO scratch_directories VALUES(?,?,?,?)").run(
    threadId,
    path,
    made.identity,
    JSON.stringify(record),
  );
  return binding;
}
/**
 * The directory a project of this environment was registered with, while the path is still that
 * same directory. Null when the project is unknown here, or the path now holds another directory.
 */
export function projectDirectory(
  store: { readonly db: Database; readonly writer: Pick<Writer, "environmentId"> },
  id: string,
): string | null {
  const row = store.db
    .query<{ path: string; identity: string }, [string, string]>(
      "SELECT path,identity FROM projects WHERE id=? AND environment=?",
    )
    .get(id, store.writer.environmentId);
  const physical = row ? physicalDirectory(row.path) : null;
  return physical && physical.identity === row?.identity && physical.realPath === row.path
    ? physical.realPath
    : null;
}
/** The directory a temporary binding resolves to, or null when it is missing, replaced or owned by another thread. */
export function scratchDirectory(db: Database, thread: Thread, project: Project) {
  const row = scratchRow(db, thread.id);
  const path = row && directoryForThread(thread, project, row.record, null);
  const physical = path ? physicalDirectory(path) : null;
  return physical && physical.realPath === path && physical.identity === row?.identity
    ? path
    : null;
}
/** Ordinary cleanup removes only an empty directory. Any file keeps the whole directory. */
export function releaseScratch(db: Database, threadId: ThreadId) {
  const row = scratchRow(db, threadId);
  if (!row?.identity) return row ? ("absent" as const) : null;
  const physical = physicalDirectory(row.path);
  if (physical && (physical.realPath !== row.path || physical.identity !== row.identity))
    return "kept" as const;
  try {
    if (physical) rmdirSync(row.path);
  } catch (e) {
    if (e instanceof Error && "code" in e && (e.code === "ENOTEMPTY" || e.code === "EEXIST"))
      return "kept" as const;
    throw e;
  }
  db.run("UPDATE scratch_directories SET identity=NULL WHERE thread=?", [threadId]);
  return "removed" as const;
}
/**
 * A message for a thread whose directory was removed gets an empty directory in the next generation.
 * History stays readable. Files of the earlier generation are not restored.
 */
export function restoreScratch(
  db: Database,
  threadId: ThreadId,
  changed: (thread: Thread) => void,
) {
  return db.transaction(() => {
    const row = scratchRow(db, threadId);
    const saved = db
      .query<{ data: string }, [string]>("SELECT data FROM threads WHERE id=?")
      .get(threadId);
    const thread = saved ? v.parse(ThreadSchema, JSON.parse(saved.data)) : null;
    if (
      !row ||
      !thread ||
      thread.directory?.kind !== "temporary" ||
      row.record.binding.kind !== "temporary" ||
      thread.directory.directoryId !== row.record.binding.directoryId ||
      present(row.path)
    )
      return null;
    const made = ownEmptyDirectory(row.path);
    const binding = {
      ...row.record.binding,
      generation: v.parse(
        WorktreeGenerationSchema,
        String(BigInt(row.record.binding.generation) + 1n),
      ),
    };
    const next = v.parse(ThreadSchema, {
      ...thread,
      directory: binding,
      version: String(BigInt(thread.version) + 1n),
    });
    db.run("UPDATE scratch_directories SET identity=?,data=? WHERE thread=?", [
      made.identity,
      JSON.stringify({ ...row.record, binding }),
      threadId,
    ]);
    db.run("UPDATE threads SET data=? WHERE id=?", [JSON.stringify(next), threadId]);
    changed(next);
    return { generation: binding.generation, oldFiles: "notRestored" as const };
  })();
}

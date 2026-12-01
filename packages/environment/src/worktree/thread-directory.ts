import { DirectoryRecordSchema, type Thread } from "@kraka/protocol";
import * as v from "valibot";
import { physicalDirectory } from "../project/project-directory";
import { scratchDirectory } from "../project/project-registration";
import { readProject, type EnvironmentStore } from "../store/store";
import { managedView } from "./worktree-git";
import { readManaged } from "./worktree-storage";
import { directoryForThread } from "./worktrees";

/**
 * Where a thread works now: its scratch directory, its worktree, or its project's directory.
 * Null when the binding the thread holds no longer names that directory, or the directory on
 * disk is not the one that was recorded.
 */
export function threadDirectory(
  store: Pick<EnvironmentStore, "db" | "writer">,
  thread: Thread,
): string | null {
  const project = readProject(store.db, thread.projectId);
  if (thread.directory?.kind === "temporary")
    return project?.environmentId === store.writer.environmentId
      ? scratchDirectory(store.db, thread, project)
      : null;
  if (thread.worktreeId && project) {
    const managed = readManaged(store.db, thread.worktreeId);
    return managed
      ? directoryForThread(thread, project, managed.directory, managedView(managed))
      : null;
  }
  const saved = store.db
    .query<{ identity: string; directory: string }, [string]>(
      "SELECT identity,directory FROM projects WHERE id=?",
    )
    .get(thread.projectId);
  if (!project || !saved || project.environmentId !== store.writer.environmentId) return null;
  const record = v.parse(DirectoryRecordSchema, JSON.parse(saved.directory));
  const path = directoryForThread(thread, project, record, null);
  const physical = path ? physicalDirectory(path) : null;
  return physical?.identity === saved.identity && physical.realPath === path ? path : null;
}

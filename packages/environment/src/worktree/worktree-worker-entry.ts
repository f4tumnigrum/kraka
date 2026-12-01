import { runDirectoryWriter } from "../checkpoint/directory-lease";
import { runCloneWorker } from "../project/project-clone-worker";
import { runWriterWorker } from "./worktree-worker";

/**
 * Entry of the internal worker command. The task's `kind` names the worker that runs it; a task
 * without one is a worktree writer task. This file is the only one that knows all three, so the
 * workers can import the shared process helpers of worktree-worker.ts without a cycle.
 */
export async function runWorktreeWorker(arg: string | undefined) {
  const raw = JSON.parse(arg ?? "null");
  if (raw?.kind === "directoryLease") return runDirectoryWriter(raw);
  if (raw?.kind === "projectClone") return runCloneWorker(raw);
  return runWriterWorker(raw);
}

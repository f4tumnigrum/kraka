import { runDirectoryWriter } from "../checkpoint/directory-lease";
import { runCloneWorker } from "../project/project-clone-worker";
import { runWriterWorker } from "./worktree-worker";

export async function runWorktreeWorker(arg: string | undefined) {
  const raw = JSON.parse(arg ?? "null");
  if (raw?.kind === "directoryLease") return runDirectoryWriter(raw);
  if (raw?.kind === "projectClone") return runCloneWorker(raw);
  return runWriterWorker(raw);
}

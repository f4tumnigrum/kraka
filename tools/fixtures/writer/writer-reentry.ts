import { runWorktreeWorker, worktreeWorkerCommand } from "@kraka/environment";

export async function runIfWorktreeWorker() {
  if (process.argv[2] !== worktreeWorkerCommand) return;
  await runWorktreeWorker(process.argv[3]);
  process.exit(0);
}

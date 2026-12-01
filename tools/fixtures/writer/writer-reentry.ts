import { runWorktreeWorker, worktreeWorkerCommand } from "@kraka/environment";

/**
 * A writer does its worktree work in a child that runs the writer's own main program again, with
 * the worker command and a task in place of the usual arguments. A stand-in main program calls
 * this before it reads its arguments: started that way, the process does the task and exits
 * here; started any other way, this returns at once.
 */
export async function runIfWorktreeWorker() {
  if (process.argv[2] !== worktreeWorkerCommand) return;
  await runWorktreeWorker(process.argv[3]);
  process.exit(0);
}

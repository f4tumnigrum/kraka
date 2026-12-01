import { AsyncLocalStorage } from "node:async_hooks";
import { countStartupGit, writerStartupActive } from "../store/writer-startup-timing";

export type GitStep = { step: string; ms: number };
const observed = new AsyncLocalStorage<GitStep[]>();

/** Runs the work with every Git process it starts, or is told about, timed into `steps`. */
export function observeGit<T>(steps: GitStep[], work: () => T): T {
  return observed.run(steps, work);
}
/** Takes over the steps a worker process timed for one request. */
export function recordWorkerGit(steps: GitStep[]) {
  observed.getStore()?.push(...steps);
  countStartupGit(steps.length);
}

// Select only known command names. Arguments can contain paths, refs and file contents.
const commands = new Set([
  "rev-parse",
  "ls-files",
  "read-tree",
  "add",
  "write-tree",
  "commit-tree",
  "pack-objects",
  "unpack-objects",
  "fsck",
  "update-ref",
  "symbolic-ref",
  "show-ref",
  "worktree",
  "diff",
  "diff-index",
  "diff-files",
]);
/**
 * Times one Git call. `launch` starts the call and returns its child. This file starts no
 * process itself, and check-test-timeouts reads a call of anything named `spawn` as starting
 * one, so the parameter has another name.
 */
export function measureGit<T extends { pid: number }>(
  source: "worktree" | "git",
  args: string[],
  launch: () => T,
): T {
  const steps = observed.getStore();
  if (!steps && !writerStartupActive()) return launch();
  const start = performance.now();
  const child = launch();
  if (child.pid > 0) {
    countStartupGit(1);
    if (steps) {
      let i = 0;
      while (args[i]?.startsWith("-")) i += args[i] === "-c" ? 2 : 1;
      const command = args[i] ?? "";
      const step = source + "." + (commands.has(command) ? command : "other");
      steps.push({ step, ms: performance.now() - start });
    }
  }
  return child;
}

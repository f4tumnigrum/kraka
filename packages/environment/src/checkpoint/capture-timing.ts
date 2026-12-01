import { AsyncLocalStorage } from "node:async_hooks";
import { observeGit, type GitStep } from "../git/git-timing";
import type { Boundary } from "./checkpoints";

type CaptureWait = { lockWaitMs: number };
const waits = new AsyncLocalStorage<CaptureWait>();
const roundedMs = (ms: number) => Math.round(ms * 100) / 100;

/** Times one worker request. A wait recorded inside it does not reach the capture around it. */
export function observeCaptureGit<T>(steps: GitStep[], work: () => T): T {
  return waits.run({ lockWaitMs: 0 }, () => observeGit(steps, work));
}
export function recordCaptureWait(ms: number) {
  const wait = waits.getStore();
  if (wait) wait.lockWaitMs += ms;
}
export async function measureCaptureBoundary<T>(boundary: Boundary, work: () => Promise<T>) {
  const steps: GitStep[] = [],
    wait: CaptureWait = { lockWaitMs: 0 },
    start = performance.now();
  try {
    return await waits.run(wait, () => observeGit(steps, work));
  } finally {
    const totalMs = performance.now() - start - wait.lockWaitMs;

    console.error(
      "Checkpoint boundary timing " +
        JSON.stringify({
          boundary,
          totalMs: roundedMs(totalMs),
          otherMs: roundedMs(totalMs - steps.reduce((sum, step) => sum + step.ms, 0)),
          gitProcesses: steps.length,
          steps: steps.map(({ step, ms }) => [step, roundedMs(ms)]),
        }),
    );
  }
}

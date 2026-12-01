import { expect, test } from "bun:test";
import { measureGit, recordWorkerGit, type GitStep } from "../git/git-timing";
import { measureWriterStartup } from "../store/writer-startup-timing";
import { measureCaptureBoundary, observeCaptureGit, recordCaptureWait } from "./capture-timing";

// The timing lines go to standard error. Each case reads the lines its own work printed.
async function printed(work: () => Promise<unknown>) {
  const original = console.error;
  const lines: string[] = [];
  console.error = (...values: unknown[]) => void lines.push(values.join(" "));
  try {
    await work();
  } finally {
    console.error = original;
  }
  return lines;
}
function report(lines: string[], title: string) {
  const found = lines.filter((line) => line.startsWith(title + " "));
  expect(found).toHaveLength(1);
  return JSON.parse((found[0] as string).slice(title.length + 1));
}
const names = (rows: [string, number][]) => rows.map(([name]) => name);
const child = (pid: number) => () => ({ pid });

test("a capture boundary times each Git process under its source and command name only", async () => {
  const lines = await printed(async () => {
    const value = await measureCaptureBoundary("before", async () => {
      measureGit(
        "git",
        ["-c", "core.hooksPath=/private", "--no-pager", "rev-parse", "HEAD"],
        child(3),
      );
      measureGit("worktree", ["status", "--porcelain"], child(4));
      measureGit("git", [], child(5));
      measureGit("git", ["add", "secret-path"], child(0));
      recordWorkerGit([{ step: "git.write-tree", ms: 5 }]);
      return "captured";
    });
    expect(value).toBe("captured");
  });
  const timing = report(lines, "Checkpoint boundary timing");
  expect(Object.keys(timing)).toEqual(["boundary", "totalMs", "otherMs", "gitProcesses", "steps"]);
  expect(timing.boundary).toBe("before");
  expect(names(timing.steps)).toEqual([
    "git.rev-parse",
    "worktree.other",
    "git.other",
    "git.write-tree",
  ]);
  expect(timing.gitProcesses).toBe(4);
  expect(timing.steps[3]).toEqual(["git.write-tree", 5]);
  expect(timing.totalMs).toBeGreaterThanOrEqual(0);
  const stepMs = (timing.steps as [string, number][]).reduce((sum, [, ms]) => sum + ms, 0);
  expect(Math.abs(timing.totalMs - stepMs - timing.otherMs)).toBeLessThan(0.05);
}, 30000);

test("a capture boundary leaves its lock waits out of the total and reports even when the work fails", async () => {
  const waited = await printed(() =>
    measureCaptureBoundary("after", async () => {
      recordCaptureWait(600_000);
      recordCaptureWait(400_000);
    }),
  );
  const timing = report(waited, "Checkpoint boundary timing");
  expect(timing.boundary).toBe("after");
  expect(timing.totalMs).toBeLessThan(-999_000);
  expect(timing.totalMs).toBeGreaterThan(-1_000_001);
  let seen: unknown;
  const failed = await printed(() =>
    measureCaptureBoundary("before", async () => {
      throw Error("capture failed");
    }).catch((error: unknown) => {
      seen = error;
    }),
  );
  expect(seen).toEqual(Error("capture failed"));
  expect(report(failed, "Checkpoint boundary timing").gitProcesses).toBe(0);
}, 30000);

test("steps and waits observed for one worker request stay with that request", async () => {
  const steps: GitStep[] = [];
  const lines = await printed(() =>
    measureCaptureBoundary("before", async () => {
      const value = observeCaptureGit(steps, () => {
        recordCaptureWait(1_000_000);
        measureGit("git", ["add", "-A"], child(6));
        return "handled";
      });
      expect(value).toBe("handled");
      measureGit("git", ["fsck"], child(7));
    }),
  );
  expect(steps.map(({ step }) => step)).toEqual(["git.add"]);
  const timing = report(lines, "Checkpoint boundary timing");
  expect(names(timing.steps)).toEqual(["git.fsck"]);
  expect(timing.totalMs).toBeGreaterThanOrEqual(0);
}, 30000);

test("a capture inside a writer startup counts its Git processes toward both reports", async () => {
  const lines = await printed(() =>
    measureWriterStartup(async (mark) => {
      await measureCaptureBoundary("before", async () => {
        measureGit("git", ["diff"], child(11));
        measureGit("git", ["diff"], child(0));
        recordWorkerGit([{ step: "git.diff-index", ms: 2 }]);
      });
      mark("publish");
    }),
  );
  expect(report(lines, "Checkpoint boundary timing").gitProcesses).toBe(2);
  expect(report(lines, "Writer startup timing").gitProcesses).toBe(2);
}, 30000);

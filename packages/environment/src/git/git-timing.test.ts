import { expect, test } from "bun:test";
import { recordCaptureWait } from "../checkpoint/capture-timing";
import { markStartupDetail } from "../store/writer-startup-timing";
import { measureGit, recordWorkerGit } from "./git-timing";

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

test("outside a startup and a capture a detail mark does nothing and a Git process is only started", async () => {
  let started = 0;
  const lines = await printed(async () => {
    markStartupDetail("db.open");
    recordCaptureWait(5);
    recordWorkerGit([{ step: "git.add", ms: 1 }]);
    const result = measureGit("git", ["status"], () => {
      started++;
      return { pid: 9, marker: "kept" };
    });
    expect(result).toEqual({ pid: 9, marker: "kept" });
  });
  expect(started).toBe(1);
  expect(lines).toEqual([]);
}, 30000);

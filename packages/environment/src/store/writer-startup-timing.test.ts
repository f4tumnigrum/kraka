import { expect, test } from "bun:test";
import { measureGit, recordWorkerGit } from "../git/git-timing";
import { markStartupDetail, measureWriterStartup } from "./writer-startup-timing";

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

test("a writer startup reports its steps, its details and the Git processes started before publish", async () => {
  const lines = await printed(() =>
    measureWriterStartup(async (mark) => {
      markStartupDetail("db.open");
      mark("writerLock");
      measureGit("git", ["status"], child(7));
      recordWorkerGit([
        { step: "worktree.add", ms: 1 },
        { step: "worktree.other", ms: 2 },
      ]);
      markStartupDetail("db.commit");
      mark("publish");
      markStartupDetail("db.wal");
      measureGit("git", ["status"], child(8));
      recordWorkerGit([{ step: "git.add", ms: 1 }]);
    }),
  );
  const timing = report(lines, "Writer startup timing");
  expect(Object.keys(timing)).toEqual([
    "totalMs",
    "processAgeMs",
    "gitProcesses",
    "steps",
    "details",
  ]);
  expect(names(timing.steps)).toEqual(["writerLock", "publish"]);
  expect(names(timing.details)).toEqual(["db.open", "db.commit"]);
  expect(timing.gitProcesses).toBe(3);
  expect(timing.totalMs).toBeGreaterThanOrEqual(0);
  expect(timing.processAgeMs).toBeGreaterThanOrEqual(timing.totalMs);
}, 30000);

test("a startup that never publishes prints nothing, and a failed one passes its error on", async () => {
  const quiet = await printed(() =>
    measureWriterStartup(async (mark) => {
      markStartupDetail("db.open");
      mark("writerLock");
      return "done";
    }),
  );
  expect(quiet).toEqual([]);
  let seen: unknown;
  const failed = await printed(() =>
    measureWriterStartup(async () => {
      throw Error("startup failed");
    }).catch((error: unknown) => {
      seen = error;
    }),
  );
  expect(failed).toEqual([]);
  expect(seen).toEqual(Error("startup failed"));
  expect(await measureWriterStartup(async () => "value")).toBe("value");
}, 30000);

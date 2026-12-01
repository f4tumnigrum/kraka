import { closeSync, fsyncSync, openSync, renameSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import * as v from "valibot";
import { ownPosixGroup, writerStart } from "../worktree/worktree-worker";

export const cloneTaskSchema = v.strictObject({
  kind: v.literal("projectClone"),
  token: v.pipe(v.string(), v.uuid()),
  result: v.string(),
  cwd: v.string(),
  argv: v.tupleWithRest([v.string()], v.string()),
  seconds: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
});
export const cloneExitSchema = v.strictObject({
  pid: v.number(),
  startedAt: v.number(),
  token: v.string(),
  code: v.number(),
  stopped: v.boolean(),
});
const graceMs = 2000;

/**
 * Owns one clone and every process it starts. The helper publishes its identity, waits for the
 * permit, then forwards Git's progress text. A `cancel` line, the end of its input, or the time
 * limit stops the whole group. Exit proof is written only after the group is confirmed empty.
 */
export async function runCloneWorker(raw: unknown) {
  const task = v.parse(cloneTaskSchema, raw);
  const job =
    process.platform === "win32"
      ? (await import("../worktree/worktree-windows")).ownWindowsJob()
      : null;
  // On POSIX the stop below signals this helper's own group, the helper included. Only a
  // SIGTERM that arrives before that comes from outside, and asks for the same stop.
  let signalled = false;
  const group =
    job ??
    ownPosixGroup(() => {
      if (!signalled) stop();
    });
  const identity = { pid: process.pid, startedAt: await writerStart(process.pid) };
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const permit = Promise.withResolvers<void>();
  let stopped = false;
  let signal: (() => void) | undefined;
  function stop() {
    if (stopped) return;
    stopped = true;
    signal?.();
  }
  lines.on("line", (line) => {
    if (line === task.token) permit.resolve();
    else if (line === "cancel") stop();
  });
  // The owner holds this pipe open for the whole clone. Its end means nobody can settle the result.
  lines.once("close", () => {
    permit.reject(Error("Owner left before the permit"));
    stop();
  });
  // A read can remain pending on an open pipe. Exit releases the group without writing.
  const permitTimeout = setTimeout(() => process.exit(1), 5000);
  process.stdout.write(`${JSON.stringify(identity)}\n`);
  try {
    await permit.promise;
  } finally {
    clearTimeout(permitTimeout);
  }
  if (stopped) process.exit(1);
  const child = Bun.spawn(task.argv, {
    cwd: task.cwd,
    stdin: "ignore",
    stdout: "ignore",
    stderr: "pipe",
    env: process.env,
  });
  signal = () => {
    signalled = true;
    // Windows has no group signal. Ending only Git would leave its shell, transport helper and
    // upload-pack running, so every other member of this helper's job is ended instead.
    if (job) job.stopOthers();
    else process.kill(-process.pid, "SIGTERM");
  };
  if (stopped) signal();
  const forwarded = (async () => {
    const decoder = new TextDecoder();
    let pending = "";
    for await (const chunk of child.stderr) {
      pending += decoder.decode(chunk, { stream: true });
      const parts = pending.split(/[\r\n]+/);
      pending = parts.pop() ?? "";
      for (const text of parts)
        if (text.trim()) process.stdout.write(`${JSON.stringify({ progress: text.trim() })}\n`);
    }
  })().catch(() => {});
  const limit = setTimeout(stop, task.seconds * 1000);
  const code = await child.exited;
  clearTimeout(limit);
  const emptied = async () => {
    const deadline = performance.now() + graceMs;
    while (!group.alone() && performance.now() < deadline) await Bun.sleep(25);
    return group.alone();
  };
  if (!(await emptied())) {
    // Git has exited. Whatever it started is asked once more before the group is forced.
    signal();
    if (!(await emptied())) {
      // The group includes this helper. Forced death cannot publish exit proof.
      group.force();
      throw Error("Unconfirmed group exit");
    }
  }
  // Every writer of the progress pipe has exited, so its end is reached.
  await forwarded;
  const fd = openSync(`${task.result}.tmp`, "wx", 0o600);
  try {
    writeFileSync(
      fd,
      JSON.stringify({ ...identity, token: task.token, code: stopped ? 1 : code, stopped }),
    );
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(`${task.result}.tmp`, task.result);
  lines.close();
  process.exit(0);
}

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

export async function runCloneWorker(raw: unknown) {
  const task = v.parse(cloneTaskSchema, raw);
  const job =
    process.platform === "win32"
      ? (await import("../worktree/worktree-windows")).ownWindowsJob()
      : null;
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
  lines.once("close", () => {
    permit.reject(Error("Owner left before the permit"));
    stop();
  });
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
      pending = (parts.pop() ?? "").slice(-4096);
      for (const text of parts)
        if (text.trim())
          process.stdout.write(`${JSON.stringify({ progress: text.trim().slice(0, 1024) })}\n`);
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
    signal();
    if (!(await emptied())) {
      group.force();
      throw Error("Unconfirmed group exit");
    }
  }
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

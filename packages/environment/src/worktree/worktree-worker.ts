import { Database } from "bun:sqlite";
import { closeSync, fsyncSync, openSync, renameSync, writeFileSync } from "node:fs";
import * as v from "valibot";

export const worktreeWorkerCommand = "--internal-worktree-writer";
const taskSchema = v.strictObject({
  token: v.pipe(v.string(), v.uuid()),
  lease: v.string(),
  result: v.string(),
  cwd: v.string(),
  argv: v.tupleWithRest([v.string()], v.string()),
  seconds: v.picklist([300, 900]),
  env: v.optional(v.record(v.string(), v.string())),
  /** Set for a setup command. The helper keeps the tail of its combined output here. */
  log: v.optional(v.string()),
});
export const writerOutputLimit = 16384;
export const writerStopGraceMs = 2000;
export const writerStopConfirmMs = 2000;

function ps(...args: string[]) {
  const result = Bun.spawnSync(["/bin/ps", ...args], {
    detached: true,
    timeout: 2000,
    env: { ...process.env, LC_ALL: "C", TZ: "UTC" },
  });
  if (result.exitCode !== 0) throw Error("Cannot observe process");
  return result.stdout.toString().trim();
}
let daemonJob: Promise<void> | undefined;
export async function ownDaemonDescendants() {
  if (process.platform !== "win32") return;
  daemonJob ??= import("./worktree-windows").then(({ ownWindowsJob }) => {
    ownWindowsJob();
  });
  await daemonJob;
}
export async function writerStart(pid: number) {
  if (process.platform === "win32")
    return (await import("./worktree-windows")).windowsProcessStart(pid);
  const time = Date.parse(`${ps("-o", "lstart=", "-p", String(pid))} GMT`);
  if (!Number.isSafeInteger(time)) throw Error("Invalid process start time");
  return time;
}
export function ownPosixGroup(terminate: () => void) {
  const pid = process.pid;
  if (Number(ps("-o", "pgid=", "-p", String(pid))) !== pid)
    throw Error("Writer needs a private process group");
  // Stay alive to verify all members have stopped. An outside SIGTERM asks for the same stop.
  process.on("SIGTERM", terminate);
  const members = () => {
    const rows = ps("-A", "-o", "pid=", "-o", "pgid=")
      .split("\n")
      .map((row) => {
        const match = /^\s*(\d+)\s+(\d+)\s*$/.exec(row);
        if (!match) throw Error("Unknown process group membership");
        return { pid: Number(match[1]), group: Number(match[2]) };
      })
      .filter((member) => member.group === pid);
    if (!rows.some((member) => member.pid === pid)) throw Error("Writer group leader unconfirmed");
    return rows;
  };
  return {
    alone() {
      return members().length === 1;
    },
    force() {
      process.kill(-pid, "SIGKILL");
    },
    stopOthers() {
      for (const member of members())
        if (member.pid !== pid)
          try {
            process.kill(member.pid, "SIGKILL");
          } catch {
            /* The member exited after the listing. */
          }
    },
  };
}
function stdinLines() {
  const reader = Bun.stdin.stream().getReader(),
    decoder = new TextDecoder();
  let buffered = "";
  return {
    /** A final unterminated line is returned once. Null means the pipe closed. */
    async next(): Promise<string | null> {
      for (;;) {
        const at = buffered.indexOf("\n");
        if (at >= 0) {
          const line = buffered.slice(0, at);
          buffered = buffered.slice(at + 1);
          return line;
        }
        const chunk = await reader.read();
        if (chunk.done) {
          const rest = buffered;
          buffered = "";
          return rest || null;
        }
        buffered += decoder.decode(chunk.value, { stream: true });
      }
    },
    close() {
      void reader.cancel().catch(() => {});
    },
  };
}
export async function runWorktreeWorker(arg: string | undefined) {
  const raw = JSON.parse(arg ?? "null");
  if (raw?.kind === "directoryLease")
    return (await import("../checkpoint/directory-lease")).runDirectoryWriter(raw);
  if (raw?.kind === "projectClone")
    return (await import("../project/project-clone-worker")).runCloneWorker(raw);
  let status = 0;
  try {
    await runWriterTask(v.parse(taskSchema, raw));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    status = 1;
  }
  // A read can remain pending on the open permission pipe. Exit releases the OS lease.
  process.exit(status);
}
async function runWriterTask(task: v.InferOutput<typeof taskSchema>) {
  const stop = Promise.withResolvers<"requested">();
  let stopping = false;
  const group =
    process.platform === "win32"
      ? (await import("./worktree-windows")).ownWindowsJob()
      : ownPosixGroup(() => {
          if (!stopping) stop.resolve("requested");
        });
  const identity = { pid: process.pid, startedAt: await writerStart(process.pid) };
  const db = new Database(task.lease);
  const lines = stdinLines();
  try {
    db.run("BEGIN EXCLUSIVE");
    const permissionTimeout = setTimeout(() => process.exit(1), 5000);
    let input: Buffer;
    try {
      process.stdout.write(`${JSON.stringify(identity)}\n`);
      const first = await lines.next();
      if (first === null) throw Error("Permission pipe closed");
      const permit = v.parse(
        v.strictObject({ token: v.literal(task.token), input: v.string() }),
        JSON.parse(first),
      );
      input = Buffer.from(permit.input, "base64");
    } finally {
      clearTimeout(permissionTimeout);
    }
    void (async () => {
      for (let line = await lines.next(); line !== null; line = await lines.next()) {
        let message: unknown;
        try {
          message = JSON.parse(line);
        } catch {
          continue;
        }
        if (v.is(v.object({ cancel: v.literal(task.token) }), message)) stop.resolve("requested");
      }
    })().catch(() => {});
    const captured = task.log !== undefined;
    const child = Bun.spawn(task.argv, {
      cwd: task.cwd,
      ...(task.env && { env: { ...process.env, ...task.env } }),
      stdin: input.length ? input : "ignore",
      stdout: captured ? "pipe" : "ignore",
      stderr: captured ? "pipe" : "ignore",
    });
    let tail = Buffer.alloc(0),
      truncated = false;
    const drain = async (stream: ReadableStream<Uint8Array> | undefined) => {
      if (!stream) return;
      for await (const chunk of stream) {
        tail = Buffer.concat([tail, chunk]);
        if (tail.length > writerOutputLimit) {
          tail = tail.subarray(tail.length - writerOutputLimit);
          truncated = true;
        }
      }
    };
    const streams = child as { stdout?: unknown; stderr?: unknown };
    const drained = Promise.all(
      [streams.stdout, streams.stderr].map((stream) =>
        drain(stream instanceof ReadableStream ? stream : undefined),
      ),
    ).catch(() => {});
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<"deadline">((resolve) => {
      timer = setTimeout(() => resolve("deadline"), task.seconds * 1000);
    });
    const first = await Promise.race([
      child.exited.then((code) => ({ code })),
      stop.promise.then((reason) => ({ reason })),
      deadline.then((reason) => ({ reason })),
    ]);
    clearTimeout(timer);
    const stopped = "reason" in first ? first.reason : group.alone() ? null : "descendants";
    if (stopped) {
      stopping = true;
      if (process.platform !== "win32") process.kill(-process.pid, "SIGTERM");
      else if (child.exitCode === null) child.kill("SIGTERM");
      const settled = async (ms: number) => {
        const until = performance.now() + ms;
        while (!group.alone() && performance.now() < until) await Bun.sleep(25);
        return group.alone();
      };
      if (!(await settled(writerStopGraceMs))) {
        group.stopOthers();
        if (!(await settled(writerStopConfirmMs))) {
          // The group includes this helper. Forced death cannot publish exit proof.
          group.force();
          throw Error("Unconfirmed group exit");
        }
      }
    }
    const code = await child.exited;
    // A writer that left the group can still hold the pipe. Its output belongs to no confirmed exit.
    await Promise.race([drained, Bun.sleep(250)]);
    if (task.log !== undefined)
      writeFileSync(task.log, JSON.stringify({ truncated, text: tail.toString("utf8") }), {
        mode: 0o600,
      });
    const fd = openSync(`${task.result}.tmp`, "wx", 0o600);
    try {
      writeFileSync(
        fd,
        JSON.stringify({
          ...identity,
          token: task.token,
          code: stopped ? 1 : code,
          ...(stopped && { stopped }),
        }),
      );
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(`${task.result}.tmp`, task.result);
  } finally {
    lines.close();
    db.close(true);
  }
}

import { Database } from "bun:sqlite";
import { join } from "node:path";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import * as v from "valibot";
import { ProcessIdentitySchema, type ProcessIdentity } from "@kraka/protocol";
import { worktreeWorkerCommand, writerStart } from "./worktree-worker";
import type { Managed } from "./worktree-storage";
import { exists } from "./worktree-git";
const exitRecord = v.strictObject({
  ...ProcessIdentitySchema.entries,
  token: v.string(),
  code: v.number(),
  stopped: v.optional(v.picklist(["requested", "deadline", "descendants"])),
});
export type WriterExit = Pick<v.InferOutput<typeof exitRecord>, "code" | "stopped">;
const outputRecord = v.strictObject({ truncated: v.boolean(), text: v.string() });
/** Writers this daemon started and can still reach over their permission pipe. */
const live = new Map<string, { cancel(): boolean }>();
type Active = NonNullable<Managed["active"]>;
function paths(state: string, token: string) {
  const dir = join(state, "worktree-writers");
  return { dir, result: join(dir, `${token}.exit`), log: join(dir, `${token}.log`) };
}
export function checkoutLease(state: string, directoryId: string) {
  const directory = join(state, "worktree-writers");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const db = new Database(join(directory, `${directoryId}.sqlite`), { create: true });
  try {
    db.run("PRAGMA busy_timeout=5000");
    db.run("BEGIN EXCLUSIVE");
    return db;
  } catch (error) {
    db.close(true);
    throw error;
  }
}
export function outcome(state: string, active: Active) {
  return exitEvidence(state, active)?.code ?? null;
}
/** The setup helper writes its output tail before the exit record. */
export function writerOutput(state: string, token: string) {
  const path = paths(state, token).log;
  if (!exists(path)) return null;
  const parsed = v.safeParse(outputRecord, JSON.parse(readFileSync(path, "utf8")));
  return parsed.success ? parsed.output : null;
}
/** Ask one identified writer to stop. A replaced or exited process is never signalled. */
export async function cancelWriter(active: Active) {
  const handle = live.get(active.token);
  if (handle) return handle.cancel();
  // Windows ends orphaned writers with the daemon's job. POSIX orphans keep their own group.
  if (process.platform === "win32") return false;
  const started = await writerStart(active.process.pid).catch(() => null);
  if (started !== active.process.startedAt) return false;
  try {
    process.kill(active.process.pid, "SIGTERM");
    return true;
  } catch {
    return false;
  }
}
export function exitEvidence(state: string, active: Active): WriterExit | null {
  const path = paths(state, active.token).result;
  if (!exists(path)) return null;
  const record = v.parse(exitRecord, JSON.parse(readFileSync(path, "utf8")));
  if (
    record.token !== active.token ||
    record.pid !== active.process.pid ||
    record.startedAt !== active.process.startedAt
  )
    throw Error("Foreign writer evidence");
  return { code: record.code, ...(record.stopped && { stopped: record.stopped }) };
}
export function forgetOutcome(state: string, token: string) {
  rmSync(paths(state, token).result, { force: true });
  rmSync(paths(state, token).log, { force: true });
}
export async function waitForOriginal(state: string, active: Active) {
  const deadline = performance.now() + (active.kind === "git" ? 300000 : 900000) + 4000;
  while (outcome(state, active) === null) {
    const started = await writerStart(active.process.pid).catch(() => null);
    if (started !== active.process.startedAt || performance.now() >= deadline)
      return exitEvidence(state, active);
    await Bun.sleep(50);
  }
  return exitEvidence(state, active);
}
export async function runWriter(
  state: string,
  directoryId: string,
  kind: Active["kind"],
  cwd: string,
  argv: string[],
  input: Buffer,
  register: (active: Active) => void,
  env?: Record<string, string>,
  /** Keep the tail of the command's output. Setup always does. */
  capture = kind === "setup",
) {
  const token = crypto.randomUUID(),
    { dir, result, log } = paths(state, token);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const task = {
    token,
    lease: join(dir, `${directoryId}.sqlite`),
    result,
    cwd,
    argv,
    seconds: kind === "git" ? 300 : 900,
    ...(env && { env }),
    ...(capture && { log }),
  };
  const entry = Bun.isStandaloneExecutable ? [] : [Bun.main];
  const child = Bun.spawn(
    [process.execPath, ...entry, worktreeWorkerCommand, JSON.stringify(task)],
    {
      detached: process.platform !== "win32",
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const errors = new Response(child.stderr).text();
  try {
    const stream = child.stdout.getReader(),
      decoder = new TextDecoder();
    let header = "";
    while (!header.includes("\n")) {
      const chunk = await stream.read();
      if (chunk.done) throw Error(`Writer lease unavailable: ${await errors}`);
      header += decoder.decode(chunk.value, { stream: true });
    }
    const identity: ProcessIdentity = v.parse(ProcessIdentitySchema, JSON.parse(header));
    if (identity.pid !== child.pid) throw Error("Wrong writer");
    const active = { token, kind, process: identity };
    register(active);
    live.set(token, {
      cancel() {
        try {
          child.stdin.write(`${JSON.stringify({ cancel: token })}\n`);
          child.stdin.flush();
          return true;
        } catch {
          return false;
        }
      },
    });
    // The pipe stays open after the permit so this daemon can cancel the same writer.
    child.stdin.write(`${JSON.stringify({ token, input: input.toString("base64") })}\n`);
    child.stdin.flush();
    const status = await child.exited;
    if (status !== 0) throw Error(`Unconfirmed writer exit: ${await errors}`);
    const exit = exitEvidence(state, active);
    if (exit === null) throw Error("Missing writer exit");
    return { code: exit.code, stopped: exit.stopped ?? null, active };
  } finally {
    live.delete(token);
    child.stdin.end();
    await child.exited;
    await errors;
  }
}

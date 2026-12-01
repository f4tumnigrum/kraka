import { dlopen } from "bun:ffi";
import { writerStart } from "@kraka/environment";
import type { ProcessIdentity } from "@kraka/protocol";
const mac = process.platform === "darwin";
const libc = mac
  ? dlopen("/usr/lib/libSystem.B.dylib", { getsid: { args: ["i32"], returns: "i32" } })
  : null;

// A job-control shell may put foreground and background jobs in different
// process groups. forkpty creates one private session containing those groups.
function members(leader: number) {
  const columns = mac ? "pid=,stat=" : "pid=,stat=,sid=";
  const ps = Bun.spawnSync(["/bin/ps", "-A", "-o", columns], {
    env: { ...process.env, LC_ALL: "C" },
  });
  if (ps.exitCode !== 0) throw Error("Cannot verify terminal session membership");
  const result: number[] = [];
  for (const line of ps.stdout.toString().trim().split("\n")) {
    const [id, status, session] = line.trim().split(/\s+/);
    const pid = Number(id);
    if (!Number.isSafeInteger(pid) || pid <= 0 || !status) throw Error("Unknown terminal process");
    if (!status.startsWith("Z") && (libc ? libc.symbols.getsid(pid) : Number(session)) === leader)
      result.push(pid);
  }
  return result;
}
export async function cleanupSession(owner: ProcessIdentity) {
  const verified = new Map<number, number>();
  for (const signal of ["SIGHUP", "SIGKILL"] as const) {
    const active = members(owner.pid);
    if (!active.length) return true;
    const leader = await writerStart(owner.pid).catch(() => null);
    // A reused PID is a different session. Never signal its members.
    if (leader !== null && leader !== owner.startedAt) return true;
    if (leader === owner.startedAt && active.includes(owner.pid)) {
      for (const pid of active) {
        const started = await writerStart(pid).catch(() => null);
        if (started !== null) verified.set(pid, started);
      }
    }
    // Check the leader last so jobs have a chance to exit with their shell.
    for (const pid of active.filter((id) => id !== owner.pid).concat(owner.pid)) {
      const started = verified.get(pid);
      if (started === undefined || (await writerStart(pid).catch(() => null)) !== started) continue;
      try {
        process.kill(pid, signal);
      } catch (e) {
        if (!(e instanceof Error && "code" in e && e.code === "ESRCH")) throw e;
      }
    }
    const deadline = performance.now() + 2000;
    do {
      if (!members(owner.pid).length) return true;
      await Bun.sleep(20);
    } while (performance.now() < deadline);
  }
  return false;
}

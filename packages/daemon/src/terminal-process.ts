import { writerStart } from "@kraka/environment";
import type { ProcessIdentity } from "@kraka/protocol";
async function sameWindowsProcess(p: ProcessIdentity) {
  try {
    process.kill(p.pid, 0);
  } catch (e) {
    if (e instanceof Error && "code" in e && e.code === "ESRCH") return false;
    throw e;
  }
  try {
    return (await writerStart(p.pid)) === p.startedAt;
  } catch (e) {
    try {
      process.kill(p.pid, 0);
    } catch (probe) {
      if (probe instanceof Error && "code" in probe && probe.code === "ESRCH") return false;
    }
    throw e;
  }
}
export async function cleanupShell(p: ProcessIdentity, stopWindows?: (force: boolean) => void) {
  if (process.platform !== "win32") return (await import("./terminal-posix")).cleanupSession(p);
  for (const force of [false, true]) {
    if (!(await sameWindowsProcess(p))) return true;
    if (stopWindows) stopWindows(force);
    else if (force) process.kill(p.pid, "SIGKILL");
    const deadline = performance.now() + 2000;
    do {
      if (!(await sameWindowsProcess(p))) return true;
      await Bun.sleep(20);
    } while (performance.now() < deadline);
  }
  return false;
}

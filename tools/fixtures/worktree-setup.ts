// A project setup command for the worktree lifecycle suite.
// It reports its attempt, directory and process over the suite's private loopback socket before doing anything else.
import { existsSync } from "node:fs";
import { connect } from "node:net";

const [port, role = "script"] = process.argv.slice(2);
if (!port) throw Error("Expected the suite port");
const socket = connect({ host: "127.0.0.1", port: Number(port) });
await new Promise<void>((resolve, reject) => {
  socket.once("connect", resolve);
  socket.once("error", reject);
});
const report = {
  role,
  pid: process.pid,
  cwd: process.cwd(),
  attemptId: process.env.KRAKA_SETUP_ATTEMPT_ID ?? null,
  worktreeId: process.env.KRAKA_WORKTREE_ID ?? null,
  generation: process.env.KRAKA_WORKTREE_GENERATION ?? null,
};
await new Promise<void>((resolve) => socket.write(`${JSON.stringify(report)}\n`, () => resolve()));
console.log(`setup ${role} attempt ${report.attemptId}`);
if (role === "script" && existsSync("setup-pass")) {
  socket.end();
  process.exit(0);
}
if (role === "script" && !existsSync("setup-wait")) {
  socket.end();
  process.exit(7);
}
// Both the script and its descendant stay alive until the helper stops their group.
if (role === "script")
  Bun.spawn([process.execPath, import.meta.path, port, "descendant"], {
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
  });
setInterval(() => {}, 60000);

import { Database } from "bun:sqlite";
import { join } from "node:path";
import { startWriter } from "../../packages/daemon/src/host/writer-host";

const [role, state] = process.argv.slice(2);
if (!state || !role) throw Error("Missing descendant fixture argument");
const dir = state;

function spawn(role: "executor" | "worker") {
  Bun.spawn([process.execPath, import.meta.filename, role, dir], {
    cwd: dir,
    stdin: "ignore",
    stdout: "ignore",
    stderr: "inherit",
    ipc: (message) => process.send?.(message),
  });
}

if (role === "writer") {
  const writer = await startWriter(dir, null);
  if (writer.kind !== "ready") throw Error("Expected an owned writer");
  spawn("executor");
} else if (role === "executor" || role === "worker") {
  const db = new Database(join(dir, role + ".sqlite"));
  db.exec("CREATE TABLE held (id INTEGER); BEGIN EXCLUSIVE");
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch() {
      db.close(true);
      void server.stop();
      return new Response();
    },
  });
  process.send?.({ peer: { role, pid: process.pid, cleanup: server.url.href } });
  if (role === "executor") spawn("worker");
} else throw Error("Unknown descendant role");

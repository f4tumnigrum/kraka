import { Database } from "bun:sqlite";
import { join } from "node:path";
import { startWriter } from "../../packages/daemon/src/first-send";
import { ownDaemonDescendants } from "@kraka/environment";
import * as v from "valibot";

const [role, state] = process.argv.slice(2);
if (!state || !role) throw Error("Missing descendant fixture argument");
const dir = state;

async function startPeer(role: "executor" | "worker") {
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
  return { role, pid: process.pid, cleanup: server.url.href };
}

if (role === "writer") {
  await ownDaemonDescendants();
  const writer = await startWriter(state, null);
  if (writer.kind !== "ready") throw Error("Expected an owned writer");
  Bun.spawn([process.execPath, import.meta.filename, "executor", dir], {
    cwd: state,
    stdin: "ignore",
    stdout: "ignore",
    stderr: "inherit",
    ipc(message: unknown) {
      process.send?.(message);
    },
  });
} else if (role === "executor") {
  const own = await startPeer("executor");
  const worker = Promise.withResolvers<{ role: "worker"; pid: number; cleanup: string }>();
  Bun.spawn([process.execPath, import.meta.filename, "worker", dir], {
    cwd: state,
    stdin: "ignore",
    stdout: "ignore",
    stderr: "inherit",
    ipc(message: unknown) {
      const result = v.safeParse(
        v.object({
          peer: v.object({
            role: v.literal("worker"),
            pid: v.number(),
            cleanup: v.string(),
          }),
        }),
        message,
      );
      if (result.success) worker.resolve(result.output.peer);
    },
  });
  process.send?.({ peer: own });
  process.send?.({ peer: await worker.promise });
} else if (role === "worker") {
  process.send?.({ peer: await startPeer("worker") });
} else throw Error("Unknown descendant role");

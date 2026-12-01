import { createConnection } from "node:net";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import * as v from "valibot";

// The controller listens on a socket inside the private state directory. Windows runs the service
// under another account, which the default pipe ACL lets read but not write, so there the
// controller listens on a loopback port and the token from this private file identifies the peer.
const configSchema = v.strictObject({
  pipePath: v.optional(v.pipe(v.string(), v.minLength(1))),
  port: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(65535))),
  token: v.pipe(v.string(), v.minLength(32)),
  healthFailure: v.optional(v.boolean()),
});
type BarrierPoint =
  | "dispatch"
  | "startupBeforeDatabase"
  | "backupVerified"
  | "pointerSelected"
  | "beforeStepCommit"
  | "afterStepCommit"
  | "finalHeaderCommitted";

export async function pauseAtBarrier(input: {
  stateDirectory: string;
  point: BarrierPoint;
  commandId: string;
  step?: string;
}) {
  let raw: string;
  try {
    raw = await readFile(join(input.stateDirectory, "upgrade", "fixture.json"), "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return;
    throw error;
  }
  const config = v.parse(configSchema, JSON.parse(raw));
  if (!config.pipePath === !config.port) throw Error("Invalid upgrade fixture controller");
  const socket = config.port
    ? createConnection({ host: "127.0.0.1", port: config.port })
    : createConnection(config.pipePath ?? "");
  const closed = Promise.withResolvers<void>();
  let buffer = "";
  socket.on("data", (chunk) => {
    buffer += chunk.toString();
    if (buffer.split("\n").includes("release")) closed.resolve();
  });
  socket.on("error", (error) => closed.reject(error));
  socket.on("close", () => closed.reject(Error("Upgrade fixture controller disconnected")));
  await new Promise<void>((resolve, reject) => {
    socket.once("connect", resolve);
    socket.once("error", reject);
  });
  socket.write(JSON.stringify({ token: config.token, pid: process.pid, ...input }) + "\n", "utf8");
  await closed.promise;
  socket.end();
}

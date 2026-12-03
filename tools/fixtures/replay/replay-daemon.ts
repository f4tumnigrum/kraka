import { existsSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { listenBrowserDaemon, openAccessHost, replayScriptExecutor } from "@kraka/daemon/testing";
import { configureLocalOwner } from "../common/local-owner";
import { connectLocalOwner } from "../common/local-owner-client";
import { accepted } from "../common/writer-fixture";

const { values } = parseArgs({
  args: process.argv.slice(2),
  options: {
    "state-dir": { type: "string" },
    scripts: { type: "string" },
    interface: { type: "string" },
    port: { type: "string" },
  },
});
const stateDir = values["state-dir"];
if (!stateDir) throw Error("Expected --state-dir DIR");
if (values.port !== undefined && !/^\d+$/.test(values.port)) throw Error("Expected --port N");
const emit = (message: object) => process.stdout.write(`${JSON.stringify(message)}\n`);

const restarted = existsSync(join(stateDir, "local-owner.json"));
await configureLocalOwner(stateDir, [
  "workspace.change",
  "thread.send",
  "thread.view",
  "settings.change",
]);
const host = await openAccessHost(stateDir, {
  present: async () => true,
  approve: async () => true,
});
const replay = replayScriptExecutor(values.scripts ? { scripts: values.scripts.split(",") } : {});
const daemon = await listenBrowserDaemon(
  stateDir,
  {
    host: "127.0.0.1",
    port: Number(values.port ?? "0"),
    ...(values.interface ? { interfaceDirectory: values.interface } : {}),
  },
  { access: host, families: [replay.family] },
);
if (!daemon.instance) throw Error("The replay daemon has no writer");
const client = await connectLocalOwner(stateDir, daemon.instance);
if (!restarted)
  accepted(
    (await client.send("executor.configure", replay.configure())).receipt,
    "executorConfigured",
  );
client.close();

let stopping: Promise<void> | null = null;
function stop() {
  stopping ??= daemon.shutdown().finally(() => host.close());
  return stopping;
}
process.once("SIGTERM", () => void stop().then(() => process.exit(0)));
const lines = createInterface({ input: process.stdin });
lines.on("line", async (line) => {
  const op = line.trim();
  if (op === "release") emit({ event: "released", count: replay.release() });
  else if (op === "stop") {
    await stop();
    emit({ event: "stopped" });
    lines.close();
  }
});
emit({
  event: "ready",
  origin: daemon.ready.origin,
  stateDir,
  restarted,
  instanceId: replay.instanceId,
  models: replay.models,
});

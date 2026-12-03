import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { inspectInstancePublication } from "@kraka/environment";

export const socketRecord = "desktop-interface-socket.json";

async function instance(args: string[]) {
  const { values } = parseArgs({
    args,
    options: { "state-dir": { type: "string" }, json: { type: "boolean" } },
    allowPositionals: false,
  });
  const stateDir = values["state-dir"];
  if (!stateDir || !values.json) throw Error("Expected instance --state-dir DIR --json");
  const observed = await inspectInstancePublication(resolve(stateDir));
  if (observed === "unconfirmed") throw Error("Writer present or inaccessible");
  if (observed === "stopped") return null;
  const listening = JSON.parse(readFileSync(join(stateDir, socketRecord), "utf8")) as {
    readonly origin: string;
    readonly pid: number;
  };
  if (listening.pid !== observed.pid) return null;
  const endpoint = new URL("/ws", listening.origin);
  endpoint.protocol = "ws:";
  return { ...observed, endpoint: endpoint.href };
}

if (import.meta.main) {
  const [command, ...rest] = process.argv.slice(2);
  if (command !== "instance") {
    process.stderr.write("The desktop fixture launcher only answers instance\n");
    process.exit(2);
  }
  process.stdout.write(`${JSON.stringify(await instance(rest))}\n`);
}

import { parseArgs } from "node:util";
import { discoverInterface } from "../src/connection/static-interface";
import { startForeground } from "../src/host/foreground";
import { replayScriptExecutor } from "./replay-scripts";

const { values } = parseArgs({
  args: process.argv.slice(2),
  options: { "state-dir": { type: "string" }, interface: { type: "string" } },
});
const stateDir = values["state-dir"];
if (!stateDir) throw Error("Expected --state-dir DIR");
const site = values.interface === undefined ? undefined : await discoverInterface(values.interface);
await startForeground(stateDir, "desktop", undefined, site ?? undefined, [
  replayScriptExecutor({ paceMs: 20 }).family,
]);

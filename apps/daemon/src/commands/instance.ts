import { parseArgs } from "node:util";
import { stateDirectoryOf } from "@kraka/client-runtime/state-directory";
import { inspectInstancePublication } from "@kraka/environment";
export async function run(args: string[]) {
  const { values } = parseArgs({
    args,
    options: { "state-dir": { type: "string" }, json: { type: "boolean" } },
    allowPositionals: false,
  });
  if (!values.json) throw Error("Expected instance [--state-dir DIR] --json");
  const observed = await inspectInstancePublication(stateDirectoryOf(values["state-dir"]));
  if (observed === "unconfirmed")
    throw Error("Writer present or inaccessible; ownership unconfirmed");
  console.log(JSON.stringify(observed === "stopped" ? null : observed));
}

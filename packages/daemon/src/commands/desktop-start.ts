import { parseArgs } from "node:util";
import { startForeground } from "../host/foreground";
export async function desktopStart(args: string[]) {
  const { values } = parseArgs({ args, options: { "state-dir": { type: "string" } } });
  if (!values["state-dir"]) throw Error("Missing desktop state directory");
  await startForeground(values["state-dir"], "desktop");
}

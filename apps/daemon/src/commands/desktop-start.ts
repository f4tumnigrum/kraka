import { parseArgs } from "node:util";
import { stateDirectoryOf } from "@kraka/client-runtime/state-directory";
import { startForeground } from "../host/foreground";
export async function desktopStart(args: string[]) {
  const { values } = parseArgs({ args, options: { "state-dir": { type: "string" } } });
  await startForeground(stateDirectoryOf(values["state-dir"]), "desktop");
}

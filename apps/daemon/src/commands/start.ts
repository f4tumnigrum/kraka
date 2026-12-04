import { parseInstalledCommand } from "./installed-arguments";
import { resolve } from "node:path";
import { createReplayAdapter, parseReplayRecording } from "@kraka/adapter-replay";
import { startWriter } from "../host/writer-host";
import { startForeground } from "../host/foreground";
import { discoverInterface } from "../connection/static-interface";
export async function run(args: string[]) {
  const parsed = parseInstalledCommand("start", args);
  if (parsed.kind === "foreground") {
    const site =
      parsed.interfaceDirectory === undefined
        ? undefined
        : await discoverInterface(parsed.interfaceDirectory);
    await startForeground(
      parsed.stateDir,
      parsed.action,
      undefined,
      site ?? undefined,
      undefined,
      parsed.linkedOrigins,
    );
    if (parsed.action === "background")
      process.stdout.write(
        `${JSON.stringify({ kind: "background", stateDirectory: parsed.stateDir })}\n`,
      );
  } else {
    const recording =
      parsed.recording === null
        ? null
        : parseReplayRecording(await Bun.file(resolve(parsed.recording)).text());
    const writer = await startWriter(
      parsed.stateDir,
      recording
        ? {
            adapter: createReplayAdapter(recording),
            modelId: recording.modelId,
            expectedText: recording.expectedText,
          }
        : null,
    );
    if (writer.kind === "unconfirmed") throw new Error(writer.reason);
    if (writer.kind === "ready") {
      if (process.connected) process.once("disconnect", writer.close);
      process.once("SIGTERM", writer.close);
      process.once("SIGINT", writer.close);
    }
    console.log(JSON.stringify({ kind: writer.kind, publication: writer.instance }));
  }
}

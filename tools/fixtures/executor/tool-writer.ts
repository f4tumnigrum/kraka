import { toolFamily } from "@kraka/adapter-replay/testing";
import { startWriter } from "@kraka/daemon/testing";
import { answerActions } from "./tool-writer-scenario";
import { toolWriterScenarios } from "./tool-writer-scenarios";
import { runIfWorktreeWorker } from "../writer/writer-reentry";

// The main program of every writer a tool scenario starts:
//   bun tool-writer.ts <scenario name> <state directory> [parameters…]
// It is a real writer whose executor family is the tool family. The scenario adds the probe
// points and the actions of one case.
await runIfWorktreeWorker();
const [name, dir, ...parameters] = process.argv.slice(2);
if (!name || !dir || !process.send) throw Error("Expected private writer");
if (!Object.hasOwn(toolWriterScenarios, name))
  throw Error(
    `Unknown tool writer scenario ${name}. Known: ${Object.keys(toolWriterScenarios).join(", ")}`,
  );
const publish = process.send.bind(process);
const scenario = toolWriterScenarios[name as keyof typeof toolWriterScenarios]({
  publish,
  parameters,
});
const family = await toolFamily(publish);
const writer = await startWriter(dir, null, {
  options: { families: [family] },
  probe: scenario.probe,
});
if (writer.kind !== "ready") throw Error("Expected owned writer");
publish({ event: "ready", publication: writer.instance });
process.on(
  "message",
  answerActions(scenario, writer, { publish, disconnect: () => process.disconnect?.() }),
);
process.on("disconnect", () => process.exit(0));

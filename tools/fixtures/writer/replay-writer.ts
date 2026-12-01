import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createReplayAdapter, parseReplayRecording } from "@kraka/adapter-replay";
import { startWriter } from "@kraka/daemon/testing";
import { fixture } from "../replay/replay-launch";
import { replayWriterScenarios } from "./replay-writer-scenarios";
import { faults } from "./writer-scenarios/faults-scenario";
import { runIfWorktreeWorker } from "./writer-reentry";
await runIfWorktreeWorker();

const [stateDir, root, point] = process.argv.slice(2);
if (!stateDir || !root || !point) throw new Error("Expected state and product roots");
const recording = parseReplayRecording(readFileSync(join(root, fixture), "utf8"));
const adapter = createReplayAdapter(recording);
// A name that is no scenario is a fault point, or no point at all: the faults scenario stops at
// the points it knows and passes every other.
const scenario = Object.hasOwn(replayWriterScenarios, point)
  ? replayWriterScenarios[point as keyof typeof replayWriterScenarios]
  : faults;
const chosen = scenario({
  state: stateDir,
  root,
  point,
  adapter,
  recording,
});
const writer = await startWriter(
  stateDir,
  {
    adapter,
    expectedText: recording.expectedText,
    modelId: recording.modelId,
    ...(chosen.recovery && { recovery: chosen.recovery }),
  },
  {
    ...chosen.setup,
    probe: {
      ...chosen.setup.probe,
      gitProcess(directory, granularity) {
        process.send?.({ event: "gitProcess", directory, granularity });
      },
    },
  },
);
if (writer.kind === "unconfirmed") throw new Error(writer.reason);
if (writer.kind === "ready") {
  if (point === "recovery")
    void writer.recovered.then(() =>
      process.send?.({ event: "recovered", instanceId: writer.instance.instanceId }),
    );
  if (process.connected) process.once("disconnect", writer.close);
  process.once("SIGTERM", writer.close);
  process.once("SIGINT", writer.close);
}
console.log(JSON.stringify({ kind: writer.kind, publication: writer.instance }));

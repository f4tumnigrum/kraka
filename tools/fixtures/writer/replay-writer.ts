import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createReplayAdapter, parseReplayRecording } from "@kraka/adapter-replay";
import { runWorktreeWorker, worktreeWorkerCommand } from "@kraka/environment";
import { startWriter } from "@kraka/daemon/testing";
import { fixture } from "../replay/replay-launch";
import { faults } from "./writer-scenarios/faults";
import { localDiff } from "./writer-scenarios/local-diff";
import { projectSettings } from "./writer-scenarios/project-settings";
import { projects } from "./writer-scenarios/projects";
import { recovery } from "./writer-scenarios/recovery";
import { resume } from "./writer-scenarios/resume";
import { scheduledTasks } from "./writer-scenarios/scheduled-tasks";
import { settings } from "./writer-scenarios/settings";
import { workspaceFiles } from "./writer-scenarios/workspace-files";
import { worktreeLifecycle } from "./writer-scenarios/worktree-lifecycle";
import type { Scenario } from "./writer-scenarios/fixture";
const scenarios = new Map<string, Scenario>([
  ["activity-ledger", resume],
  ["local-diff", localDiff],
  ["project-settings", projectSettings],
  ["projects", projects],
  ["recovery", recovery],
  ["resume", resume],
  ["scheduled-tasks", scheduledTasks],
  ["settings", settings],
  ["workspace-files", workspaceFiles],
  ["worktree-lifecycle", worktreeLifecycle],
]);
if (process.argv[2] === worktreeWorkerCommand) {
  await runWorktreeWorker(process.argv[3]);
  process.exit(0);
}

const [stateDir, root, point] = process.argv.slice(2);
if (!stateDir || !root || !point) throw new Error("Expected state and product roots");
const recording = parseReplayRecording(readFileSync(join(root, fixture), "utf8"));
const adapter = createReplayAdapter(recording);
const chosen = (scenarios.get(point) ?? faults)({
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

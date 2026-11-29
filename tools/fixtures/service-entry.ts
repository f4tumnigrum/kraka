import { channel } from "node:diagnostics_channel";
import { appendFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import * as v from "valibot";

const event = v.object({
  kind: v.string(),
  stateDirectory: v.string(),
  instanceId: v.string(),
  pid: v.number(),
});
channel("kraka.directory-writer").subscribe((raw) => {
  const value = v.parse(event, raw);
  appendFileSync(join(value.stateDirectory, "writer-events.jsonl"), JSON.stringify(value) + "\n", {
    mode: 0o600,
  });
});
const stateDirAt = process.argv.indexOf("--state-dir");
if (process.platform === "win32" && stateDirAt >= 0) {
  const directory = process.argv[stateDirAt + 1];
  if (directory)
    channel("kraka.service-manager").subscribe((raw) => {
      appendFileSync(join(directory, "scm-events.jsonl"), JSON.stringify(raw) + "\n", {
        mode: 0o600,
      });
    });
}
const directory = process.argv[stateDirAt + 1];
if (directory) {
  const writeConsoleError = console.error.bind(console);
  console.error = (...values: unknown[]) => {
    appendFileSync(join(directory, "service-stderr.log"), values.map(String).join(" ") + "\n", {
      mode: 0o600,
    });
    writeConsoleError(...values);
  };
}
if (
  process.platform === "win32" &&
  process.argv[2] === "service" &&
  process.argv[3] === "start" &&
  directory &&
  existsSync(join(directory, "fixture-shutdown-enabled"))
) {
  const { runShutdownFixture } = await import("./service-shutdown");
  await runShutdownFixture(directory);
} else {
  await import("../../packages/daemon/src/index");
}

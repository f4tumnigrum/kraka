import { channel } from "node:diagnostics_channel";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as v from "valibot";
import { writerStart } from "@kraka/environment";
import { terminalObserver } from "../../packages/daemon/src/terminal/terminal-supervisor";

// The command a fixture terminal holds: print the marker, then wait on its input. The printed
// line differs from the typed command, so the shell's echo cannot stand in for it.
if (process.argv[2] === "--fixture-marker") {
  process.stdout.write("fixture-marker-output:" + (process.argv[3] ?? "") + "\n");
  for await (const _ of process.stdin);
  process.exit(0);
}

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
if (directory) {
  type Identity = { pid: number; startedAt: number };
  // "present" is the same process; "reused" is another process under the same PID.
  const observed = async (p: Identity | null) => {
    if (!p) return null;
    try {
      return (await writerStart(p.pid)) === p.startedAt ? "present" : "reused";
    } catch {
      return "gone";
    }
  };
  terminalObserver.observe = (e) => {
    const request = join(directory, "fixture-terminal-marker");
    // Only a first generation runs the held command: a successor must start as an empty shell.
    if (e.kind === "opened" && !e.session.previous && existsSync(request)) {
      const marker = v.parse(
        v.pipe(v.string(), v.regex(/^[a-z0-9-]+$/)),
        readFileSync(request, "utf8"),
      );
      const program =
        process.platform === "win32" ? `"${process.execPath}"` : `'${process.execPath}'`;
      e.pty.write(`${program} --fixture-marker ${marker}\r`);
    }
    if (e.kind === "recovered")
      void Promise.all([
        observed("process" in e.previous ? e.previous.process : null),
        observed(e.current.process),
      ]).then(([previousProcess, currentProcess]) =>
        appendFileSync(
          join(directory, "terminal-events.jsonl"),
          JSON.stringify({
            kind: e.kind,
            previous: e.previous,
            current: e.current,
            previousProcess,
            currentProcess,
          }) + "\n",
          { mode: 0o600 },
        ),
      );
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

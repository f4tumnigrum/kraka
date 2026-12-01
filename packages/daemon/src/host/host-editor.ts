import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as v from "valibot";
import type { EditorOutcome, HostEditorLauncher } from "@kraka/environment";

/** The host names its editor as an argument list. The verified path, line and column follow it. */
export const hostEditorFile = "host-editor.json";
const configuration = v.strictObject({
  command: v.tupleWithRest(
    [v.pipe(v.string(), v.minLength(1))],
    v.pipe(v.string(), v.minLength(1)),
  ),
});

function configured(stateDirectory: string) {
  let raw: string;
  try {
    raw = readFileSync(join(stateDirectory, hostEditorFile), "utf8");
  } catch {
    return null;
  }
  try {
    const parsed = v.safeParse(configuration, JSON.parse(raw));
    return parsed.success ? parsed.output.command : null;
  } catch {
    return null;
  }
}

/** Start the configured editor directly. No shell reads the path or the location. */
export function hostEditor(stateDirectory: string): HostEditorLauncher {
  return {
    command({ path, line, column }) {
      const command = configured(stateDirectory);
      if (!command) return null;
      const [executable, ...leading] = command;
      return { executable, argv: [...leading, path, String(line), String(column)] };
    },
    async spawn({ executable, argv }, cwd): Promise<EditorOutcome> {
      let child: Bun.Subprocess;
      try {
        child = Bun.spawn([executable, ...argv], {
          cwd,
          stdin: "ignore",
          stdout: "ignore",
          stderr: "ignore",
        });
      } catch {
        // Nothing started, so the request ends as a refusal instead of an unknown launch.
        return { kind: "failed" };
      }
      // An editor outlives the request and must not hold the daemon open.
      child.unref();
      return child.pid > 0
        ? { kind: "launched" }
        : { kind: "unknown", reason: "processUnconfirmed" };
    },
  };
}

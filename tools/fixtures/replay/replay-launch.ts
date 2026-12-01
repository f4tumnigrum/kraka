import { readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import * as v from "valibot";
import { ReplayRunRequestSchema } from "@kraka/protocol";
import { terminate, within } from "../shared/replay-process";
import { standInEntries } from "@kraka/daemon/testing";
import { repositoryRoot } from "../shared/repository";

export const fixture = "fixtures/executors/codex/basic-turn.jsonl";
// The daemon's main program, from the root of a product tree. A perf run joins it to the tree it
// measures, so it is kept relative; this repository's own copy is standInEntries.daemon.
export const entry = relative(repositoryRoot, standInEntries.daemon).split(sep).join("/");
export const sampleRequest = v.parse(ReplayRunRequestSchema, {
  kind: "replay.run",
  commandId: "run-1",
  permission: "ask",
  input: {
    text: "Print the word amber and report what appeared.",
    references: [],
    attachments: [],
  },
});
export function launch(root: string, dir: string, recording = join(root, fixture)) {
  const command = [
    process.execPath,
    join(root, entry),
    "replay",
    "--state-dir",
    dir,
    "--port",
    "0",
    "--recording",
    recording,
  ];
  const started = performance.now();
  const child = Bun.spawn(command, {
    cwd: root,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const stderr = new Response(child.stderr).text();
  let stdout = "";
  const line = Promise.withResolvers<string | null>();
  const drained = (async () => {
    const decoder = new TextDecoder();
    for await (const bytes of child.stdout) {
      stdout += decoder.decode(bytes, { stream: true });
      const end = stdout.indexOf("\n");
      if (end !== -1) line.resolve(stdout.slice(0, end + 1));
    }
    stdout += decoder.decode();
    line.resolve(null);
  })();
  void drained.catch(line.reject);
  const ready = async () => {
    const record = await line.promise;
    if (record === null) {
      const code = await child.exited;
      return {
        kind: "exit" as const,
        code,
        signal: child.signalCode,
        stdout,
        stderr: await stderr,
      };
    }
    const { url } = v.parse(
      v.strictObject({
        kind: v.literal("ready"),
        url: v.pipe(v.string(), v.regex(/^ws:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/replay$/)),
      }),
      JSON.parse(record),
    );
    if (
      new URL(url).port === "0" ||
      (await readFile(join(dir, "replay-endpoint.json"), "utf8")) !== record
    )
      throw new Error("Invalid replay endpoint publication");
    return { kind: "ready" as const, url };
  };
  return {
    child,
    started,
    ready: () => within(ready(), Math.max(0, started + 10000 - performance.now()), "Daemon ready"),
    stop: async () => {
      await terminate(child);
      await Promise.all([drained, stderr]);
    },
  };
}

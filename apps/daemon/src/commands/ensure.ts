import { spawn } from "node:child_process";
import { closeSync, constants, openSync } from "node:fs";
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { ownedDirectory } from "@kraka/client-runtime/private-directory";
import { stateDirectoryOf } from "@kraka/client-runtime/state-directory";
import { inspectInstancePublication, type InstancePublication } from "@kraka/environment";

declare const KRAKA_DAEMON_ENTRY: boolean;

export type EnsureResult = { kind: "running" | "started"; publication: InstancePublication };

export function selfLauncher(): string[] {
  return typeof KRAKA_DAEMON_ENTRY !== "undefined" && KRAKA_DAEMON_ENTRY
    ? [process.execPath]
    : [process.execPath, Bun.main];
}

async function ownerSocketReady(directory: string) {
  if (process.platform === "win32") return true;
  return lstat(join(directory, "owner.sock")).then(
    (s) => s.isSocket(),
    () => false,
  );
}

export async function ensureRunning(input: {
  stateDirectory: string;
  launcher?: readonly string[];
  deadlineMs?: number;
  interfaceDirectory?: string | undefined;
}): Promise<EnsureResult> {
  const directory = await ownedDirectory(input.stateDirectory);
  const deadline = performance.now() + (input.deadlineMs ?? 30_000);
  let started = false;
  let exited: number | null = null;
  for (;;) {
    const observed = await inspectInstancePublication(directory);
    if (typeof observed === "object" && observed && (await ownerSocketReady(directory)))
      return { kind: started ? "started" : "running", publication: observed };
    if (observed === "stopped" && !started) {
      started = true;
      const log = openSync(
        join(directory, "background.log"),
        constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | (constants.O_NOFOLLOW ?? 0),
        0o600,
      );
      try {
        const [command, ...rest] = input.launcher ?? selfLauncher();
        if (!command) throw Error("No launcher for the background environment");
        const child = spawn(
          command,
          [
            ...rest,
            "start",
            "--state-dir",
            directory,
            "--background",
            ...(input.interfaceDirectory ? ["--interface", input.interfaceDirectory] : []),
          ],
          { detached: true, stdio: ["ignore", log, log], windowsHide: true },
        );
        child.once("exit", (code) => {
          exited = code ?? 1;
        });
        child.unref();
      } finally {
        closeSync(log);
      }
    }
    if (performance.now() >= deadline)
      throw Error(
        exited !== null && exited !== 0
          ? `The background environment exited with status ${exited}; see ${join(directory, "background.log")}`
          : `The environment at ${directory} did not become ready in time`,
      );
    await Bun.sleep(100);
  }
}

export async function run(args: string[]) {
  const { values } = parseArgs({
    args,
    options: {
      "state-dir": { type: "string" },
      json: { type: "boolean" },
      interface: { type: "string" },
    },
    allowPositionals: false,
  });
  const result = await ensureRunning({
    stateDirectory: stateDirectoryOf(values["state-dir"]),
    interfaceDirectory: values.interface,
  });
  process.stdout.write(
    values.json
      ? `${JSON.stringify(result)}\n`
      : `${result.kind === "started" ? "started" : "already running"}: ${result.publication.endpoint}\n`,
  );
}

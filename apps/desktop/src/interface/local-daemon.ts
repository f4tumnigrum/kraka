import { execFile } from "node:child_process";
import { open } from "node:fs/promises";
import { join } from "node:path";
import * as v from "valibot";
import { DESKTOP_WORK_LIMITS, EnvironmentIdSchema, HostInstanceIdSchema } from "@kraka/protocol";
import { environmentLauncher, localStateDir, type EnvironmentFolders } from "./local-environment";
import type { LocalInstance } from "./local-site";

export type DaemonReport =
  | { readonly kind: "running"; readonly instance: LocalInstance }
  | { readonly kind: "absent" }
  | { readonly kind: "failed"; readonly detail: string };

export interface LocalDaemon {
  readonly stateDir: () => Promise<string>;
  readonly ensure: (starting: () => void) => Promise<DaemonReport>;
}

export interface DaemonOutput {
  readonly stdout: string;
  readonly stderr: string;
  readonly failed: string | null;
}

export interface DaemonCommands {
  readonly run: (
    launcher: string,
    args: readonly string[],
    timeoutMs: number,
  ) => Promise<DaemonOutput>;
  readonly log: (stateDir: string) => Promise<string>;
}

const PublicationSchema = v.object({
  pid: v.number(),
  environmentId: EnvironmentIdSchema,
  instanceId: HostInstanceIdSchema,
  endpoint: v.string(),
});
const EnsuredSchema = v.object({
  kind: v.picklist(["running", "started"]),
  publication: PublicationSchema,
});

const tailLength = DESKTOP_WORK_LIMITS.startDetailLength;

function clipped(text: string): string {
  return text.length > tailLength ? text.slice(text.length - tailLength) : text;
}

export const commandLine: DaemonCommands = {
  run: (launcher, args, timeoutMs) =>
    new Promise((resolve) => {
      execFile(
        launcher,
        [...args],
        { timeout: timeoutMs, windowsHide: true, maxBuffer: 1_048_576, encoding: "utf8" },
        (error, stdout, stderr) => {
          resolve({
            stdout,
            stderr: clipped(stderr),
            failed: error === null ? null : error.message,
          });
        },
      );
    }),
  async log(stateDir) {
    const file = await open(join(stateDir, "background.log"), "r").catch(() => null);
    if (file === null) return "";
    try {
      const { size } = await file.stat();
      const length = Math.min(size, tailLength);
      const buffer = Buffer.alloc(length);
      await file.read(buffer, 0, length, size - length);
      return buffer.toString("utf8");
    } finally {
      await file.close();
    }
  },
};

function parsed(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

export function localDaemon(input: {
  readonly folders: EnvironmentFolders;
  readonly installed: () => Promise<string>;
  readonly commands?: DaemonCommands;
  readonly readMs?: number;
  readonly ensureMs?: number;
}): LocalDaemon {
  const commands = input.commands ?? commandLine;
  const readMs = input.readMs ?? 15_000;
  const ensureMs = input.ensureMs ?? 45_000;
  let pending: Promise<DaemonReport> = Promise.resolve({ kind: "absent" });

  const stateDir = () => localStateDir(input.folders);

  async function published(launcher: string, dir: string): Promise<LocalInstance | null> {
    const read = await commands.run(launcher, ["instance", "--state-dir", dir, "--json"], readMs);
    if (read.failed !== null) return null;
    const found = v.safeParse(PublicationSchema, parsed(read.stdout));
    return found.success
      ? { environmentId: found.output.environmentId, endpoint: found.output.endpoint }
      : null;
  }

  async function failure(dir: string, output: DaemonOutput): Promise<string> {
    const log = (await commands.log(dir).catch(() => "")).trim();
    const parts = [output.stderr.trim(), log === "" ? "" : `background.log:\n${log}`].filter(
      (part) => part !== "",
    );
    return clipped(
      parts.length > 0
        ? parts.join("\n\n")
        : (output.failed ?? "The Kraka service did not report that it is running."),
    );
  }

  async function ensureNow(starting: () => void): Promise<DaemonReport> {
    const launcher = await environmentLauncher(input.folders, input.installed);
    if (launcher === null) return { kind: "absent" };
    const dir = await stateDir();
    const running = await published(launcher, dir);
    if (running !== null) return { kind: "running", instance: running };
    starting();
    const output = await commands.run(launcher, ["ensure", "--state-dir", dir, "--json"], ensureMs);
    const ensured =
      output.failed === null
        ? v.safeParse(EnsuredSchema, parsed(output.stdout.trim().split("\n").at(-1) ?? ""))
        : null;
    if (!ensured?.success) return { kind: "failed", detail: await failure(dir, output) };
    const { environmentId, endpoint } = ensured.output.publication;
    return { kind: "running", instance: { environmentId, endpoint } };
  }

  return {
    stateDir,
    ensure(starting) {
      const run = pending
        .catch(() => undefined)
        .then(() => ensureNow(starting))
        .catch(
          (error: unknown): DaemonReport => ({
            kind: "failed",
            detail: error instanceof Error ? error.message : "The Kraka service could not start.",
          }),
        );
      pending = run;
      return run;
    },
  };
}

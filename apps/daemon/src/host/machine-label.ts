import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { hostname } from "node:os";
import { sanitizeMachineLabel } from "@kraka/protocol";

type Sources = {
  platform: NodeJS.Platform;
  run(command: string, args: readonly string[]): string | null;
  read(file: string): string | null;
  hostname(): string;
};

const system: Sources = {
  platform: process.platform,
  run(command, args) {
    try {
      const result = spawnSync(command, args, {
        encoding: "utf8",
        timeout: 2_000,
        stdio: ["ignore", "pipe", "ignore"],
      });
      return result.status === 0 ? result.stdout : null;
    } catch {
      return null;
    }
  },
  read(file) {
    try {
      return readFileSync(file, "utf8");
    } catch {
      return null;
    }
  },
  hostname,
};

export function findMachineLabel(sources: Sources = system): string | null {
  const candidates = [
    ...(sources.platform === "darwin"
      ? [() => sources.run("scutil", ["--get", "ComputerName"])]
      : []),
    ...(sources.platform === "linux"
      ? [
          () => sources.run("hostnamectl", ["--static"]),
          () => sources.read("/etc/hostname")?.split("\n", 1)[0] ?? null,
        ]
      : []),
    () => sources.hostname(),
  ];
  for (const candidate of candidates) {
    const raw = candidate();
    const label = raw === null ? null : sanitizeMachineLabel(raw.trim());
    if (label) return label;
  }
  return null;
}

let found: { label: string | null } | undefined;
export function machineLabel(): string | null {
  found ??= { label: findMachineLabel() };
  return found.label;
}

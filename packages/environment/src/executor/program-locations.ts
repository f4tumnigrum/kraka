import { readdirSync } from "node:fs";
import { join } from "node:path";

function nodeVersionBins(root: string) {
  try {
    return readdirSync(root)
      .filter((name) => /^v?\d+\./.test(name))
      .sort((a, b) => Bun.semver.order(b.replace(/^v/, ""), a.replace(/^v/, "")))
      .map((name) => join(root, name, "bin"));
  } catch {
    return [];
  }
}

export function commonProgramLocations(home: string, command: string): string[] {
  if (process.platform === "win32") return [];
  return [
    join(home, ".local", "bin"),
    join(home, ".bun", "bin"),
    join(home, ".npm-global", "bin"),
    join(home, ".volta", "bin"),
    join(home, ".yarn", "bin"),
    join(home, "Library", "pnpm"),
    join(home, ".local", "share", "pnpm"),
    ...nodeVersionBins(join(home, ".nvm", "versions", "node")),
    ...nodeVersionBins(join(home, ".local", "share", "fnm", "node-versions")).map((bin) =>
      join(bin, "..", "installation", "bin"),
    ),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
  ].map((directory) => join(directory, command));
}

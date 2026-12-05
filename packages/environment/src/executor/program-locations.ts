import { readdirSync } from "node:fs";
import { join, sep } from "node:path";
import type { InstallMethod } from "./executor-family";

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

export function installMethodOf(realPath: string, home: string): InstallMethod | null {
  const parts = realPath.split(sep);
  if (
    parts.includes("Cellar") ||
    parts.includes("Caskroom") ||
    realPath.startsWith(`${sep}opt${sep}homebrew${sep}`) ||
    realPath.startsWith(`${sep}home${sep}linuxbrew${sep}`)
  )
    return "homebrew";
  if (parts.includes(".bun")) return "bun";
  if (parts.includes("node_modules")) return "npm";
  if (realPath.startsWith(join(home, ".local") + sep)) return "standalone";
  if (parts.some((part, i) => part === "packages" && parts[i + 1] === "standalone"))
    return "standalone";
  return null;
}

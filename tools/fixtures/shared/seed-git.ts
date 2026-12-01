import { join } from "node:path";
import { realpathSync, writeFileSync } from "node:fs";

export function git(cwd: string, ...args: string[]) {
  const r = Bun.spawnSync(
    ["git", ...(process.platform === "win32" ? ["-c", "core.longpaths=true"] : []), ...args],
    {
      cwd,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Fixture",
        GIT_AUTHOR_EMAIL: "fixture@example.invalid",
        GIT_COMMITTER_NAME: "Fixture",
        GIT_COMMITTER_EMAIL: "fixture@example.invalid",
      },
      timeout: 30000,
    },
  );
  if (r.exitCode !== 0) throw Error(r.stderr.toString());
  return r.stdout.toString().trimEnd();
}
export function seedGit(dir: string, name = "repo") {
  const version = git(dir, "--version");
  const parts = /^git version 2\.(\d+)\.(\d+)/.exec(version);
  if (!parts || Number(parts[1]) * 1000 + Number(parts[2]) < 50001)
    throw Error(`Git 2.50.1+ required: ${version}`);
  const path = join(realpathSync.native(dir), name);
  git(dir, "init", "-b", "main", path);
  const commit = (text: string) => {
    writeFileSync(join(path, "version.txt"), text);
    git(path, "add", "version.txt");
    git(path, "commit", "-m", text);
    return git(path, "rev-parse", "HEAD");
  };
  return { version, path, base: commit("first"), commit };
}

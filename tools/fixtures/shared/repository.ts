import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

function findRepositoryRoot(from: string): string {
  for (let directory = from; ; directory = dirname(directory)) {
    const manifest = join(directory, "package.json");
    if (existsSync(manifest) && "workspaces" in JSON.parse(readFileSync(manifest, "utf8")))
      return directory;
    if (dirname(directory) === directory)
      throw Error(`No package.json with workspaces above ${from}: cannot locate the repository`);
  }
}

export const repositoryRoot = findRepositoryRoot(import.meta.dir);

export const workspaceRoots: readonly string[] = ["apps", "packages"];

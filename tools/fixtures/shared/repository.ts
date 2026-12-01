import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

// The one place that knows where the repository is. Scripts and fixtures used to count
// directories up from their own location, which broke whenever one of them moved.
function findRepositoryRoot(from: string): string {
  for (let directory = from; ; directory = dirname(directory)) {
    const manifest = join(directory, "package.json");
    if (existsSync(manifest) && "workspaces" in JSON.parse(readFileSync(manifest, "utf8")))
      return directory;
    if (dirname(directory) === directory)
      throw Error(`No package.json with workspaces above ${from}: cannot locate the repository`);
  }
}

/** The repository root, by absolute path: the directory whose package.json lists the workspaces. */
export const repositoryRoot = findRepositoryRoot(import.meta.dir);

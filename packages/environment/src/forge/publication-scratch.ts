import { mkdtempSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { removeTree } from "../store/remove-tree";

const prefix = "publication-preflight-";

export function createPreflightScratch(stateDirectory: string) {
  return mkdtempSync(join(stateDirectory, prefix));
}

export async function releasePreflightScratch(path: string) {
  try {
    await removeTree(path);
  } catch (error) {
    console.warn(
      "Publication preflight scratch left for the next start",
      error instanceof Error ? error.message : String(error),
    );
  }
}

export function abandonedPreflightScratch(stateDirectory: string) {
  return readdirSync(stateDirectory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith(prefix))
    .map((entry) => join(stateDirectory, entry.name));
}

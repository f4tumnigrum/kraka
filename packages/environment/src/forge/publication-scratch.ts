import { mkdtempSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { removeTree } from "../store/remove-tree";

const prefix = "publication-preflight-";

/** A private directory in the state directory for one preflight's index and objects. */
export function createPreflightScratch(stateDirectory: string) {
  return mkdtempSync(join(stateDirectory, prefix));
}

/**
 * Removes a preflight directory after its read. The read already has its outcome, so a
 * directory that is still held after the retries is reported and left for the next writer start.
 */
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

/**
 * The preflight directories an earlier writer left behind. Read this before the writer accepts
 * work: a later listing would include directories of reads that are still running.
 */
export function abandonedPreflightScratch(stateDirectory: string) {
  return readdirSync(stateDirectory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith(prefix))
    .map((entry) => join(stateDirectory, entry.name));
}

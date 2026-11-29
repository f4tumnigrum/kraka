import { rm } from "node:fs/promises";

// The failures on which Node retries rm: another process, or a scanner, still holds an entry.
const heldCodes = new Set(["EBUSY", "EMFILE", "ENFILE", "ENOTEMPTY", "EPERM"]);
export function removalHeld(error: unknown) {
  return (
    error instanceof Error &&
    "code" in error &&
    typeof error.code === "string" &&
    heldCodes.has(error.code)
  );
}

/**
 * Removes a directory tree; a missing one counts as removed. A held entry is tried again up to
 * `retries` times, waiting `delayMs` longer before each try, and the last failure is thrown.
 * Any other failure is thrown at once.
 *
 * Bun 1.4.5 accepts the maxRetries and retryDelay options of rm and ignores them, so the retry
 * is written out here.
 */
export async function removeTree(
  path: string,
  {
    retries = 3,
    delayMs = 50,
    remove = (target: string) => rm(target, { recursive: true, force: true }),
    wait = (ms: number): Promise<unknown> => Bun.sleep(ms),
  } = {},
) {
  for (let failures = 0; ; ) {
    try {
      await remove(path);
      return;
    } catch (error) {
      if (failures === retries || !removalHeld(error)) throw error;
      await wait(delayMs * ++failures);
    }
  }
}

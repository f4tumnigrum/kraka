import { rm } from "node:fs/promises";

const heldCodes = new Set(["EBUSY", "EMFILE", "ENFILE", "ENOTEMPTY", "EPERM"]);
export function removalHeld(error: unknown) {
  return (
    error instanceof Error &&
    "code" in error &&
    typeof error.code === "string" &&
    heldCodes.has(error.code)
  );
}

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

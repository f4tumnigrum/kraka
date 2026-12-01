import { createRequire } from "node:module";
import { join } from "node:path";

/**
 * `require` as packages/desktop resolves modules. Fixtures find the Electron that package locks
 * through it, so that they run the same Electron the desktop shell is built against.
 */
export const desktopRequire = createRequire(
  join(import.meta.dir, "../../../packages/desktop/package.json"),
);

import { createRequire } from "node:module";
import { join } from "node:path";

export const desktopRequire = createRequire(
  join(import.meta.dir, "../../../packages/desktop/package.json"),
);

import { join } from "node:path";

/** The first-send command of this package, src/first-send.ts, by absolute path. A fixture runs it as a program. */
export const firstSendCommandEntry = join(import.meta.dir, "../src/first-send.ts");

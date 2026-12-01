import { join } from "node:path";

// The main programs fixtures start, by absolute path: the stand-ins of this directory, which a
// fixture build compiles in place of src/index.ts, and the daemon's own. Bun names the path when
// a file is not there.
export const standInEntries = {
  /** The product commands with the terminal observers reporting to a coordinator. */
  terminal: join(import.meta.dir, "terminal-entry.ts"),
  /** The product commands with the preview observers and the fixture executor family. */
  preview: join(import.meta.dir, "preview-entry.ts"),
  /** The module the preview build resolves the daemon's family registry to. */
  previewRegistry: join(import.meta.dir, "preview-registry.ts"),
  /** The daemon's own main program with the service and writer events written to its state directory. */
  service: join(import.meta.dir, "service-entry.ts"),
  /** The daemon's own main program, src/index.ts. Fixtures run it as `bun <path> <command>`. */
  daemon: join(import.meta.dir, "../src/index.ts"),
} as const;

import { join } from "node:path";

// The stand-in main programs of this directory, by absolute path. A fixture build compiles one
// in place of src/index.ts, and Bun.build names the path when the file is not there.
export const standInEntries = {
  /** The product commands with the terminal observers reporting to a coordinator. */
  terminal: join(import.meta.dir, "terminal-entry.ts"),
  /** The product commands with the preview observers and the fixture executor family. */
  preview: join(import.meta.dir, "preview-entry.ts"),
  /** The module the preview build resolves the daemon's family registry to. */
  previewRegistry: join(import.meta.dir, "preview-registry.ts"),
  /** The daemon's own main program with the service and writer events written to its state directory. */
  service: join(import.meta.dir, "service-entry.ts"),
} as const;

import { join } from "node:path";

export const standInEntries = {
  terminal: join(import.meta.dir, "terminal-entry.ts"),
  preview: join(import.meta.dir, "preview-entry.ts"),
  previewRegistry: join(import.meta.dir, "preview-registry.ts"),
  service: join(import.meta.dir, "service-entry.ts"),
  daemon: join(import.meta.dir, "../src/index.ts"),
} as const;

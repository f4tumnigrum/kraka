import { join } from "node:path";

export const pageEntries = {
  localDiff: join(import.meta.dir, "../worktree/local-diff-browser.ts"),
  workspaceFiles: join(import.meta.dir, "../project/workspace-files-browser.ts"),
  projects: join(import.meta.dir, "../project/projects-browser.ts"),
  forgeReview: join(import.meta.dir, "../forge/forge-review-browser.ts"),
} as const;
export type PageEntry = keyof typeof pageEntries;

export async function bundlePage(entry: PageEntry, directory: string, name: string) {
  const build = await Bun.build({
    entrypoints: [pageEntries[entry]],
    format: "iife",
    target: "browser",
    outdir: directory,
    naming: name,
  });
  if (!build.success) throw Error(build.logs.join("\n"));
}

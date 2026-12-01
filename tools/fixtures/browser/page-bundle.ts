import { join } from "node:path";

/** The page scripts fixtures bundle for a browser, by absolute path. */
export const pageEntries = {
  /** Git status of one checkout. Its page is `S15Client`. */
  localDiff: join(import.meta.dir, "../worktree/local-diff-browser.ts"),
  /** File reads and writes through the client runtime. Its page is `S58Client`. */
  workspaceFiles: join(import.meta.dir, "../project/workspace-files-browser.ts"),
  /** Project creation with a listener per operation. Its page is `S53Client`. */
  projects: join(import.meta.dir, "../project/projects-browser.ts"),
  /** The local-diff page with review drafts on top. Its page adds `ReviewPage`. */
  forgeReview: join(import.meta.dir, "../forge/forge-review-browser.ts"),
} as const;
export type PageEntry = keyof typeof pageEntries;

/** Bundles one page entry as a single script, `<directory>/<name>`, that a page loads with a script tag. */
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

import { readdir, readFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { repositoryRoot } from "../fixtures/shared/repository";
import { liveDeclarations, liveSuites, ordinarySuites } from "../live/live-cases";

// Holds the workflows and the live suites to each other:
// - every repository path a workflow or composite action writes out exists;
// - every live suite states a declaration that can be read;
// - every live suite is run exactly one way: discovered by run-live, or named in a
//   `run-live.ts suite <file>` command of a workflow, of a composite action, or of an entry
//   script under tools/live/ that one of them calls.
//   A suite neither discovered nor named would never run in CI, and nothing else would say so.
// - a `bun test` command that names no test file, and so runs the whole workspace, leaves every
//   live suite out. Such a run would repeat the suites run-live verifies and load the named
//   ones without what they need, and nothing would hold its outcome to a declaration.

/** The repository paths written out in `text`: those that start with one of the root directories. */
export function namedPaths(text: string, roots: readonly string[]): string[] {
  if (!roots.length) return [];
  const escaped = roots.map((root) => root.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const path = new RegExp(`(?<![\\w./@-])(?:\\./)?((?:${escaped})/[\\w.@*/-]+)`, "g");
  const found = new Set<string>();
  for (const [, named] of text.matchAll(path)) if (named) found.add(named.replace(/[./]+$/, ""));
  return [...found];
}

/** The suites `text` hands to `run-live.ts suite`, in a command line or an argument list. */
export function namedSuites(text: string): string[] {
  const call = /run-live\.ts["'\s,]+suite["'\s,]+(?:\.\/)?([\w./-]+\.live\.test\.ts)/g;
  return [...new Set(Array.from(text.matchAll(call), ([, suite]) => suite ?? ""))];
}

/** What a whole-workspace run passes to leave the live suites out. */
export const withoutLiveSuites = '--path-ignore-patterns "**/*.live.test.ts"';

/** The `bun test` commands in `text` that name no test file and do not leave the live suites out. */
export function workspaceRunsWithLiveSuites(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => {
      const run = /\bbun test\b(.*)$/.exec(line);
      if (!run) return false;
      const ignores = /--path-ignore-patterns[=\s]+(?:"[^"]*"|'[^']*'|\S+)/g;
      const named = /\.test\.ts\b/.test((run[1] ?? "").replace(ignores, ""));
      return !named && !line.includes(withoutLiveSuites);
    });
}

async function kind(path: string): Promise<"file" | "directory" | undefined> {
  try {
    return (await stat(path)).isDirectory() ? "directory" : "file";
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return;
    throw error;
  }
}
const scan = (pattern: string, cwd: string) =>
  Array.from(new Bun.Glob(pattern).scanSync({ cwd, dot: true }))
    .map((path) => path.replaceAll("\\", "/"))
    .sort();

export async function checkLiveSuites(rootDirectory: string): Promise<string[]> {
  const violations: string[] = [];
  const roots = (await readdir(rootDirectory, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => name === ".github" || !(name.startsWith(".") || name === "node_modules"));
  const callers = [
    ...scan(".github/workflows/*.{yml,yaml}", rootDirectory),
    ...scan(".github/actions/*/action.{yml,yaml}", rootDirectory),
  ];
  const named = new Map<string, string>();
  const read = (path: string) => readFile(join(rootDirectory, path), "utf8");
  for (const caller of callers) {
    const text = await read(caller);
    const scripts: string[] = [];
    for (const path of namedPaths(text, roots)) {
      if (path.includes("*")) {
        if (!scan(path, rootDirectory).length)
          violations.push(`${caller} names ${path}, which matches no file.`);
        continue;
      }
      // An import inside `bun -e` is written without its extension.
      const found = (await kind(join(rootDirectory, path)))
        ? path
        : (await kind(join(rootDirectory, path + ".ts")))
          ? path + ".ts"
          : undefined;
      if (!found) violations.push(`${caller} names ${path}, which does not exist.`);
      else if (/^tools\/live\/.*(?<!\.test)\.ts$/.test(found)) scripts.push(found);
    }
    for (const suite of namedSuites(text)) named.set(suite, caller);
    for (const line of workspaceRunsWithLiveSuites(text))
      violations.push(
        `${caller} runs the whole workspace without leaving the live suites out: \`${line}\`. Add ${withoutLiveSuites}.`,
      );
    for (const script of scripts)
      for (const suite of namedSuites(await read(script))) {
        named.set(suite, script);
        if (!(await kind(join(rootDirectory, suite))))
          violations.push(`${script} names ${suite}, which does not exist.`);
      }
  }
  const discovered = new Set(scan(ordinarySuites, rootDirectory));
  const suites = scan(liveSuites, rootDirectory);
  for (const suite of suites) {
    try {
      if (!liveDeclarations(await read(suite)).length)
        violations.push(
          `${suite} states no live case declaration in its opening comment lines, such as: // Live cases 2; required groups ["1.", "2."]`,
        );
    } catch (error) {
      violations.push(`${suite} ${error instanceof Error ? error.message : String(error)}.`);
    }
    const by = named.get(suite);
    if (discovered.has(suite) && by)
      violations.push(
        `${suite} is discovered by run-live and also named in ${by}. Name only suites outside ${ordinarySuites}.`,
      );
    if (!discovered.has(suite) && !by)
      violations.push(
        `${suite} is not discovered by run-live (${ordinarySuites}) and no workflow runs it. Add \`bun tools/live/run-live.ts suite ${suite}\` to the job that prepares what it needs.`,
      );
  }
  return violations;
}

if (import.meta.main) {
  const root = resolve(process.argv[2] ?? repositoryRoot);
  const violations = await checkLiveSuites(root);
  for (const violation of violations) console.error(violation);
  if (violations.length > 0) process.exit(1);
  const discovered = scan(ordinarySuites, root).length;
  console.log(
    `Live suites verified: ${discovered} discovered, ${scan(liveSuites, root).length - discovered} named in a workflow`,
  );
}

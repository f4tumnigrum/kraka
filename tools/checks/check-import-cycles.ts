import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { repositoryRoot } from "../fixtures/shared/repository";
import { resolveRelative } from "./check-export-users";
import { codeOnly, typeOnlyBySyntax } from "./check-test-timeouts";

// The files of a package's src/ do not import each other in a circle.
//
// A circle at run time means there is one order in which the files can be loaded, and nothing
// says which: environment had 65 files in one, and 25 of them threw when they were the first to
// be loaded. A circle that closes only through type-only imports loads fine, but it is how the
// other kind starts (drop one `type` keyword), and it means no file of it can be read alone.
//
// Two graphs are built per package. An import is an edge from the file that writes it to the
// file it names:
//   run time    every import that is not type-only. `await import("./x")` counts: a circle
//               closed by a dynamic import is still a circle.
//   all         those, and the type-only ones: `import type`, `export type … from`, a named
//               list whose every element says `type`, `typeof import("./x")`, and
//               `import("./x").Name` written where a type stands.
// A cycle is a group of files that all reach each other (a strongly connected component of more
// than one file, or a file that imports itself). It is reported as a run-time cycle when it
// exists in the first graph, and as a type-only cycle when it exists only in the second.
//
// What makes an import type-only is its syntax, as everywhere in these checks: the author has
// to write the keyword.

export type Files = Readonly<Record<string, string>>;

export type Import = { specifier: string; line: number; typeOnly: boolean };

// A specifier is read where real code imports it, so one in a string or a comment does not count.
const importing = /(?:\bfrom\s*|\bimport\s*\(?\s*)(["'])( +)\1/g;

/** Every import a file writes: import, export … from, import() and the two import types. */
export function fileImports(source: string): Import[] {
  const code = codeOnly(source);
  return Array.from(code.matchAll(importing), (match) => {
    const end = (match.index ?? 0) + match[0].length - 1;
    const start = end - (match[2]?.length ?? 0);
    const before = code.slice(0, start - 1);
    const call = /\bimport\s*\(\s*$/.test(before);
    // `import("./x").Name` names a type of the module. A loaded module is used through a call
    // (`.then(`) or after `await`, and neither can stand where a type does.
    const namesType =
      call &&
      !/\bawait\s+import\s*\(\s*$/.test(before) &&
      /^\s*\)\s*\.\s*[\w$]+(?!\s*\()(?![\w$])/.test(code.slice(end + 1));
    return {
      specifier: source.slice(start, end),
      line: source.slice(0, start).split("\n").length,
      typeOnly: typeOnlyBySyntax(before) || namesType,
    };
  });
}

export type Edge = { from: string; to: string; typeOnly: boolean };

/**
 * The imports between the files of one directory. `files` maps a path from the repository root
 * to the file's text; only files under `directory` are read, and an import that leaves it is
 * not an edge. Two files are joined by a type-only edge when every import between them is.
 */
export function importEdges(files: Files, directory: string): Edge[] {
  const prefix = `${directory}/`;
  const edges = new Map<string, Edge>();
  for (const from of Object.keys(files).sort()) {
    if (!from.startsWith(prefix) || !/\.tsx?$/.test(from)) continue;
    for (const { specifier, typeOnly } of fileImports(files[from] ?? "")) {
      const to = resolveRelative(files, from, specifier);
      if (to === null || !to.startsWith(prefix)) continue;
      const key = `${from}\n${to}`;
      const known = edges.get(key);
      edges.set(key, { from, to, typeOnly: (known?.typeOnly ?? true) && typeOnly });
    }
  }
  return [...edges.values()];
}

/** The groups of files that all reach each other, each sorted, the groups by their first file. */
export function cycleGroups(edges: readonly Edge[]): string[][] {
  const next = new Map<string, string[]>();
  for (const { from, to } of edges) {
    next.set(from, [...(next.get(from) ?? []), to]);
    if (!next.has(to)) next.set(to, []);
  }
  // Tarjan's algorithm. The stack of calls is as deep as the longest chain of imports.
  let counter = 0;
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const groups: string[][] = [];
  const visit = (file: string): void => {
    index.set(file, counter);
    low.set(file, counter);
    counter += 1;
    stack.push(file);
    onStack.add(file);
    for (const target of next.get(file) ?? []) {
      if (!index.has(target)) {
        visit(target);
        low.set(file, Math.min(low.get(file) as number, low.get(target) as number));
      } else if (onStack.has(target))
        low.set(file, Math.min(low.get(file) as number, index.get(target) as number));
    }
    if (low.get(file) !== index.get(file)) return;
    const group: string[] = [];
    for (let member = stack.pop(); member !== undefined; member = stack.pop()) {
      onStack.delete(member);
      group.push(member);
      if (member === file) break;
    }
    if (group.length > 1 || (next.get(file) ?? []).includes(file)) groups.push(group.sort());
  };
  for (const file of [...next.keys()].sort()) if (!index.has(file)) visit(file);
  return groups.sort((a, b) => ((a[0] as string) < (b[0] as string) ? -1 : 1));
}

export type Cycle = {
  /** The package directory name: "daemon". */
  package: string;
  kind: "runtime" | "typeOnly";
  /** The files of the cycle, from the package's src/, sorted. */
  files: string[];
  /** For each file, the files of the cycle it imports; a type-only import is marked. */
  imports: Record<string, string[]>;
};

/** The cycles among the files of one package's src/. */
export function packageCycles(files: Files, name: string): Cycle[] {
  const directory = `packages/${name}/src`;
  const edges = importEdges(files, directory);
  const local = (path: string) => path.slice(directory.length + 1);
  const describe = (group: string[], kind: Cycle["kind"]): Cycle => {
    const members = new Set(group);
    const imports: Record<string, string[]> = {};
    for (const file of group)
      imports[local(file)] = edges
        .filter(
          (edge) =>
            edge.from === file && members.has(edge.to) && (kind === "typeOnly" || !edge.typeOnly),
        )
        .map((edge) => `${local(edge.to)}${edge.typeOnly ? " (type)" : ""}`)
        .sort();
    return { package: name, kind, files: group.map(local), imports };
  };
  const runtime = cycleGroups(edges.filter((edge) => !edge.typeOnly));
  const atRuntime = new Set(runtime.map((group) => group.join("\n")));
  return [
    ...runtime.map((group) => describe(group, "runtime")),
    ...cycleGroups(edges)
      .filter((group) => !atRuntime.has(group.join("\n")))
      .map((group) => describe(group, "typeOnly")),
  ];
}

export type KnownCycle = {
  package: string;
  kind: Cycle["kind"];
  /**
   * Files on the cycle, from the package's src/. A cycle of this kind that holds all of them is
   * this one, whatever else is on it: a cycle is named by where it closes, so that the list does
   * not change each time a file joins it before it is taken apart.
   */
  through: readonly string[];
  /** Why it is still here, and what removes it. */
  reason: string;
};

// Cycles that exist and are waiting for someone. A cycle that is not listed fails the check, and
// so does an entry whose cycle is gone: delete it then.
export const knownCycles: readonly KnownCycle[] = [
  {
    package: "daemon",
    kind: "runtime",
    through: ["signed-requests/preview-actions.ts", "signed-requests/preview.ts"],
    reason:
      "Each file takes a function of the other. The daemon package is being rearranged on another line; after that merges, move the shared function to a third file.",
  },
  {
    package: "daemon",
    kind: "typeOnly",
    through: ["connection/thread-connection.ts", "signed-requests/context.ts"],
    reason:
      "context.ts takes a type of thread-connection.ts, which imports the registry of every signed request, and every request imports context.ts. The daemon package is being rearranged on another line; after that merges, declare the context's types where the connection does not have to be imported.",
  },
  {
    package: "daemon",
    kind: "typeOnly",
    through: ["executor/executor-instances.ts", "executor/instance-login.ts"],
    reason:
      "instance-login.ts takes a type of executor-instances.ts, which imports it. The daemon package is being rearranged on another line; after that merges, move the type to the file that needs it.",
  },
];

const words = { runtime: "at run time", typeOnly: "through type-only imports" } as const;

/**
 * Compares the cycles that exist with the list of known ones. A violation is a cycle that is
 * not listed, or a listed one that no longer exists.
 */
export function findCycleViolations(
  cycles: readonly Cycle[],
  known: readonly KnownCycle[] = knownCycles,
): { violations: string[]; listed: Cycle[] } {
  const violations: string[] = [];
  const listed: Cycle[] = [];
  const used = new Set<KnownCycle>();
  for (const cycle of cycles) {
    const entry = known.find(
      (candidate) =>
        candidate.package === cycle.package &&
        candidate.kind === cycle.kind &&
        candidate.through.every((file) => cycle.files.includes(file)),
    );
    if (entry) {
      used.add(entry);
      listed.push(cycle);
      continue;
    }
    violations.push(
      [
        `packages/${cycle.package}/src: ${cycle.files.length} files import each other ${words[cycle.kind]}.`,
        ...cycle.files.map((file) => `  ${file} -> ${(cycle.imports[file] ?? []).join(", ")}`),
        cycle.kind === "runtime"
          ? "  Find the import that points back (often one function or constant) and move what it takes to a file that imports neither side. A dynamic import() does not undo a cycle."
          : "  Find the type that points back and declare it in the file that uses it, or in one that imports neither side.",
      ].join("\n"),
    );
  }
  for (const entry of known)
    if (!used.has(entry))
      violations.push(
        `knownCycles lists a cycle of packages/${entry.package}/src ${words[entry.kind]} through ${entry.through.join(" and ")}. No such cycle is left. Delete the entry.`,
      );
  return { violations, listed };
}

async function sourceFiles(root: string, directory: string, found: Record<string, string>) {
  for (const entry of await readdir(join(root, directory), { withFileTypes: true })) {
    const path = `${directory}/${entry.name}`;
    if (entry.isDirectory()) await sourceFiles(root, path, found);
    else if (entry.isFile() && /\.tsx?$/.test(entry.name))
      found[path] = await readFile(join(root, path), "utf8");
  }
}

export async function checkImportCycles(rootDirectory: string): Promise<{
  violations: string[];
  packages: number;
  cycles: Cycle[];
  listed: Cycle[];
}> {
  const cycles: Cycle[] = [];
  let packages = 0;
  const entries = await readdir(join(rootDirectory, "packages"), { withFileTypes: true });
  for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (!entry.isDirectory()) continue;
    const files: Record<string, string> = {};
    try {
      await sourceFiles(rootDirectory, `packages/${entry.name}/src`, files);
    } catch (error) {
      if ((error as { code?: string }).code === "ENOENT") continue;
      throw error;
    }
    packages += 1;
    cycles.push(...packageCycles(files, entry.name));
  }
  return { ...findCycleViolations(cycles), packages, cycles };
}

/** "1 at run time (2 files), 2 through type-only imports (2 and 39 files)". */
export function countCycles(cycles: readonly Cycle[]): string {
  return (["runtime", "typeOnly"] as const)
    .map((kind) => {
      const sizes = cycles
        .filter((cycle) => cycle.kind === kind)
        .map((cycle) => cycle.files.length)
        .sort((a, b) => a - b);
      const files =
        sizes.length === 0 ? "" : ` (${sizes.join(", ").replace(/, (\d+)$/, " and $1")} files)`;
      return `${sizes.length} ${words[kind]}${files}`;
    })
    .join(", ");
}

if (import.meta.main) {
  const root = resolve(process.argv[2] ?? repositoryRoot);
  const { violations, packages, cycles, listed } = await checkImportCycles(root);
  for (const violation of violations) console.error(violation);
  const unlisted = cycles.filter((cycle) => !listed.includes(cycle));
  if (violations.length > 0) {
    console.error(
      `Import cycles in ${packages} packages. Not listed: ${countCycles(unlisted)}. Listed in knownCycles: ${countCycles(listed)}`,
    );
    process.exit(1);
  }
  console.log(
    `No unlisted import cycle in ${packages} packages: ${countCycles(unlisted)}. Listed in knownCycles: ${countCycles(listed)}`,
  );
}

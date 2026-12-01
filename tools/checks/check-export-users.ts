import { readdir, readFile } from "node:fs/promises";
import { join, posix, relative, resolve } from "node:path";
import { repositoryRoot } from "../fixtures/shared/repository";
import { codeOnly } from "./check-test-timeouts";

// A name a package entry exports is something other packages may build on. One that nothing
// outside the package takes is surface without a user: it hides which names are the contract,
// and it keeps code reachable that the package could otherwise change or delete freely.
//
// The rule: an entry exports a name only when a file outside the package takes it by name, or
// the name stands in `keptExports` with the slice that is about to take it.
//
// Who counts as taking a name from an entry:
//   named     `import { name } from "<entry>"`, with or without `type`
//   reexport  `export { name } from "<entry>"`: the name goes on through another entry
//   star      `export * from "<entry>"`: every name goes on through another entry
//   whole     the file holds the entry as a whole (`import * as ns`, `import("<entry>")`,
//             `typeof import("<entry>")`) and the name stands somewhere in the file as a word.
//             That covers `ns.name`, a destructured dynamic import and `ns["name"]`, and counts
//             a few names too many rather than one too few.
// "<entry>" is the package specifier, or a relative path that resolves to the entry file. A file
// of the entry's own package (its testing/ directory may load the entry) is not a user: it can
// import the module. A name spelled only inside a string is not a use either, except for an
// entry listed in `entrySettings` as taken as text.
//
// A type that appears in the signature of an exported function needs no export of its own. The
// repository emits no declaration files and packages read each other's source, so a caller is
// type-checked in full either way; the type needs an export on the day a file outside the
// package writes its name, and on that day it has a user.
//
// A second rule keeps one home for every name: an entry does not pass on a name of another
// workspace package. Whoever needs it takes it from the package that declares it. A testing
// entry may, because it gathers what a test needs in one import.

export type Files = Readonly<Record<string, string>>;

export type PackageEntry = {
  /** What another package writes: "@kraka/environment", "@kraka/daemon/testing". */
  specifier: string;
  /** "packages/environment". */
  directory: string;
  /** The entry file, from the repository root. */
  file: string;
};

export type Manifest = {
  directory: string;
  name: string;
  /** As written in package.json: one file, or a map of subpaths. Absent means src/index.ts. */
  exports?: string | Readonly<Record<string, string>> | undefined;
};

export function packageEntries(manifests: readonly Manifest[]): PackageEntry[] {
  const entries: PackageEntry[] = [];
  for (const manifest of manifests) {
    const declared = manifest.exports ?? "./src/index.ts";
    for (const [subpath, target] of Object.entries(
      typeof declared === "string" ? { ".": declared } : declared,
    ))
      entries.push({
        specifier: subpath === "." ? manifest.name : posix.join(manifest.name, subpath),
        directory: manifest.directory,
        file: posix.join(manifest.directory, target),
      });
  }
  return entries.sort((a, b) =>
    a.specifier < b.specifier ? -1 : a.specifier > b.specifier ? 1 : 0,
  );
}

const candidates = (base: string) => [
  base,
  `${base}.ts`,
  `${base}.tsx`,
  `${base}/index.ts`,
  `${base}/index.tsx`,
  base.replace(/\.js$/, ".ts"),
];

/** The file a relative specifier written in `from` names, or null when it names none. */
export function resolveRelative(files: Files, from: string, specifier: string): string | null {
  if (!/^\.{1,2}(?:\/|$)/.test(specifier)) return null;
  const base = posix.normalize(posix.join(posix.dirname(from), specifier));
  return candidates(base).find((candidate) => candidate in files) ?? null;
}

type Clause = { name: string; original: string; typeOnly: boolean };

/** The names of `{ a, b as c, type d }`, as written on the far side (`original`) and the near. */
function clauseNames(braces: string, typeOnly: boolean, exported: boolean): Clause[] {
  const names: Clause[] = [];
  for (const part of braces.slice(1, -1).split(",")) {
    const words = part.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;
    const typed = words[0] === "type" && words.length > 1 && words[1] !== "as";
    const rest = typed ? words.slice(1) : words;
    const first = rest[0] as string;
    const last = rest.length === 3 && rest[1] === "as" ? (rest[2] as string) : first;
    // An import reads `original as local`; an export from reads `original as exported`.
    names.push({ name: exported ? last : first, original: first, typeOnly: typeOnly || typed });
  }
  return names;
}

type Statement =
  | { kind: "named"; specifier: string; line: number; names: Clause[]; reexport: boolean }
  | { kind: "star"; specifier: string; line: number; as: string | null }
  | { kind: "whole"; specifier: string; line: number };

// Matched on code with string contents blanked, so a specifier is read back from the source by
// position and nothing inside a string or a comment is taken for a statement.
const importFrom = /\bimport\s+(type\s+)?([^;'"]*?)\s*\bfrom\s*(["'])( *)\3/g;
const exportFrom =
  /\bexport\s+(type\s+)?(\*(?:\s+as\s+([\w$]+))?|\{[^}]*\})\s*from\s*(["'])( *)\4/g;
const importCall = /\bimport\s*\(\s*(["'])( *)\1/g;

/** Every statement of a file that takes something from another module. */
export function statements(source: string): Statement[] {
  const code = codeOnly(source);
  const found: Statement[] = [];
  const read = (match: RegExpMatchArray, blank: string | undefined) => {
    const end = (match.index ?? 0) + match[0].length - 1;
    const start = end - (blank?.length ?? 0);
    return {
      specifier: source.slice(start, end),
      line: source.slice(0, match.index ?? 0).split("\n").length,
    };
  };
  for (const match of code.matchAll(importFrom)) {
    const at = read(match, match[4]);
    const clause = match[2] ?? "";
    const braces = /\{[^}]*\}/.exec(clause)?.[0];
    if (/\*\s+as\s+[\w$]+/.test(clause)) found.push({ kind: "whole", ...at });
    if (braces)
      found.push({
        kind: "named",
        ...at,
        names: clauseNames(braces, match[1] !== undefined, false),
        reexport: false,
      });
  }
  for (const match of code.matchAll(exportFrom)) {
    const at = read(match, match[5]);
    const clause = match[2] ?? "";
    if (clause.startsWith("*")) found.push({ kind: "star", ...at, as: match[3] ?? null });
    else
      found.push({
        kind: "named",
        ...at,
        names: clauseNames(clause, match[1] !== undefined, true),
        reexport: true,
      });
  }
  for (const match of code.matchAll(importCall))
    found.push({ kind: "whole", ...read(match, match[2]) });
  return found.sort((a, b) => a.line - b.line);
}

export type Exported = {
  name: string;
  /** Exported with `type` on its way out. A name without it may still be only a type. */
  typeOnly: boolean;
  /** The module the entry takes it from, and the name it has there. */
  module: string;
  original: string;
  /** Where the entry, or the index it goes through, lists it. */
  listedIn: string;
  line: number;
};

const declaration =
  /\bexport\s+(?:declare\s+)?(?:(?:abstract\s+)?class|(?:async\s+)?function\s*\*?|type|interface|enum|const\s+enum)\s+([\w$]+)/g;
const variable = /\bexport\s+(?:declare\s+)?(?:const|let|var)\s+/g;
const localList = /\bexport\s+(type\s+)?(\{[^}]*\})(?!\s*from\b)/g;

/** The names a module declares and exports itself, with the line of each. */
export function declaredExports(
  source: string,
): { name: string; typeOnly: boolean; line: number }[] {
  const code = codeOnly(source);
  const found: { name: string; typeOnly: boolean; line: number }[] = [];
  const lineOf = (index: number) => source.slice(0, index).split("\n").length;
  for (const match of code.matchAll(declaration))
    found.push({
      name: match[1] as string,
      typeOnly: /\b(?:type|interface)\s+[\w$]+$/.test(match[0]),
      line: lineOf(match.index ?? 0),
    });
  for (const match of code.matchAll(variable)) {
    // `export const a = …, b = …;`: a further declarator starts after a comma at depth 0 and
    // reads `name =` or `name:`. A comma between type arguments is followed by neither.
    let depth = 0;
    let expectName = true;
    for (let i = (match.index ?? 0) + match[0].length; i < code.length; i++) {
      const c = code[i] as string;
      if (expectName) {
        if (/\s/.test(c)) continue;
        const name = /^[\w$]+/.exec(code.slice(i))?.[0];
        if (!name) break; // a destructuring pattern: not a form an entry may use
        found.push({ name, typeOnly: false, line: lineOf(i) });
        i += name.length - 1;
        expectName = false;
      } else if (c === "(" || c === "[" || c === "{") depth++;
      else if (c === ")" || c === "]" || c === "}") depth--;
      else if (c === "," && depth === 0 && /^\s*[\w$]+\s*(?:=(?![=>])|:)/.test(code.slice(i + 1)))
        expectName = true;
      else if (c === ";" && depth === 0) break;
    }
  }
  for (const match of code.matchAll(localList))
    for (const clause of clauseNames(match[2] as string, match[1] !== undefined, true))
      found.push({ name: clause.name, typeOnly: clause.typeOnly, line: lineOf(match.index ?? 0) });
  if (/\bexport\s+default\b/.test(code))
    found.push({
      name: "default",
      typeOnly: false,
      line: lineOf(code.search(/\bexport\s+default\b/)),
    });
  return found;
}

/**
 * The names an entry file exports and the files it goes through to collect them: the entry
 * itself and every index it takes with `export *`.
 */
export function entryNames(
  files: Files,
  entryFile: string,
): { names: Exported[]; chain: Set<string> } {
  const names = new Map<string, Exported>();
  const chain = new Set<string>();
  const add = (exported: Exported) => {
    if (!names.has(exported.name)) names.set(exported.name, exported);
  };
  const visit = (file: string) => {
    if (chain.has(file)) return;
    chain.add(file);
    const source = files[file] ?? "";
    for (const own of declaredExports(source))
      add({ ...own, module: file, original: own.name, listedIn: file });
    for (const statement of statements(source)) {
      if (statement.kind === "whole") continue;
      const target = resolveRelative(files, file, statement.specifier);
      if (statement.kind === "star") {
        if (statement.as)
          add({
            name: statement.as,
            typeOnly: false,
            module: target ?? statement.specifier,
            original: "*",
            listedIn: file,
            line: statement.line,
          });
        else if (target) visit(target);
        continue;
      }
      if (!statement.reexport) continue;
      for (const clause of statement.names)
        add({
          name: clause.name,
          typeOnly: clause.typeOnly,
          module: target ?? statement.specifier,
          original: clause.original,
          listedIn: file,
          line: statement.line,
        });
    }
  };
  visit(entryFile);
  // A module the chain reached through `export *` declares names; it is not an index.
  for (const file of [...chain])
    if (file !== entryFile && declaredExports(files[file] ?? "").length > 0) chain.delete(file);
  return {
    names: [...names.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
    chain,
  };
}

export type Use = {
  file: string;
  line: number;
  how: "named" | "reexport" | "star" | "whole";
  /** The file belongs to the entry's own package. */
  own: boolean;
};

/** For each name of an entry, every place another file takes it from the entry. */
export function entryUses(
  files: Files,
  entry: PackageEntry,
  names: readonly Exported[],
  chain: ReadonlySet<string>,
): Map<string, Use[]> {
  const uses = new Map<string, Use[]>(names.map((exported) => [exported.name, []]));
  for (const [file, source] of Object.entries(files)) {
    if (chain.has(file) || !/\.(?:tsx?|m?js)$/.test(file)) continue;
    if (!source.includes(entry.specifier) && !file.startsWith(`${entry.directory}/`)) continue;
    const own = file.startsWith(`${entry.directory}/`);
    for (const statement of statements(source)) {
      const fromEntry =
        statement.specifier === entry.specifier ||
        resolveRelative(files, file, statement.specifier) === entry.file;
      if (!fromEntry) continue;
      if (statement.kind === "named") {
        for (const clause of statement.names)
          uses.get(clause.original)?.push({
            file,
            line: statement.line,
            how: statement.reexport ? "reexport" : "named",
            own,
          });
      } else if (statement.kind === "star" && !statement.as) {
        for (const list of uses.values())
          list.push({ file, line: statement.line, how: "star", own });
      } else {
        for (const [name, list] of uses)
          if (word(name).test(source)) list.push({ file, line: statement.line, how: "whole", own });
      }
    }
  }
  return uses;
}

/**
 * Follows a name through re-exports to the module that declares it, or to the package it comes
 * from and the name it has there.
 */
export function origin(
  files: Files,
  module: string,
  name: string,
  depth = 0,
): { file: string } | { specifier: string; name: string } | null {
  const source = files[module];
  if (source === undefined) return { specifier: module, name };
  if (depth > 10) return null;
  const declared = declaredExports(source).some((own) => own.name === name);
  for (const statement of statements(source)) {
    if (statement.kind !== "named") continue;
    // `export { name } from "…"`, or `import { name } from "…"` with a local `export { name }`.
    const clause = statement.names.find((item) =>
      statement.reexport ? item.name === name : declared && item.name === name,
    );
    if (!clause) continue;
    const target = resolveRelative(files, module, statement.specifier);
    if (target) return origin(files, target, clause.original, depth + 1);
    if (!/^\.{1,2}(?:\/|$)/.test(statement.specifier))
      return { specifier: statement.specifier, name: clause.original };
  }
  return declared ? { file: module } : null;
}

export type EntrySetting =
  /** The entry is not checked name by name. */
  | { entry: string; exempt: string }
  /** A user is any file outside the package that spells the name as a word. */
  | { entry: string; takenAsText: string };

export const entrySettings: readonly EntrySetting[] = [
  {
    entry: "@kraka/protocol",
    exempt:
      "Every exported schema is public contract. tools/protocol/reference-coverage.test.ts holds each one to the protocol reference or to a stated reason.",
  },
  {
    entry: "@kraka/protocol/web-crypto",
    exempt: "Part of the protocol package's public contract, like its root entry.",
  },
  {
    entry: "@kraka/protocol/utf8",
    exempt: "Part of the protocol package's public contract, like its root entry.",
  },
  {
    entry: "@kraka/browser-host",
    takenAsText:
      "The entry is bundled for the page and loaded by URL. A page script calls its exports by name, and page scripts are text inside tests, fixtures and the daemon's browser listener.",
  },
];

export type KeptExport = {
  entry: string;
  name: string;
  /** The slice about to take the name, and where its plan says so. */
  reason: string;
};

// Only for a name a slice still to be built takes. An entry here fails the check once the name
// has a user or is no longer exported, so the list cannot outlive its reasons.
export const keptExports: readonly KeptExport[] = [
  {
    entry: "@kraka/adapter-acp",
    name: "createAcpTransport",
    reason:
      "S26 injects the shared ACP transport into the Antigravity adapter: its plan, Depends on, first item (createAcpTransport().open, frames, send, close).",
  },
  {
    entry: "@kraka/adapter-antigravity",
    name: "AntigravityAdapterFactory",
    reason:
      "S26: the type of createAntigravityAdapter, which that slice implements (its plan, Build).",
  },
  {
    entry: "@kraka/adapter-antigravity",
    name: "AntigravitySessionHandle",
    reason: "S26: the session handle of the adapter that slice implements (its plan, Build).",
  },
  {
    entry: "@kraka/adapter-antigravity",
    name: "createAntigravityAdapter",
    reason:
      'S26 implements it as the family boundary: its plan, Build, "Types and state machines". Today it is a declaration without a body.',
  },
];

const word = (name: string) => new RegExp(`(?<![\\w$])${name.replace(/\$/g, "\\$")}(?![\\w$])`);
const isCode = (file: string) => /\.(?:tsx?|m?js)$/.test(file);
const isTestingEntry = (specifier: string) => specifier.endsWith("/testing");

/**
 * `files` maps every code file of the repository, by its path from the root, to its text.
 * Returns one line per broken rule.
 */
export function findExportViolations(
  files: Files,
  manifests: readonly Manifest[],
  settings: readonly EntrySetting[] = entrySettings,
  kept: readonly KeptExport[] = keptExports,
): string[] {
  const violations: string[] = [];
  const workspace = manifests.map((manifest) => manifest.name);
  const fromWorkspace = (specifier: string) =>
    workspace.find((name) => specifier === name || specifier.startsWith(`${name}/`));
  const entries = packageEntries(manifests);
  const keptSeen = new Set<KeptExport>();
  for (const entry of entries) {
    const setting = settings.find((item) => item.entry === entry.specifier);
    const { names, chain } = entryNames(files, entry.file);
    if (!isTestingEntry(entry.specifier))
      for (const exported of names) {
        const from = origin(files, exported.module, exported.original);
        const home = from && "specifier" in from ? fromWorkspace(from.specifier) : undefined;
        if (home && from && "specifier" in from)
          violations.push(
            `${exported.listedIn}:${exported.line} exports ${exported.name} from ${entry.specifier}, and the name belongs to ${home}. A name has one home: whoever needs it imports ${from.name} from ${from.specifier}.`,
          );
      }
    if (setting && "exempt" in setting) continue;
    const uses = entryUses(files, entry, names, chain);
    for (const exported of names) {
      const outside =
        setting && "takenAsText" in setting
          ? Object.entries(files).find(
              ([file, source]) =>
                !file.startsWith(`${entry.directory}/`) &&
                source.includes(exported.name) &&
                word(exported.name).test(source),
            )?.[0]
          : (uses.get(exported.name) ?? []).find((use) => !use.own)?.file;
      const listed = kept.find(
        (item) => item.entry === entry.specifier && item.name === exported.name,
      );
      if (listed) {
        keptSeen.add(listed);
        if (outside)
          violations.push(
            `keptExports lists ${exported.name} of ${entry.specifier}, and ${outside} takes it now. Remove it from the list.`,
          );
        continue;
      }
      if (outside) continue;
      violations.push(
        `${exported.listedIn}:${exported.line} exports ${exported.name} from ${entry.specifier}, and no file outside ${entry.directory} takes it. Remove it from the entry (code inside the package imports the module), or list it in keptExports with the slice that is about to take it.`,
      );
    }
  }
  for (const item of kept)
    if (!keptSeen.has(item))
      violations.push(
        `keptExports lists ${item.name} of ${item.entry}, which that entry does not export. Remove it from the list.`,
      );
  return violations;
}

async function codeFiles(root: string, directory: string, found: Record<string, string>) {
  for (const entry of await readdir(join(root, directory), { withFileTypes: true })) {
    const path = posix.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules" && !entry.name.startsWith("."))
        await codeFiles(root, path, found);
    } else if (entry.isFile() && isCode(entry.name))
      found[path] = await readFile(join(root, path), "utf8");
  }
}

export async function checkExportUsers(rootDirectory: string): Promise<{
  violations: string[];
  entries: number;
}> {
  const files: Record<string, string> = {};
  for (const directory of ["packages", "tools"]) await codeFiles(rootDirectory, directory, files);
  const manifests: Manifest[] = [];
  for (const entry of await readdir(join(rootDirectory, "packages"), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const path = join(rootDirectory, "packages", entry.name, "package.json");
    const manifest: unknown = JSON.parse(await readFile(path, "utf8"));
    if (typeof manifest !== "object" || manifest === null || !("name" in manifest))
      throw Error(`${relative(rootDirectory, path)} has no name`);
    manifests.push({
      directory: `packages/${entry.name}`,
      name: String(manifest.name),
      exports: "exports" in manifest ? (manifest.exports as Manifest["exports"]) : undefined,
    });
  }
  return {
    violations: findExportViolations(files, manifests),
    entries: packageEntries(manifests).length,
  };
}

if (import.meta.main) {
  const { violations, entries } = await checkExportUsers(
    resolve(process.argv[2] ?? repositoryRoot),
  );
  for (const violation of violations) console.error(violation);
  if (violations.length > 0) process.exit(1);
  console.log(`Every exported name of ${entries} package entries has a user outside its package`);
}

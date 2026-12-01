import { dirname, join, posix, relative, resolve } from "node:path";
import { repositoryRoot } from "../fixtures/shared/repository";

// A test that starts a process must not rely on Bun's default 5,000 ms case timeout.
// This check finds every test and hook in such a file that states no timeout of its own.
//
// Which files are checked. Every live suite (*.live.test.ts), and every other test file from
// which a file that starts a process is reached: the test itself, or a file its imports lead
// to. Relative imports are followed, and imports of workspace packages through the entry their
// package.json declares. A file starts a process when it calls Bun.spawn, spawn, spawnSync,
// execFile or execFileSync, or imports node:child_process or playwright.
//
// The set follows the import graph on purpose, so it changes when imports change. A test that
// starts nothing itself is checked for as long as its imports reach a file that does. When a
// change takes that import away the test leaves the set, and that is right: fewer checked
// files after imports were moved is not a step back. The mistake to look for is the other one,
// a file that starts a process and is not recognized as one.
//
// A call is recognized by its name. So a function or parameter that starts no process is not
// named spawn or execFile: measureGit takes `launch`, SshForwardHost has `launch`. The pattern
// is not loosened and has no exceptions, because either would let a real spawn( through.

const processCall = /\bBun\s*\.\s*spawn(?:Sync)?\b|\bspawn(?:Sync)?\s*\(|\bexecFile(?:Sync)?\s*\(/;
const processModules = new Set(["node:child_process", "child_process", "playwright"]);
const hooks = new Set(["beforeAll", "afterAll", "beforeEach", "afterEach"]);
const cases = new Set(["test", "it"]);
const unscheduled = new Set(["todo", "skip"]);
const regexAllowedAfter = new Set([..."(,=:[!&|?{};+-*%<>~^"]);
const regexKeywords = /(?:^|[^\w$.])(?:return|typeof|case|do|else|in|of|void|await|yield)$/;

export type Call = { kind: "test" | "hook"; name: string; line: number; timed: boolean };

// Returns source with comments, strings, templates and regular expressions blanked out.
// Offsets and line breaks stay where they were.
export function codeOnly(source: string) {
  const out = source.split("");
  const blank = (from: number, to: number) => {
    for (let i = from; i < to; i++) if (out[i] !== "\n") out[i] = " ";
  };
  const templates: number[] = [];
  let i = 0;
  let previous = "";
  let depth = 0;
  const quoted = (quote: string, from: number) => {
    let j = from + 1;
    while (j < source.length && source[j] !== quote && source[j] !== "\n")
      j += source[j] === "\\" ? 2 : 1;
    return Math.min(j + 1, source.length);
  };
  const template = (from: number) => {
    let j = from;
    while (j < source.length && source[j] !== "`") {
      if (source[j] === "\\") j += 2;
      else if (source[j] === "$" && source[j + 1] === "{") {
        blank(from, j);
        templates.push(depth);
        depth++;
        return j + 2;
      } else j++;
    }
    blank(from, j);
    return Math.min(j + 1, source.length);
  };
  while (i < source.length) {
    const c = source[i] ?? "";
    const next = source[i + 1];
    if (c === "/" && next === "/") {
      const end = source.indexOf("\n", i);
      const stop = end === -1 ? source.length : end;
      blank(i, stop);
      i = stop;
    } else if (c === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2);
      const stop = end === -1 ? source.length : end + 2;
      blank(i, stop);
      i = stop;
    } else if (c === '"' || c === "'") {
      const stop = quoted(c, i);
      blank(i + 1, stop - 1);
      i = stop;
      previous = c;
    } else if (c === "`") {
      i = template(i + 1);
      previous = "`";
    } else if (c === "}" && templates.at(-1) === depth - 1) {
      templates.pop();
      depth--;
      i = template(i + 1);
      previous = "`";
    } else if (
      c === "/" &&
      (previous === "" ||
        regexAllowedAfter.has(previous) ||
        regexKeywords.test(source.slice(Math.max(0, i - 12), i).trimEnd()))
    ) {
      let j = i + 1;
      let inClass = false;
      while (j < source.length && source[j] !== "\n" && (inClass || source[j] !== "/")) {
        if (source[j] === "\\") j++;
        else if (source[j] === "[") inClass = true;
        else if (source[j] === "]") inClass = false;
        j++;
      }
      blank(i + 1, j);
      i = j + 1;
      previous = "/";
    } else {
      if (c === "{") depth++;
      else if (c === "}") depth--;
      if (!/\s/.test(c)) previous = c;
      i++;
    }
  }
  return out.join("");
}

export function closing(code: string, open: number) {
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    const c = code[i];
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}
function argumentsOf(code: string, open: number, close: number) {
  const parts: string[] = [];
  let depth = 0;
  let start = open + 1;
  for (let i = open + 1; i < close; i++) {
    const c = code[i];
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") depth--;
    else if (c === "," && depth === 0) {
      parts.push(code.slice(start, i).trim());
      start = i + 1;
    } else if (c === "=" && code[i + 1] === ">" && depth === 0) {
      // An arrow body without braces can hold commas only inside brackets, so skip to its end.
      i++;
    }
  }
  const last = code.slice(start, close).trim();
  if (last) parts.push(last);
  return parts;
}
const options = (argument: string | undefined) => argument?.startsWith("{") ?? false;
const namesTimeout = (argument: string | undefined) => /\btimeout\b/.test(argument ?? "");

export function findCalls(source: string): Call[] {
  const code = codeOnly(source);
  const calls: Call[] = [];
  const identifier = /[A-Za-z_$][\w$]*/y;
  for (const match of code.matchAll(
    /(?<![\w$.])(test|it|beforeAll|afterAll|beforeEach|afterEach)\b/g,
  )) {
    const name = match[1] ?? "";
    let at = (match.index ?? 0) + name.length;
    const modifiers: string[] = [];
    let group: [number, number] | null = null;
    for (;;) {
      while (/\s/.test(code[at] ?? "")) at++;
      if (code[at] === ".") {
        at++;
        while (/\s/.test(code[at] ?? "")) at++;
        identifier.lastIndex = at;
        const modifier = identifier.exec(code)?.[0];
        if (!modifier) break;
        modifiers.push(modifier);
        at += modifier.length;
        group = null;
      } else if (code[at] === "(") {
        const end = closing(code, at);
        if (end === -1) break;
        group = [at, end];
        at = end + 1;
      } else break;
    }
    if (!group) continue;
    const args = argumentsOf(code, group[0], group[1]);
    const line = source.slice(0, match.index).split("\n").length;
    if (hooks.has(name)) {
      if (!args.length) continue;
      calls.push({
        kind: "hook",
        name,
        line,
        timed: args.length >= 2 && (!options(args[1]) || namesTimeout(args[1])),
      });
    } else if (cases.has(name)) {
      // A todo or an unconditional skip never runs, so it has nothing to time.
      if (args.length < 2 || unscheduled.has(modifiers.at(-1) ?? "")) continue;
      // Bun accepts the timeout before the body as well: test(name, 30000, fn).
      const timed =
        /^[\d_]+$/.test(args[1] ?? "") ||
        (options(args[1]) && namesTimeout(args[1])) ||
        (args.length >= 3 && (!options(args[2]) || namesTimeout(args[2])));
      calls.push({ kind: "test", name: [name, ...modifiers].join("."), line, timed });
    }
  }
  return calls;
}

// Import specifiers are read at the positions where real code imports them, so an import
// that only appears inside a string or a comment does not count.
const importing = /(?:\bfrom\s*|\bimport\s*\(?\s*)(["'])( +)\1/g;

// Whether the statement that ends at a specifier is type-only by its syntax: `import type …`,
// `export type …`, a named list whose every element says `type`, or `typeof import("…")`.
// What a bundler would drop is not asked; the author has to write the keyword.
export function typeOnlyBySyntax(before: string): boolean {
  if (/\btypeof\s+import\s*\(\s*$/.test(before)) return true;
  const clause = /\b(?:import|export)\b((?:(?!\b(?:import|export)\b)[^;])*?)\bfrom\s*$/.exec(
    before,
  )?.[1];
  if (clause === undefined) return false;
  if (/^\s*type\s+[\w{*]/.test(clause)) return true;
  const names = /^\s*\{([^}]*)\}\s*$/.exec(clause)?.[1];
  if (names === undefined) return false;
  const elements = names.split(",").filter((element) => /\S/.test(element));
  return elements.length > 0 && elements.every((element) => /^\s*type\s/.test(element));
}

function specifiers(source: string, code: string) {
  return Array.from(code.matchAll(importing), (match) => {
    const end = (match.index ?? 0) + match[0].length - 1;
    const start = end - (match[2]?.length ?? 0);
    return { name: source.slice(start, end), typeOnly: typeOnlyBySyntax(code.slice(0, start - 1)) };
  });
}
async function existing(path: string) {
  for (const candidate of [path, path + ".ts", path + ".tsx", join(path, "index.ts")])
    if (/\.[cm]?[jt]sx?$/.test(candidate) && (await Bun.file(candidate).exists())) return candidate;
  return null;
}

/** Resolves a workspace import such as "@kraka/daemon/testing" to its entry file, or null. */
export type WorkspaceResolver = (specifier: string) => string | null;

/** Reads the `exports` of every package under packages/. A package without `exports` has src/index.ts. */
export async function workspaceEntries(root: string): Promise<WorkspaceResolver> {
  const entries = new Map<string, string>();
  for (const manifestPath of new Bun.Glob("packages/*/package.json").scanSync({ cwd: root })) {
    const directory = join(root, dirname(manifestPath));
    const manifest = await Bun.file(join(root, manifestPath)).json();
    if (typeof manifest.name !== "string") continue;
    const declared: Record<string, unknown> =
      typeof manifest.exports === "string"
        ? { ".": manifest.exports }
        : (manifest.exports ?? { ".": "./src/index.ts" });
    for (const [subpath, target] of Object.entries(declared))
      if (typeof target === "string")
        entries.set(posix.join(manifest.name, subpath), resolve(directory, target));
  }
  return (specifier) => entries.get(specifier) ?? null;
}

// Follows relative imports, and imports of workspace packages through the entry file their
// package.json declares. A type-only import of a package loads nothing and is not followed.
// Returns the first reachable file that starts a process, or null.
export async function startsProcess(
  file: string,
  read: (path: string) => Promise<string> = (path) => Bun.file(path).text(),
  known = new Map<string, { marked: boolean; imports: string[] }>(),
  workspace: WorkspaceResolver = () => null,
): Promise<string | null> {
  const queue = [resolve(file)];
  const visited = new Set(queue);
  for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
    let entry = known.get(path);
    if (!entry) {
      const source = await read(path);
      const code = codeOnly(source);
      const named = specifiers(source, code);
      const imports: string[] = [];
      for (const { name, typeOnly } of named) {
        const target = /^\.{1,2}\//.test(name)
          ? await existing(resolve(dirname(path), name))
          : typeOnly
            ? null
            : workspace(name);
        if (target) imports.push(target);
      }
      entry = {
        marked: processCall.test(code) || named.some(({ name }) => processModules.has(name)),
        imports,
      };
      known.set(path, entry);
    }
    if (entry.marked) return path;
    for (const target of entry.imports)
      if (!visited.has(target)) {
        visited.add(target);
        queue.push(target);
      }
  }
  return null;
}

// Every test file held to the process-test rules, with the reason it is held to them.
export async function processTestFiles(root: string) {
  const files = Array.from(
    new Bun.Glob("{packages,tools}/**/*.test.{ts,tsx}").scanSync({ cwd: root }),
  )
    .filter((file) => !file.split(/[\\/]/).includes("node_modules"))
    .sort();
  const seen = new Map<string, { marked: boolean; imports: string[] }>();
  const workspace = await workspaceEntries(root);
  const checked: { file: string; path: string; because: string }[] = [];
  for (const file of files) {
    const path = join(root, file);
    const live = /\.live\.test\.tsx?$/.test(file);
    const spawner = live ? null : await startsProcess(path, undefined, seen, workspace);
    if (!live && !spawner) continue;
    checked.push({
      file: file.replaceAll("\\", "/"),
      path,
      because: live
        ? "it is a live suite"
        : spawner === resolve(path)
          ? "it starts a process"
          : `it imports ${relative(root, spawner ?? "").replaceAll("\\", "/")}, which starts a process`,
    });
  }
  return { files: files.length, checked };
}

export async function findUntimed(root: string) {
  const { files, checked } = await processTestFiles(root);
  const violations: { file: string; line: number; name: string; because: string }[] = [];
  for (const { file, path, because } of checked)
    for (const call of findCalls(await Bun.file(path).text()))
      if (!call.timed) violations.push({ file, line: call.line, name: call.name, because });
  return { files, checked: checked.length, violations };
}

if (import.meta.main) {
  const { files, checked, violations } = await findUntimed(repositoryRoot);
  for (const v of violations)
    console.error(
      `${v.file}:${v.line} ${v.name}() has no explicit timeout. The file is checked because ${v.because}.`,
    );
  if (violations.length) {
    console.error(
      `${violations.length} tests or hooks would run under Bun's default 5,000 ms timeout. Pass a timeout as the last argument, longer than every wait inside.`,
    );
    process.exit(1);
  }
  console.log(`Explicit timeouts verified in ${checked} of ${files} test files`);
}

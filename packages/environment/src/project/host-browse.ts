import { accessSync, constants, existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type {
  HostDirectory,
  HostEntry,
  HostPlaces,
  ProjectId,
  WorkspaceRefusal,
} from "@kraka/protocol";

export type HostRefused = { kind: "refused"; reason: WorkspaceRefusal["reason"] };
export const HOST_PAGE_ENTRIES = 1_000;

function code(error: unknown) {
  return error instanceof Error && "code" in error ? error.code : undefined;
}
export function insidePath(root: string, path: string) {
  const rel = relative(root, path);
  return rel === "" || (rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel));
}
export function realHome(home = homedir()) {
  try {
    return realpathSync.native(home);
  } catch {
    return home;
  }
}
export function expandTyped(path: string, home: string) {
  const typed = path.trim();
  if (typed.includes("\0")) return null;
  if (typed === "~") return home;
  if (typed.startsWith("~/") || (sep === "\\" && typed.startsWith("~\\")))
    return resolve(home, typed.slice(2));
  return isAbsolute(typed) ? resolve(typed) : null;
}
export function allowedPath(real: string, excluded: readonly string[]) {
  return !excluded.some((hidden) => insidePath(hidden, real));
}
export function validFolderName(name: string) {
  return (
    name !== "." &&
    name !== ".." &&
    name === name.trim() &&
    !name.endsWith(".") &&
    /^[^\\/\0:*?"<>|]+$/.test(name)
  );
}

export type Located =
  | { kind: "present"; real: string }
  | {
      kind: "missing";
      path: string;
      nearest: string | null;
      remainder: string[];
      creatable: boolean;
    }
  | HostRefused;
export function locateHostPath(
  typed: string,
  excluded: readonly string[],
  home = realHome(),
): Located {
  const path = expandTyped(typed, home);
  if (path === null) return { kind: "refused", reason: "notDirectory" };
  try {
    const real = realpathSync.native(path);
    if (!allowedPath(real, excluded)) return { kind: "refused", reason: "privatePath" };
    return { kind: "present", real };
  } catch (error) {
    if (code(error) !== "ENOENT" && code(error) !== "ENOTDIR")
      return { kind: "refused", reason: "unreadable" };
  }
  const remainder: string[] = [];
  for (let at = path; ; ) {
    const up = dirname(at);
    remainder.unshift(at.slice(up.length).replace(/^[\\/]+/, ""));
    if (up === at) return { kind: "missing", path, nearest: null, remainder, creatable: false };
    at = up;
    let real: string;
    try {
      real = realpathSync.native(at);
    } catch (error) {
      if (code(error) === "ENOENT") continue;
      return { kind: "missing", path, nearest: null, remainder, creatable: false };
    }
    if (!allowedPath(real, excluded) || !allowedPath(join(real, ...remainder), excluded))
      return { kind: "refused", reason: "privatePath" };
    let creatable = remainder.every(validFolderName);
    try {
      creatable &&= statSync(real).isDirectory();
      accessSync(real, constants.W_OK);
    } catch {
      creatable = false;
    }
    return { kind: "missing", path, nearest: real, remainder, creatable };
  }
}

const caseless = process.platform === "darwin" || process.platform === "win32";
function cursorFor(entry: Pick<HostEntry, "kind" | "name">) {
  return Buffer.from(JSON.stringify([entry.kind, entry.name])).toString("base64url");
}
function cursorAfter(after: string | null): [string, string] | null | undefined {
  if (after === null) return null;
  try {
    const value: unknown = JSON.parse(Buffer.from(after, "base64url").toString("utf8"));
    return Array.isArray(value) &&
      value.length === 2 &&
      typeof value[0] === "string" &&
      typeof value[1] === "string"
      ? [value[0], value[1]]
      : undefined;
  } catch {
    return undefined;
  }
}
function order(a: Pick<HostEntry, "kind" | "name">, b: Pick<HostEntry, "kind" | "name">) {
  if (a.kind !== b.kind) return a.kind === "directory" ? -1 : 1;
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
}

export function browseHostPath(input: {
  path: string;
  after: string | null;
  directoriesOnly: boolean;
  prefix: string;
  excluded: readonly string[];
  projects: ReadonlyMap<string, ProjectId>;
  home?: string;
}): HostDirectory | HostRefused {
  const from = cursorAfter(input.after);
  if (from === undefined) return { kind: "refused", reason: "cursorInvalid" };
  const located = locateHostPath(input.path, input.excluded, input.home);
  if (located.kind !== "present") return located;
  const { real } = located;
  let names: import("node:fs").Dirent[];
  try {
    if (!statSync(real).isDirectory()) return { kind: "refused", reason: "notDirectory" };
    names = readdirSync(real, { withFileTypes: true });
  } catch (error) {
    return { kind: "refused", reason: code(error) === "ENOENT" ? "missing" : "unreadable" };
  }
  const wanted = caseless ? input.prefix.toLowerCase() : input.prefix;
  const entries: HostEntry[] = [];
  for (const item of names) {
    if (!(caseless ? item.name.toLowerCase() : item.name).startsWith(wanted)) continue;
    if (input.directoriesOnly && item.isFile()) continue;
    const candidate = join(real, item.name);
    let target = candidate,
      kind: HostEntry["kind"] | null = item.isFile()
        ? "file"
        : item.isDirectory()
          ? "directory"
          : null;
    if (item.isSymbolicLink() || kind === null) {
      try {
        target = realpathSync.native(candidate);
        const stat = statSync(target);
        kind = stat.isDirectory() ? "directory" : stat.isFile() ? "file" : null;
      } catch {
        kind = null;
      }
    }
    if (!kind || (input.directoriesOnly && kind !== "directory")) continue;
    if (!allowedPath(target, input.excluded)) continue;
    entries.push({
      name: item.name,
      kind,
      hidden: item.name.startsWith("."),
      projectId: kind === "directory" ? (input.projects.get(target) ?? null) : null,
      git: kind === "directory" && existsSync(join(target, ".git")),
    });
  }
  entries.sort(order);
  const rest = from
    ? entries.filter(
        (entry) =>
          order(entry, { kind: from[0] === "file" ? "file" : "directory", name: from[1] }) > 0,
      )
    : entries;
  const page = rest.slice(0, HOST_PAGE_ENTRIES);
  const last = page.at(-1);
  const up = dirname(real);
  return {
    kind: "listed",
    path: real,
    parent: up !== real ? up : null,
    projectId: input.projects.get(real) ?? null,
    entries: page,
    next: last && rest.length > page.length ? cursorFor(last) : null,
  };
}

export function hostPlaces(input: {
  projectRoots: readonly string[];
  excluded: readonly string[];
  home?: string;
  platform?: NodeJS.Platform;
}): HostPlaces {
  const platform = input.platform ?? process.platform;
  const home = input.home ?? realHome();
  const places: HostPlaces["places"] = [{ kind: "home", path: home }];
  const seen = new Set([home]);
  const add = (kind: HostPlaces["places"][number]["kind"], path: string) => {
    if (seen.has(path) || !allowedPath(path, input.excluded)) return;
    seen.add(path);
    places.push({ kind, path });
  };
  for (const root of input.projectRoots) add("project", root);
  for (const root of input.projectRoots) add("projectParent", dirname(root));
  if (platform === "win32") {
    for (let letter = 65; letter <= 90; letter++) {
      const drive = `${String.fromCharCode(letter)}:\\`;
      if (existsSync(drive)) add("root", drive);
    }
  } else add("root", "/");
  return {
    platform:
      platform === "darwin" || platform === "linux" || platform === "win32" ? platform : "other",
    separator: platform === "win32" ? "\\" : "/",
    home,
    places,
  };
}

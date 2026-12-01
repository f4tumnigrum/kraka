import { CString, dlopen, type Pointer, read } from "bun:ffi";
import { accessSync, constants, readFileSync, statSync } from "node:fs";
import { isAbsolute } from "node:path";

export function passwdShell(table: string, uid: number) {
  for (const line of table.split("\n")) {
    if (line.startsWith("#")) continue;
    const fields = line.split(":");
    if (fields.length === 7 && fields[2] === String(uid)) return fields[6] || null;
  }
  return null;
}

type AccountDatabase = { getpwuid(uid: number): Pointer | bigint | null };
let database: AccountDatabase | null | undefined;
function openDatabase(): AccountDatabase | null {
  const arch = process.arch === "arm64" ? "aarch64" : "x86_64";
  const libraries =
    process.platform === "darwin"
      ? ["/usr/lib/libSystem.B.dylib"]
      : ["libc.so.6", `libc.musl-${arch}.so.1`];
  for (const library of libraries)
    try {
      return dlopen(library, { getpwuid: { args: ["u32"], returns: "ptr" } }).symbols;
    } catch {}
  return null;
}
const shellField = process.platform === "darwin" ? 56 : 40;

export function databaseShell(uid: number) {
  if (database === undefined) database = openDatabase();
  if (database) {
    const entry = database.getpwuid(uid);
    if (!entry) return null;
    const text = read.ptr(Number(entry) as Pointer, shellField);
    return text ? new CString(text as Pointer).toString() || null : null;
  }
  try {
    return passwdShell(readFileSync("/etc/passwd", "utf8"), uid);
  } catch {
    return null;
  }
}

function runnable(path: string | null | undefined): path is string {
  if (!path || !isAbsolute(path)) return false;
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

export function accountShell(
  environment: Record<string, string | undefined> = process.env,
  lookup: () => string | null = () => databaseShell(process.geteuid?.() ?? -1),
) {
  if (runnable(environment.SHELL)) return environment.SHELL;
  const recorded = lookup();
  return runnable(recorded) ? recorded : "/bin/sh";
}

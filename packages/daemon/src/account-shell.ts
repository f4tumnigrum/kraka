import { CString, dlopen, type Pointer, read } from "bun:ffi";
import { accessSync, constants, readFileSync, statSync } from "node:fs";
import { isAbsolute } from "node:path";

/** The login shell of this numeric user ID in passwd(5) text, or null when no line names it. */
export function passwdShell(table: string, uid: number) {
  for (const line of table.split("\n")) {
    if (line.startsWith("#")) continue;
    const fields = line.split(":");
    if (fields.length === 7 && fields[2] === String(uid)) return fields[6] || null;
  }
  return null;
}

type AccountDatabase = { getpwuid(uid: number): Pointer | bigint | null };
// Opened on the first lookup and kept. Null records that this host has no loadable C library.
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
    } catch {
      /* Another C library name may load. */
    }
  return null;
}
// struct passwd on the 64-bit targets Bun supports: Linux keeps pw_shell after name, passwd,
// uid, gid, gecos and dir. macOS adds change and class before gecos.
const shellField = process.platform === "darwin" ? 56 : 40;

/**
 * The login shell the account database records for this user. getpwuid asks every source the
 * host has configured, including a directory service; the passwd file is read only when no C
 * library can be loaded.
 */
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

/**
 * The shell a new terminal starts on POSIX: SHELL when it names a program, otherwise the login
 * shell of the account database, otherwise /bin/sh. A service manager or a container exec
 * commonly starts the daemon without SHELL.
 */
export function accountShell(
  environment: Record<string, string | undefined> = process.env,
  lookup: () => string | null = () => databaseShell(process.geteuid?.() ?? -1),
) {
  if (runnable(environment.SHELL)) return environment.SHELL;
  const recorded = lookup();
  return runnable(recorded) ? recorded : "/bin/sh";
}

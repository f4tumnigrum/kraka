import { lstat, readFile } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { stateDirectoryOf } from "@kraka/client-runtime/state-directory";

export interface ServiceRegistration {
  readonly launcher: string;
  readonly stateDir: string;
}

export interface EnvironmentFolders {
  readonly platform: NodeJS.Platform;
  readonly home: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly uid: number | undefined;
}

const entities: Readonly<Record<string, string>> = { lt: "<", gt: ">", amp: "&" };

export function launchdArguments(text: string): string[] | null {
  const found = /<key>ProgramArguments<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(text);
  if (!found) return null;
  return Array.from((found[1] ?? "").matchAll(/<string>([^<]*)<\/string>/g), ([, value]) =>
    (value ?? "").replace(/&(lt|gt|amp);/g, (_whole, name: string) => entities[name] ?? ""),
  );
}

export function systemdArguments(text: string): string[] | null {
  const line = text.split("\n").find((each) => each.startsWith("ExecStart="));
  if (line === undefined) return null;
  const args: string[] = [];
  const rest = line.slice("ExecStart=".length);
  let index = 0;
  while (index < rest.length) {
    if (rest[index] === " ") {
      index += 1;
      continue;
    }
    if (rest[index] !== '"') return null;
    let value = "";
    index += 1;
    for (;;) {
      const char = rest[index];
      if (char === undefined) return null;
      if (char === '"') {
        index += 1;
        break;
      }
      const next = rest[index + 1];
      if (char === "\\" && (next === "\\" || next === '"')) {
        value += next;
        index += 2;
      } else if ((char === "%" && next === "%") || (char === "$" && next === "$")) {
        value += char;
        index += 2;
      } else {
        value += char;
        index += 1;
      }
    }
    args.push(value);
  }
  return args;
}

function registrationOf(args: readonly string[] | null): ServiceRegistration | null {
  if (args === null || args.length !== 5) return null;
  const [launcher, service, start, flag, stateDir] = args;
  if (
    launcher === undefined ||
    stateDir === undefined ||
    service !== "service" ||
    start !== "start" ||
    flag !== "--state-dir" ||
    !isAbsolute(launcher) ||
    !isAbsolute(stateDir)
  )
    return null;
  return { launcher, stateDir };
}

function serviceFile(folders: EnvironmentFolders): string | null {
  if (folders.platform === "darwin")
    return join(folders.home, "Library", "LaunchAgents", "com.kraka.daemon.plist");
  if (folders.platform === "win32") return null;
  const config = folders.env["XDG_CONFIG_HOME"];
  return join(
    config === undefined || config === "" ? join(folders.home, ".config") : config,
    "systemd",
    "user",
    "kraka.service",
  );
}

export async function readServiceRegistration(
  folders: EnvironmentFolders,
): Promise<ServiceRegistration | null> {
  const file = serviceFile(folders);
  if (file === null) return null;
  try {
    const stat = await lstat(file);
    if (
      !stat.isFile() ||
      (folders.uid !== undefined && stat.uid !== folders.uid) ||
      (stat.mode & 0o022) !== 0
    )
      return null;
    const text = await readFile(file, "utf8");
    return registrationOf(
      folders.platform === "darwin" ? launchdArguments(text) : systemdArguments(text),
    );
  } catch {
    return null;
  }
}

function chosen(value: string | undefined): string | null {
  return value === undefined || value === "" ? null : resolve(value);
}

export async function environmentStateDir(folders: EnvironmentFolders): Promise<string | null> {
  return (
    chosen(folders.env["KRAKA_STATE_DIR"]) ??
    (await readServiceRegistration(folders))?.stateDir ??
    null
  );
}

export async function localStateDir(folders: EnvironmentFolders): Promise<string> {
  return (
    (await environmentStateDir(folders)) ??
    stateDirectoryOf(undefined, folders.env, folders.platform, folders.home)
  );
}

export async function environmentLauncher(
  folders: EnvironmentFolders,
  installed: () => Promise<string>,
): Promise<string | null> {
  const named = chosen(folders.env["KRAKA_LAUNCHER"]);
  if (named !== null) return named;
  try {
    return await installed();
  } catch {
    return (await readServiceRegistration(folders))?.launcher ?? null;
  }
}

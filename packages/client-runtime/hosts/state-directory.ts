import { homedir } from "node:os";
import { join, resolve } from "node:path";

type Environment = Readonly<Record<string, string | undefined>>;

function defaultStateDirectory(
  environment: Environment = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir(),
): string {
  const chosen = environment.KRAKA_STATE_DIR;
  if (chosen) return resolve(chosen);
  if (platform === "darwin")
    return join(home, "Library", "Application Support", "Kraka", "environment");
  if (platform === "win32")
    return join(environment.LOCALAPPDATA || join(home, "AppData", "Local"), "Kraka", "environment");
  const state = environment.XDG_STATE_HOME;
  return join(
    state?.startsWith("/") ? state : join(home, ".local", "state"),
    "kraka",
    "environment",
  );
}

export function stateDirectoryOf(
  flag: string | undefined,
  environment: Environment = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir(),
): string {
  return flag ? resolve(flag) : defaultStateDirectory(environment, platform, home);
}

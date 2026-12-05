import path from "node:path";
import { brand } from "@kraka/interface-core";

export interface Folders {
  readonly platform: string;
  readonly appData: string;
  readonly localAppData: string | undefined;
  readonly home: string;
}

export interface Desk {
  readonly dir: string;
  readonly chromium: string;
  readonly crashes: string;
  readonly windows: string;
}

export function deskDir(folders: Folders, release: boolean): string {
  const name = release ? `${brand.id}-desktop` : `${brand.id}-desktop-dev`;
  if (folders.platform !== "win32") {
    return path.posix.join(folders.appData, name);
  }
  const local =
    folders.localAppData === undefined || folders.localAppData === ""
      ? path.win32.join(folders.home, "AppData", "Local")
      : folders.localAppData;
  return path.win32.join(local, name);
}

export function deskOf(dir: string): Desk {
  const chromium = path.join(dir, "chromium");
  return {
    dir,
    chromium,
    crashes: path.join(chromium, "crash"),
    windows: path.join(dir, "windows.json"),
  };
}

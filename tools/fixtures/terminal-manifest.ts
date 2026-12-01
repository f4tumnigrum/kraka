import { release } from "node:os";
import { join } from "node:path";
import { accountShell } from "../../packages/daemon/src/terminal/account-shell";
export async function captureManifest(path: string) {
  const windows = process.platform === "win32";
  const shell = windows
    ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "cmd.exe")
    : accountShell();
  function version(argv: string[]) {
    const r = Bun.spawnSync(argv);
    if (r.exitCode !== 0 || !r.stdout.length) throw Error("Missing version for " + argv[0]);
    return r.stdout.toString().trim();
  }
  const manifest = {
    image: process.env.ImageVersion ?? release(),
    os: process.platform,
    bun: Bun.version,
    git: version(["git", "--version"]),
    shell,
    shellVersion: windows ? version([shell, "/D", "/C", "ver"]) : version([shell, "--version"]),
    consoleHost: windows
      ? version([
          "powershell.exe",
          "-NoProfile",
          "-Command",
          "(Get-Item (Join-Path $env:SystemRoot 'System32/conhost.exe')).VersionInfo.FileVersion",
        ])
      : release(),
  };
  const raw = JSON.stringify(manifest),
    file = Bun.file(path);
  if ((await file.exists()) && (await file.text()) !== raw)
    throw Error("Native fixture versions changed");
  await Bun.write(path, raw);
  console.log("Terminal native fixture", raw);
}
if (import.meta.main) {
  const path = process.argv[2];
  if (!path) throw Error("Expected fixture manifest path");
  await captureManifest(path);
}

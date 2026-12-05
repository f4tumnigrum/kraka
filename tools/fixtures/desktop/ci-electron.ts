import { join, dirname } from "node:path";
import { readFileSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { desktopRequire } from "./electron-package";

if (process.env.CI !== "true") throw Error("Electron 只在 CI 运行");
const dir = dirname(desktopRequire.resolve("electron/package.json"));
if (desktopRequire("electron/package.json").version !== "45.5.0")
  throw Error("Unexpected locked Electron version");
const env = { ...process.env };
delete env.ELECTRON_SKIP_BINARY_DOWNLOAD;
execFileSync(process.execPath, [join(dir, "install.js")], { env, stdio: "inherit" });
const binary = join(dir, "dist", readFileSync(join(dir, "path.txt"), "utf8").trim());
const version = readFileSync(join(dir, "dist", "version"), "utf8")
  .trim()
  .replace(/^v/, "");
if (version !== "45.5.0" || !statSync(binary).isFile())
  throw Error("Unexpected extracted Electron runtime");
console.info("Installed Electron " + version);

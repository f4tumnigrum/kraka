import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { desktopRequire } from "./electron-package";

test("the desktop package's Electron resolves to the locked version", () => {
  const manifest = desktopRequire.resolve("electron/package.json");
  expect(desktopRequire("electron/package.json").version).toBe("38.0.0");
  // The installer the CI step runs is part of the package, whether or not a binary was fetched.
  expect(existsSync(join(dirname(manifest), "install.js"))).toBe(true);
}, 30000);

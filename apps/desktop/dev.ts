import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { buildDesktop } from "./build";

const port = 5273;
const server = `http://127.0.0.1:${String(port)}`;
const out = join(import.meta.dir, "../../.build/desktop-dev");

function electronBinary(): string {
  const directory = dirname(createRequire(import.meta.url).resolve("electron/package.json"));
  const pathFile = join(directory, "path.txt");
  if (!existsSync(pathFile)) {
    const env = { ...process.env };
    delete env.ELECTRON_SKIP_BINARY_DOWNLOAD;
    const install = Bun.spawnSync([process.execPath, join(directory, "install.js")], {
      env,
      stdio: ["inherit", "inherit", "inherit"],
    });
    if (install.exitCode !== 0) throw Error("The Electron runtime could not be downloaded");
  }
  return join(directory, "dist", readFileSync(pathFile, "utf8").trim());
}

async function waitFor(url: string): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {}
    await Bun.sleep(100);
  }
  throw Error(`${url} did not answer`);
}

const web = Bun.spawn([process.execPath, "dev.ts"], {
  cwd: join(import.meta.dir, "../web"),
  env: { ...process.env, PORT: String(port) },
  stdio: ["ignore", "inherit", "inherit"],
});
try {
  await waitFor(`${server}/`);
  await buildDesktop(out, "dev", server);
  const shell = Bun.spawn([electronBinary(), out], { stdio: ["ignore", "inherit", "inherit"] });
  await shell.exited;
} finally {
  web.kill();
}

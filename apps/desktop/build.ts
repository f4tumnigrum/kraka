import { copyFile, mkdir, readdir, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { buildWeb } from "@kraka/web/build";
import { manifestName, servedPath } from "./src/interface/assets";

export type DesktopBuild = "release" | "test" | "dev";

const entries = [
  { source: "src/main.ts", name: "main.cjs" },
  { source: "src/preload.js", name: "preload.cjs" },
  { source: "src/interface/interface-preload.ts", name: "interface-preload.cjs" },
  { source: "src/interface/settings-host/settings-host.ts", name: "settings-host.cjs" },
];

const contentTypes = new Map([
  [".html", "text/html; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".svg", "image/svg+xml"],
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".woff2", "font/woff2"],
  [".woff", "font/woff"],
]);

async function servedFiles(root: string, directory = ""): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(join(root, directory), { withFileTypes: true })) {
    const path = `${directory}/${entry.name}`;
    if (entry.isDirectory()) found.push(...(await servedFiles(root, path)));
    else found.push(path);
  }
  return found.sort();
}

async function writeManifest(renderer: string): Promise<void> {
  const files: Record<string, string> = {};
  for (const path of await servedFiles(renderer)) {
    const type = contentTypes.get(extname(path));
    if (type === undefined || !servedPath.test(path))
      throw Error(`${path} has no content type or a name the desktop window does not serve`);
    files[path] = type;
  }
  await writeFile(join(renderer, manifestName), `${JSON.stringify({ v: 1, files }, null, 2)}\n`);
}

export async function buildDesktop(
  out: string,
  build: DesktopBuild,
  devServer: string,
): Promise<void> {
  await mkdir(out, { recursive: true });
  for (const entry of entries) {
    const result = await Bun.build({
      entrypoints: [join(import.meta.dir, entry.source)],
      format: "cjs",
      target: "node",
      external: ["electron"],
      outdir: out,
      naming: entry.name,
      define: { APP_BUILD: JSON.stringify(build), APP_DEV_SERVER: JSON.stringify(devServer) },
    });
    if (!result.success) throw new AggregateError(result.logs, "Desktop build failed");
  }
  for (const file of ["thread.html", "thread.js"])
    await copyFile(join(import.meta.dir, "src", file), join(out, file));
  await writeFile(
    join(out, "package.json"),
    JSON.stringify({ name: "kraka-desktop", version: "0.1.0", main: "main.cjs" }),
  );
  if (build !== "dev") {
    const renderer = join(out, "renderer");
    await buildWeb(renderer);
    await writeManifest(renderer);
  }
}

if (import.meta.main)
  await buildDesktop(join(import.meta.dir, "../../.build/desktop"), "release", "http://127.0.0.1");

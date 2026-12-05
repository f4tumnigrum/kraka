import { cp, rm } from "node:fs/promises";
import { join } from "node:path";
import tailwind from "./tailwind-plugin";
import { fontPackageDirectory, fontPackages } from "./font-files";

export async function buildWeb(out: string): Promise<readonly string[]> {
  const define = { "process.env.NODE_ENV": JSON.stringify("production") };
  await rm(out, { recursive: true, force: true });
  const page = await Bun.build({
    entrypoints: [join(import.meta.dir, "src/index.html")],
    outdir: out,
    target: "browser",
    minify: true,
    publicPath: "/",
    define,
    plugins: [tailwind],
    metafile: true,
  });
  if (!page.success) throw new AggregateError(page.logs, "Web build failed");
  const worker = await Bun.build({
    entrypoints: [join(import.meta.dir, "src/shared/highlight/worker.ts")],
    outdir: out,
    naming: "highlight-worker.js",
    target: "browser",
    format: "esm",
    minify: true,
    define,
    metafile: true,
  });
  if (!worker.success) throw new AggregateError(worker.logs, "Highlighter worker build failed");
  for (const name of fontPackages) {
    const directory = fontPackageDirectory(name);
    await cp(directory, join(out, "fonts", name), {
      recursive: true,
      filter: (source) => {
        const inside = source.slice(directory.length);
        return inside === "" || inside === "/files" || /\.(css|woff2?)$/.test(inside);
      },
    });
  }
  return [page, worker].flatMap((result) => Object.keys(result.metafile?.inputs ?? {}));
}

if (import.meta.main) await buildWeb(join(import.meta.dir, "../../.build/web"));

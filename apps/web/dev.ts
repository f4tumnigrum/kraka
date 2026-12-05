import { watch } from "node:fs";
import { join } from "node:path";
import { fontFile } from "./font-files";
import page from "./src/index.html";

const stylesheet = join(import.meta.dir, "src/styles/globals.css");
watch(join(import.meta.dir, "src"), { recursive: true }, (_, file) => {
  if (file === null || !/\.tsx?$/.test(file)) return;
  void Bun.file(stylesheet)
    .text()
    .then((text) => Bun.write(stylesheet, text));
});

let worker: Promise<string> | null = null;

function highlightWorker(): Promise<string> {
  worker ??= Bun.build({
    entrypoints: [join(import.meta.dir, "src/shared/highlight/worker.ts")],
    target: "browser",
    format: "esm",
    define: { "process.env.NODE_ENV": JSON.stringify("development") },
  }).then(async (result) => {
    const output = result.outputs[0];
    if (!result.success || output === undefined)
      throw new AggregateError(result.logs, "Highlighter worker build failed");
    return output.text();
  });
  return worker;
}

const server = Bun.serve({
  port: Number(process.env.PORT ?? 3000),
  development: { hmr: true, console: true },
  routes: {
    "/highlight-worker.js": async () =>
      new Response(await highlightWorker(), {
        headers: { "content-type": "text/javascript; charset=utf-8" },
      }),
    "/fonts/*": async (request) => {
      const path = decodeURIComponent(new URL(request.url).pathname.slice("/fonts/".length));
      const file = fontFile(path);
      return file !== null && (await Bun.file(file).exists())
        ? new Response(Bun.file(file))
        : new Response("Not found", { status: 404 });
    },
    "/*": page,
  },
});

console.log(`kraka web: ${server.url.href}`);

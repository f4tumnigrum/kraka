import { rm } from "node:fs/promises";
import { join } from "node:path";
import tailwind from "bun-plugin-tailwind";

const out = join(import.meta.dir, "../../.build/web");
await rm(out, { recursive: true, force: true });
const result = await Bun.build({
  entrypoints: [join(import.meta.dir, "src/index.html")],
  outdir: out,
  target: "browser",
  minify: true,
  sourcemap: "linked",
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  plugins: [tailwind],
});
if (!result.success) throw new AggregateError(result.logs, "Web build failed");

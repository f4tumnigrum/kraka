import { buildScm } from "./build-scm";
import { join } from "node:path";
import { browserAssets } from "./src/browser-listener";
import manifest from "./package.json";

export async function compileDaemon(
  outfile: string,
  version: string,
  target?: Bun.Build.CompileTarget,
  entrypoint = join(import.meta.dir, "src/index.ts"),
) {
  const windows = target ? target.startsWith("bun-windows-") : process.platform === "win32";
  const bridge = windows
    ? await buildScm(
        target?.includes("arm64") || (!target && process.arch === "arm64") ? "arm64" : "x64",
      )
    : "";
  const asset = await browserAssets();
  const result = await Bun.build({
    entrypoints: [entrypoint],
    compile: { outfile, ...(target && { target }) },
    define: {
      KRAKA_SERVICE_DLL: JSON.stringify(bridge),
      KRAKA_DAEMON_ENTRY: "true",
      KRAKA_BROWSER_JS: JSON.stringify(asset),
      KRAKA_RELEASE_VERSION: JSON.stringify(version),
    },
  });
  if (!result.success) throw new AggregateError(result.logs, "Daemon build failed");
}
if (import.meta.main)
  await compileDaemon(join(import.meta.dir, "../../.build/kraka"), manifest.version);

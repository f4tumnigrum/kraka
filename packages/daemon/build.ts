import { join } from "node:path";
import { browserAssets } from "./src/connection/browser-listener";
import manifest from "./package.json";

/** The version of the daemon package, which a release is built and named with. */
export const daemonVersion: string = manifest.version;

export async function compileDaemon(
  outfile: string,
  version: string,
  target?: Bun.Build.CompileTarget,
  entrypoint = join(import.meta.dir, "src/index.ts"),
  upgradeFixture: "A" | "B" | false = false,
) {
  const asset = await browserAssets();
  const result = await Bun.build({
    entrypoints: [entrypoint],
    compile: { outfile, ...(target && { target }) },
    define: {
      KRAKA_DAEMON_ENTRY: "true",
      KRAKA_BROWSER_JS: JSON.stringify(asset),
      KRAKA_RELEASE_VERSION: JSON.stringify(version),
      KRAKA_UPGRADE_FIXTURE: JSON.stringify(upgradeFixture),
    },
  });
  if (!result.success) throw new AggregateError(result.logs, "Daemon build failed");
}
if (import.meta.main)
  await compileDaemon(join(import.meta.dir, "../../.build/kraka"), daemonVersion);

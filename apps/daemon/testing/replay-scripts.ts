import { readdirSync, readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { parseReplayScript } from "@kraka/adapter-replay";
import { createReplayScriptFamily } from "@kraka/adapter-replay/testing";

const replayScriptDirectory = join(import.meta.dir, "../../../fixtures/replay-scripts");

export function replayScriptExecutor(
  options: { scripts?: readonly string[]; paceMs?: number; instanceId?: string } = {},
) {
  const names =
    options.scripts ??
    readdirSync(replayScriptDirectory)
      .filter((file) => file.endsWith(".jsonl"))
      .map((file) => file.slice(0, -".jsonl".length))
      .sort();
  const scripts = names.map((name) =>
    parseReplayScript(
      readFileSync(isAbsolute(name) ? name : join(replayScriptDirectory, `${name}.jsonl`), "utf8"),
    ),
  );
  const replay = createReplayScriptFamily(
    scripts,
    options.paceMs === undefined ? {} : { paceMs: options.paceMs },
  );
  const instanceId = options.instanceId ?? "replay-script";
  return {
    family: replay.family,
    release: replay.release,
    instanceId,
    models: Object.fromEntries(scripts.map((s) => [s.header.scenario, s.header.model.id])),
    configure: (expectedVersion: string | null = null) => ({
      expectedVersion,
      registration: {
        family: "replay",
        instanceId,
        enabled: true,
        displayName: "Replay",
        driver: {
          executable: null,
          endpoint: null,
          historyRoot: null,
          configurationRoot: null,
          variables: {},
        },
        credential: null,
        model: { id: scripts[0]?.header.model.id ?? "", options: {} },
        permission: { ceiling: "open", selected: "ask" },
      },
    }),
  };
}

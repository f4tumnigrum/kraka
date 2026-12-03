import { parseArgs } from "node:util";
import { resolve } from "node:path";
import { executorCommand } from "@kraka/cli-client";
import { readInstancePublication } from "@kraka/environment";
import { EnvironmentIdSchema } from "@kraka/protocol";
import * as v from "valibot";

export const run = (action: "list" | "add") => async (args: string[]) => {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: action === "add",
    options: {
      "state-dir": { type: "string" },
      json: { type: "boolean" },
      name: { type: "string" },
      executable: { type: "string" },
      "config-root": { type: "string" },
      project: { type: "string" },
      ceiling: { type: "string" },
    },
  });
  const usage =
    action === "list"
      ? "Expected executor list --state-dir DIR [--json]"
      : "Expected executor add claude-code|codex --state-dir DIR [--name NAME] [--executable PATH] [--config-root PATH] [--project PATH|ID] [--ceiling ask|edits|open] [--json]";
  const path = values["state-dir"] ?? process.env.KRAKA_STATE_DIR;
  if (!path || (action === "add" && positionals.length !== 1)) throw Error(usage);
  const site = await readInstancePublication(resolve(path));
  if (!site)
    throw Error(`No running environment publishes ${resolve(path)}; start it with kraka start`);
  const ready = await executorCommand(
    action,
    v.parse(EnvironmentIdSchema, site.environmentId),
    site.endpoint,
    {
      family: positionals[0],
      json: values.json,
      name: values.name,
      executable: values.executable,
      configRoot: values["config-root"],
      project: values.project,
      ceiling: values.ceiling,
    },
    undefined,
    undefined,
    site.stateDirectory,
  );
  if (!ready) process.exitCode = 2;
};

import { parseArgs } from "node:util";
import { resolve } from "node:path";
import { executorCommand } from "@kraka/cli-client";
import { readInstancePublication } from "@kraka/environment";
import { EnvironmentIdSchema } from "@kraka/protocol";
import * as v from "valibot";

export const run =
  (action: "list" | "add" | "recheck" | "forget" | "set") => async (args: string[]) => {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: action !== "list",
      options: {
        "state-dir": { type: "string" },
        json: { type: "boolean" },
        name: { type: "string" },
        executable: { type: "string" },
        "config-root": { type: "string" },
        project: { type: "string" },
        ceiling: { type: "string" },
        mode: { type: "string" },
        model: { type: "string" },
        agent: { type: "string" },
        arg: { type: "string", multiple: true },
        "own-account": { type: "boolean" },
      },
    });
    const usage = {
      list: "Expected executor list --state-dir DIR [--json]",
      add: "Expected executor add claude-code|codex|opencode|pi|antigravity|acp --state-dir DIR [--name NAME] [--executable PATH] [--arg ARG]... [--config-root PATH | --own-account] [--agent ID] [--project PATH|ID] [--ceiling ask|edits|open] [--json]",
      recheck: "Expected executor recheck [INSTANCE] --state-dir DIR [--json]",
      forget: "Expected executor forget INSTANCE --state-dir DIR",
      set: "Expected executor set INSTANCE --state-dir DIR [--name NAME] [--ceiling ask|edits|open] [--mode ask|edits|open] [--model ID|none]",
    }[action];
    const path = values["state-dir"] ?? process.env.KRAKA_STATE_DIR;
    const wanted = { list: [0, 0], add: [1, 1], recheck: [0, 1], forget: [1, 1], set: [1, 1] }[
      action
    ];
    if (!path || positionals.length < (wanted[0] ?? 0) || positionals.length > (wanted[1] ?? 0))
      throw Error(usage);
    const site = await readInstancePublication(resolve(path));
    if (!site)
      throw Error(`No running environment publishes ${resolve(path)}; start it with kraka start`);
    const ready = await executorCommand(
      action,
      v.parse(EnvironmentIdSchema, site.environmentId),
      site.endpoint,
      {
        family: action === "add" ? positionals[0] : undefined,
        instance: action === "add" ? undefined : positionals[0],
        json: values.json,
        name: values.name,
        executable: values.executable,
        configRoot: values["config-root"],
        project: values.project,
        ceiling: values.ceiling,
        mode: values.mode,
        model: values.model,
        agent: values.agent,
        args: values.arg,
        ownAccount: values["own-account"],
      },
      undefined,
      site.stateDirectory,
    );
    if (!ready) process.exitCode = 2;
  };

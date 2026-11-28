import { parseArgs } from "node:util";
import { resolve } from "node:path";
import { terminalClient, detachTerminal } from "@kraka/cli-client";
import { readInstancePublication } from "@kraka/environment";
import { EnvironmentIdSchema } from "@kraka/protocol";
import * as v from "valibot";
export const run = (kind: "open" | "list" | "attach" | "detach") => async (args: string[]) => {
  const { values } = parseArgs({
    args,
    allowPositionals: false,
    options: {
      "state-dir": { type: "string" },
      thread: { type: "string" },
      terminal: { type: "string" },
      generation: { type: "string" },
      after: { type: "string" },
      subscription: { type: "string" },
      cols: { type: "string" },
      rows: { type: "string" },
      "command-id": { type: "string" },
      json: { type: "boolean" },
    },
  });
  if (kind === "detach") {
    await detachTerminal(values.subscription ?? "");
    console.log(JSON.stringify({ kind: "detached", subscriptionId: values.subscription }));
    return;
  }
  const path = values["state-dir"] ?? process.env.KRAKA_STATE_DIR;
  const site = path ? await readInstancePublication(resolve(path)) : null;
  const endpoint = path ? site?.endpoint : process.env.KRAKA_ENDPOINT;
  if (!endpoint) throw Error("Terminal requires a selected environment or --state-dir DIR");
  await terminalClient(
    kind,
    v.parse(EnvironmentIdSchema, site?.environmentId ?? process.env.KRAKA_ENVIRONMENT),
    endpoint,
    { ...values, commandId: values["command-id"] },
  );
};

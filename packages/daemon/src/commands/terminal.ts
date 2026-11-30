import { parseArgs } from "node:util";
import { resolve } from "node:path";
import { terminalClient, detachTerminal, requestTerminal } from "@kraka/cli-client";
import { readInstancePublication } from "@kraka/environment";
import { EnvironmentIdSchema } from "@kraka/protocol";
import * as v from "valibot";
type Kind = "open" | "list" | "attach" | "detach" | "control" | "write" | "resize";
export const run = (kind: Kind) => async (args: string[]) => {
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
      lease: { type: "string" },
      bytes: { type: "string" },
      text: { type: "string" },
      json: { type: "boolean" },
    },
  });
  if (kind === "detach") {
    await detachTerminal(values.subscription ?? "");
    console.log(JSON.stringify({ kind: "detached", subscriptionId: values.subscription }));
    return;
  }
  if (kind === "control" || kind === "write" || kind === "resize") {
    // The attach process owns the viewer, so it signs these on its connection.
    const commandId = values["command-id"];
    const receipt = await requestTerminal(
      values.subscription ?? "",
      kind === "control"
        ? { kind, commandId }
        : kind === "write"
          ? {
              kind,
              commandId,
              lease: values.lease ?? "",
              bytes: values.bytes ?? Buffer.from(values.text ?? "").toString("base64"),
            }
          : { kind, commandId, cols: Number(values.cols), rows: Number(values.rows) },
    );
    console.log(JSON.stringify(receipt));
    if (receipt.kind !== "accepted") process.exitCode = 1;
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

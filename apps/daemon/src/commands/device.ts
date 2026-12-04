import { parseArgs } from "node:util";
import { deviceCommand, type DeviceAction } from "@kraka/cli-client";
import { stateDirectoryOf } from "@kraka/client-runtime/state-directory";
import { readInstancePublication } from "@kraka/environment";
import { EnvironmentIdSchema } from "@kraka/protocol";
import * as v from "valibot";

const usage: Readonly<Record<DeviceAction, string>> = {
  list: "Expected device list [--state-dir DIR] [--json]",
  rename: "Expected device rename DEVICE_ID LABEL [--state-dir DIR]",
  revoke: "Expected device revoke DEVICE_ID [--state-dir DIR]",
  invite: "Expected device invite [--state-dir DIR] [--json]",
  pending: "Expected device pending [--state-dir DIR] [--json]",
  approve: "Expected device approve CODE [--state-dir DIR]",
};
const positionalCount: Readonly<Record<DeviceAction, number>> = {
  list: 0,
  rename: 2,
  revoke: 1,
  invite: 0,
  pending: 0,
  approve: 1,
};

export const run = (action: DeviceAction) => async (args: string[]) => {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { "state-dir": { type: "string" }, json: { type: "boolean" } },
  });
  if (positionals.length !== positionalCount[action]) throw Error(usage[action]);
  const stateDirectory = stateDirectoryOf(values["state-dir"]);
  const site = await readInstancePublication(stateDirectory);
  if (!site)
    throw Error(
      `No running environment publishes ${stateDirectory}; start it with kraka start or kraka ensure`,
    );
  await deviceCommand(
    action,
    v.parse(EnvironmentIdSchema, site.environmentId),
    site.endpoint,
    site.stateDirectory,
    action === "approve"
      ? { code: positionals[0], json: values.json }
      : { device: positionals[0], label: positionals[1], json: values.json },
  );
};

import { watch } from "node:fs";
import { readFile } from "node:fs/promises";
import { openDeviceCredentials } from "../../packages/cli-client/src";
import { readInstancePublication } from "../../packages/environment/src";
import type { EnvironmentIdentity } from "@kraka/protocol";
import type { DevicePrincipalSchema } from "@kraka/protocol";
import type * as v from "valibot";
import { connectDevice } from "./paired-project";
import { within } from "./replay-process";

type Principal = v.InferOutput<typeof DevicePrincipalSchema>;

export async function waitForServiceReady(input: {
  stateDirectory: string;
  clientDirectory: string;
  identity: EnvironmentIdentity;
  principal: Principal;
  expectedVersion: string;
  previousInstanceId?: string;
}) {
  const ready = Promise.withResolvers<{
    publication: NonNullable<Awaited<ReturnType<typeof readInstancePublication>>>;
    configuration: Awaited<ReturnType<typeof connectDevice>>["configuration"];
  }>();
  let checking = false;
  let retry = false;
  let diagnostic: string | undefined;
  const check = async () => {
    if (checking) {
      retry = true;
      return;
    }
    checking = true;
    do {
      retry = false;
      try {
        const publication = await readInstancePublication(input.stateDirectory);
        if (
          !publication ||
          publication.version !== input.expectedVersion ||
          (input.previousInstanceId && publication.instanceId === input.previousInstanceId)
        )
          continue;
        const device = await openDeviceCredentials(`${input.clientDirectory}/device.sqlite`);
        try {
          const connection = await connectDevice(
            new URL(publication.endpoint.replace(/^ws:/, "http:")).origin,
            input.identity,
            device,
            input.principal,
          );
          try {
            const configuration = connection.configuration;
            if (
              configuration.description?.owner === "service" &&
              configuration.environment.id === input.identity.id &&
              configuration.upgrade?.activeVersion === input.expectedVersion
            ) {
              ready.resolve({ publication, configuration });
              return;
            }
            diagnostic = JSON.stringify({ publication, configuration });
          } finally {
            connection.close();
          }
        } finally {
          device.close();
        }
      } catch (error) {
        diagnostic = String(error);
      }
    } while (retry);
    checking = false;
  };
  const watcher = watch(input.stateDirectory, (_event, filename) => {
    if (filename?.toString() === "instance.json") void check();
  });
  try {
    void check();
    try {
      return await within(ready.promise, 30000, "Signed service writer readiness");
    } catch (error) {
      const [publicationFile, writerEvents, serviceError] = await Promise.all(
        ["instance.json", "writer-events.jsonl", "service-stderr.log"].map((name) =>
          readFile(`${input.stateDirectory}/${name}`, "utf8").catch(() => ""),
        ),
      );
      const startupTiming = (serviceError ?? "")
        .split("\n")
        .reverse()
        .find((line) => line.startsWith("Writer startup timing "));
      throw Error(
        `${String(error)}. Last observed publication/configuration: ${diagnostic ?? "none"}. ` +
          JSON.stringify({ publicationFile, writerEvents, startupTiming, serviceError }),
      );
    }
  } finally {
    watcher.close();
  }
}

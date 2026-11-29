import { watch } from "node:fs";
import { readFile } from "node:fs/promises";
import { openDeviceCredentials } from "../../packages/cli-client/src";
import {
  InstancePublicationSchema,
  inspectInstancePublication,
  readInstancePublication,
} from "../../packages/environment/src";
import type { EnvironmentIdentity } from "@kraka/protocol";
import type { DevicePrincipalSchema } from "@kraka/protocol";
import * as v from "valibot";
import { connectDevice } from "./paired-project";
import { within } from "./replay-process";

type Principal = v.InferOutput<typeof DevicePrincipalSchema>;

export async function waitForServiceReady(input: {
  stateDirectory: string;
  clientDirectory: string;
  identity: EnvironmentIdentity;
  principal: Principal;
  expectedVersion: string;
  /** Set only when a restart is certain: the writer that the awaited one replaces. */
  replacedInstanceId?: string;
  deadlineMs?: number;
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
          publication.instanceId === input.replacedInstanceId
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
    if (!filename || filename.toString() === "instance.json") void check();
  });
  try {
    void check();
    try {
      return await within(
        ready.promise,
        input.deadlineMs ?? 30000,
        "Signed service writer readiness",
      );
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
      const s21Read = await inspectInstancePublication(input.stateDirectory);
      let directConfiguration: unknown = null;
      const record = v.safeParse(
        v.strictObject({
          instance: InstancePublicationSchema,
          proofKey: v.pipe(v.string(), v.regex(/^[a-f0-9]{64}$/)),
        }),
        JSON.parse(publicationFile || "null"),
      );
      if (record.success) {
        const device = await openDeviceCredentials(`${input.clientDirectory}/device.sqlite`);
        try {
          const connection = await within(
            connectDevice(
              new URL(record.output.instance.endpoint.replace(/^ws:/, "http:")).origin,
              input.identity,
              device,
              input.principal,
            ),
            5000,
            "Direct signed connection to the raw publication",
          );
          try {
            directConfiguration = connection.configuration;
          } finally {
            connection.close();
          }
        } catch (connectionError) {
          directConfiguration = { connectionError: String(connectionError) };
        } finally {
          device.close();
        }
      }
      throw Error(
        `${String(error)}. Last observed publication/configuration: ${diagnostic ?? "none"}. ` +
          JSON.stringify({
            s21Read,
            directConfiguration,
            publicationFile,
            writerEvents,
            startupTiming,
            serviceError,
          }),
      );
    }
  } finally {
    watcher.close();
  }
}

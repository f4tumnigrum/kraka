import { watch } from "node:fs";
import { readFile } from "node:fs/promises";
import { openDeviceCredentials } from "../../packages/cli-client/src";
import {
  InstancePublicationSchema,
  inspectInstancePublication,
  type readInstancePublication,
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
  const began = performance.now();
  // What each look found and when, for the failure message.
  const trail: { atMs: number; cause: string; saw: unknown }[] = [];
  const note = (cause: string, saw: unknown) => {
    trail.push({ atMs: Math.round(performance.now() - began), cause, saw });
    if (trail.length > 24) trail.shift();
  };
  let diagnostic: string | undefined;
  const look = async (cause: string) => {
    const publication = await inspectInstancePublication(input.stateDirectory);
    if (typeof publication === "string") return note(cause, publication);
    if (
      publication.version !== input.expectedVersion ||
      publication.instanceId === input.replacedInstanceId
    )
      return note(cause, { other: publication.instanceId, version: publication.version });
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
          note(cause, "ready");
          ready.resolve({ publication, configuration });
          return;
        }
        diagnostic = JSON.stringify({ publication, configuration });
        note(cause, "configuration does not match");
      } finally {
        connection.close();
      }
    } finally {
      device.close();
    }
  };
  let looking = false;
  let queued: string | null = null;
  const check = async (cause: string) => {
    if (looking) {
      queued = cause;
      return;
    }
    looking = true;
    for (let next: string | null = cause; next; next = queued) {
      queued = null;
      try {
        // Verifying a publication that a terminated writer left behind can take seconds, and on
        // Windows longer. A look that outlasts its bound is left to finish on its own so that a
        // later signal is still examined.
        await within(look(next), 12000, "Service readiness look");
      } catch (error) {
        diagnostic = String(error);
        note(next, String(error));
      }
    }
    looking = false;
  };
  // The writer replaces instance.json when it publishes, and the fixture entry then appends its
  // published event to writer-events.jsonl: two signals for the same fact. An unnamed event
  // means the system dropped names, so anything may have changed.
  const watcher = watch(input.stateDirectory, (_event, filename) => {
    const name = filename?.toString();
    if (!name || name === "instance.json" || name === "writer-events.jsonl")
      void check("watch:" + (name || "unnamed"));
  });
  try {
    void check("start");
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
            trail,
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

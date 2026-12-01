// One of three ways a test gets a running environment. This one starts a real writer and talks
// to it as the local owner over the command socket, without pairing: use it when a case is about
// what the writer does. A case that also needs paired devices pairs them first through
// paired-project.ts and then starts this writer in that state directory's host/. A case about the
// packaged product uses installed.ts.
import { mkdirSync, realpathSync } from "node:fs";
import { openReceiptReader, readReceipt } from "@kraka/environment";
import {
  CommandIdSchema,
  type CommandReceipt,
  PrincipalIdSchema,
  type RequestResult,
} from "@kraka/protocol";
import * as v from "valibot";
import { connectLocalOwner, fixtureActor } from "./local-owner-client";
import { sampleRequest } from "../replay/replay-launch";
import { configureLocalOwner } from "./local-owner";
import { launchWriter } from "../writer/writer-process";
import { type Fault } from "../writer/replay-writer-scenarios";
import { repositoryRoot } from "../shared/repository";
export function accepted<K extends RequestResult["kind"]>(
  receipt: CommandReceipt,
  kind: K,
): Extract<RequestResult, { kind: K }> {
  if (receipt.kind !== "accepted" || receipt.result.kind !== kind)
    throw new Error(`Expected ${kind}, got ${JSON.stringify(receipt)}`);
  return receipt.result as Extract<RequestResult, { kind: K }>;
}
export async function startWriterFixture({
  stateDir,
  projectDirectory,
  adapter,
  root = repositoryRoot,
  point,
  executable,
  recording,
  ipc,
  onStage,
  env,
}: {
  stateDir: string;
  projectDirectory: string;
  adapter: "replay";
  root?: string;
  point?: Fault;
  executable?: string;
  recording?: string;
  onStage?: (name: string) => void;
  ipc?: (message: unknown) => void;
  env?: Record<string, string>;
}) {
  if (adapter !== "replay") throw new Error("Expected replay adapter");
  onStage?.("preparing writer credentials");
  await configureLocalOwner(stateDir);
  mkdirSync(projectDirectory, { recursive: true });
  onStage?.("waiting for the writer to publish and confirm its endpoint");
  const launcher = launchWriter(stateDir, root, point, recording, ipc, executable, env);
  try {
    const { kind, publication: instance } = await launcher.ready();
    if (kind !== "ready") throw new Error("Expected owned writer");
    onStage?.("connecting to the writer and registering the project");
    const client = await connectLocalOwner(stateDir, instance);
    try {
      const { receipt } = await client.send("project.register", {
        realPath: realpathSync.native(projectDirectory),
      });
      const project = accepted(receipt, "projectRegistered").project;
      const payload = { projectId: project.id, worktreeId: null, content: sampleRequest.input };
      return {
        ...launcher,
        instance,
        endpoint: instance.endpoint,
        client,
        project,
        payload,
        send: (id?: string) => client.send("thread.start", payload, id),
        receipt(command: string) {
          const db = openReceiptReader(stateDir);
          try {
            return readReceipt(
              db,
              v.parse(PrincipalIdSchema, fixtureActor),
              v.parse(CommandIdSchema, command),
            );
          } finally {
            db.close(true);
          }
        },
        async close() {
          client.close();
          await launcher.stop();
        },
      };
    } catch (e) {
      client.close();
      throw e;
    }
  } catch (e) {
    await launcher.stop();
    throw e;
  }
}

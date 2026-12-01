import { mkdirSync, realpathSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import { registerProject, type EnvironmentStore, type LocalActor } from "@kraka/environment";
import {
  CommandIdSchema,
  ExecutorInstanceIdSchema,
  type ContextOperation,
  type DeliveryId,
  type ProjectId,
  type RequestResult,
  type RoundId,
  type RoundPhase,
  type SignedRequest,
  type ThreadId,
} from "@kraka/protocol";
import { SqliteThreadCache } from "@kraka/cli-client";
import { startWriter } from "@kraka/daemon/testing";
import { acpProfiles, type AcpProfile } from "./acp-profiles";
import { accepted, configureLocalOwner } from "../common/writer-fixture";
import { startPairedProject } from "../common/paired-project";
import { removeFixtureState } from "../shared/replay-process";
import { Journal } from "../shared/journal";
import { connectReplica } from "../common/thread-resume";

type Method = SignedRequest["method"];
const command = (id: string) => v.parse(CommandIdSchema, id);

/** Compiles the first-party ACP peer once. The registered path is absolute and ends in `.exe` on Windows. */
export async function buildAcpPeer(root: string) {
  mkdirSync(root, { recursive: true });
  const executable = join(root, process.platform === "win32" ? "acp-peer.exe" : "acp-peer");
  const build = Bun.spawn(
    [
      process.execPath,
      "build",
      "--compile",
      join(import.meta.dir, "acp-peer.ts"),
      "--outfile",
      executable,
    ],
    { stdout: "ignore", stderr: "pipe" },
  );
  const [code, errors] = await Promise.all([build.exited, new Response(build.stderr).text()]);
  if (code !== 0) throw Error("Building the ACP peer failed: " + errors);
  return executable;
}

export const acpInstances = {
  "profile-a": v.parse(ExecutorInstanceIdSchema, "acp-capable"),
  "profile-b": v.parse(ExecutorInstanceIdSchema, "acp-baseline"),
} as const;

/**
 * The production daemon with both profiles registered, two signed clients, the native ledger and
 * the gate before a clear's binding write. Every case opens one of these in a directory of its own.
 */
export async function openAcpSessionActions(peer: string) {
  const dir = await mkdtemp(join(tmpdir(), "kraka-s47-"));
  const clean: (() => Promise<void> | void)[] = [];
  const control = acpProfiles();
  const shutdown = async () => {
    const failures: unknown[] = [];
    for (const step of clean.splice(0).reverse())
      try {
        await step();
      } catch (error) {
        failures.push(error);
      }
    if (failures.length) throw new AggregateError(failures, "ACP fixture shutdown");
  };
  // The state directory goes last, after the control channel that the peers report their exit to.
  clean.push(() => removeFixtureState(dir));
  clean.push(() => control.close());
  try {
    const project = join(dir, "project");
    mkdirSync(project);
    const directory = realpathSync.native(project);
    const pairing = await startPairedProject({ stateDir: dir, projectId: "fixture", requests: [] });
    clean.push(pairing.close);
    const stateDir = join(pairing.stateDir, "host");
    await configureLocalOwner(stateDir);
    const registration = (profile: AcpProfile) => ({
      version: "1",
      enabled: true,
      credential: null,
      family: "acp",
      instanceId: acpInstances[profile],
      displayName: profile === "profile-a" ? "ACP capable" : "ACP baseline",
      driver: {
        executable: peer,
        args: [control.url, profile],
        endpoint: null,
        configurationRoot: null,
        historyRoot: null,
        variables: {},
      },
      model: null,
      permission: { selected: "ask", ceiling: "ask" },
    });
    const commits = new Journal<{ deliveryId: DeliveryId }>();
    let release: (() => void) | null = null;
    let gate: Promise<void> | null = null,
      store!: EnvironmentStore,
      projectId!: ProjectId;
    const caches = [0, 1].map(
      (i) => new SqliteThreadCache(join(dir, `replica-${i}.sqlite`), `S47-${i}`),
    );
    clean.push(() => {
      for (const cache of caches) cache.close();
    });
    const writer = await startWriter(stateDir, null, {
      probe: {
        opened(s) {
          store = s;
          const actor: LocalActor = {
            environmentId: s.writer.environmentId,
            id: pairing.owner.principal.id,
            allows: () => true,
          };
          projectId = accepted(
            registerProject({
              transaction: s,
              actor,
              commandId: command("register-project"),
              environmentId: actor.environmentId,
              realPath: directory,
            }),
            "projectRegistered",
          ).project.id;
          for (const profile of ["profile-a", "profile-b"] as const)
            s.db.run("INSERT OR IGNORE INTO executor_registrations VALUES(?,?)", [
              acpInstances[profile],
              JSON.stringify(registration(profile)),
            ]);
          s.services.context.bindingCommitHeld = async (deliveryId) => {
            commits.push({ deliveryId });
            await gate;
          };
        },
      },
    });
    if (writer.kind !== "ready") throw Error("Missing writer");
    // The daemon waits for every peer it started. Each peer reports its exit before that returns.
    clean.push(() => writer.close());
    const replicas: Awaited<ReturnType<typeof connectReplica>>[] = [];
    clean.push(async () => {
      for (const replica of replicas.splice(0)) await replica.close();
    });
    for (const cache of caches)
      replicas.push(
        await connectReplica(writer.instance.endpoint, pairing.identity, pairing.owner, cache, {
          minor: 3,
        }),
      );
    const replica = (index: 0 | 1) => {
      const found = replicas[index];
      if (!found) throw Error("Missing signed client");
      return found;
    };
    const rows = (index: 0 | 1) =>
      Object.values(replica(index).cache.read().rows).flatMap((r) => (r.row ? [r.row] : []));
    const round = (index: 0 | 1, id: RoundId) => {
      const row = rows(index).find((r) => r.objectType === "round" && r.value.id === id);
      return row?.objectType === "round" ? row.value : null;
    };
    const operation = (index: 0 | 1, threadId: ThreadId, deliveryId: DeliveryId) =>
      replica(index).cache.read().contextOperations?.[JSON.stringify([threadId, deliveryId])] ??
      null;
    let closing: Promise<void> | null = null;
    return {
      control,
      directory,
      commits,
      get store() {
        return store;
      },
      get projectId() {
        return projectId;
      },
      replica,
      rows,
      round,
      operation,
      receipt(index: 0 | 1, method: Method, payload: unknown) {
        return replica(index).client.rpc(method, payload);
      },
      async rpc<K extends RequestResult["kind"]>(
        index: 0 | 1,
        method: Method,
        payload: unknown,
        kind: K,
      ) {
        return accepted(await replica(index).client.rpc(method, payload), kind);
      },
      /** Subscribes one client to a thread and waits for its first page. */
      async follow(index: 0 | 1, threadId: ThreadId) {
        const subscription = await replica(index).client.open(threadId, null, true);
        await subscription.receipt;
      },
      async phase(index: 0 | 1, id: RoundId, kind: RoundPhase["kind"]) {
        await replica(index).until(
          () => round(index, id)?.attempt.phase.kind === kind,
          "round " + kind,
          30000,
        );
        const value = round(index, id);
        if (!value) throw Error("Missing round");
        return value;
      },
      /** Waits until this client has installed the operation in the given state and version. */
      async installed(
        index: 0 | 1,
        threadId: ThreadId,
        deliveryId: DeliveryId,
        kind: ContextOperation["state"]["kind"],
        version: string,
      ) {
        const matches = () => {
          const current = operation(index, threadId, deliveryId);
          return current?.state.kind === kind && current.version === version;
        };
        await replica(index).until(matches, `operation ${kind} at version ${version}`, 30000);
        const value = operation(index, threadId, deliveryId);
        if (!value) throw Error("Missing operation");
        return value;
      },
      /** The next clear stops before its binding write until the returned function runs. */
      holdBindingCommit() {
        const held = Promise.withResolvers<void>();
        gate = held.promise;
        release = () => {
          gate = null;
          release = null;
          held.resolve();
        };
        return release;
      },
      /**
       * Releases held frames, closes the clients and the daemon, waits for every peer to report
       * its exit, then removes the directory. Each peer that started must have ended exactly once.
       */
      close() {
        closing ??= (async () => {
          release?.();
          control.drain();
          await shutdown();
          const ended = (peerId: string) =>
            control.ledger.items.filter((e) => e.peer === peerId && e.kind === "eof").length;
          for (const peerId of control.peerIds())
            if (ended(peerId) !== 1) throw Error("An ACP peer did not end exactly once");
        })();
        return closing;
      },
    };
  } catch (error) {
    control.drain();
    await shutdown().catch(() => {});
    throw error;
  }
}
export type AcpSessionActions = Awaited<ReturnType<typeof openAcpSessionActions>>;

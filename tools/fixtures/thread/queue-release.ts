import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import * as v from "valibot";
import {
  ControlMessageSchema,
  ControlStream,
  decodeFrame,
  ExecutorInstanceIdSchema,
  type SignedRequest,
  type ThreadId,
} from "@kraka/protocol";
import type { RouteDial } from "@kraka/client-runtime";
import { openDeviceCredentials } from "@kraka/cli-client";
import { SqliteThreadCache } from "@kraka/cli-client";
import { utf8 } from "@kraka/protocol/utf8";
import { accepted } from "../common/writer-fixture";
import {
  disposableRelease,
  type hostRelease,
  pairingRecord,
  startInstalled,
} from "../common/installed";
import { connectDevice } from "../common/paired-project";
import { commandId } from "../shared/command-id";
import { Journal } from "../shared/journal";
import { connectReplica } from "../common/thread-resume";

const flowDial: RouteDial = (url, receive) => {
  const socket = new WebSocket(url, "kraka.flow.v1");
  socket.binaryType = "arraybuffer";
  let stream: ControlStream | undefined,
    configured = false;
  socket.onmessage = (e) => {
    const wire = typeof e.data === "string" ? e.data : new Uint8Array(e.data);
    if (!stream) {
      const first = decodeFrame(wire, utf8);
      if (first.lane !== "control" || first.message.kind !== "server.hello")
        throw Error("Missing installed flow hello");
      stream = new ControlStream(
        first.epoch,
        {
          utf8,
          now: performance.now.bind(performance),
          write(data) {
            socket.send(data);
            return 1;
          },
        },
        () => configured,
        (msg) => {
          if (msg.kind === "session.configuration") configured = true;
          receive({ kind: "frame", value: msg });
        },
      );
    }
    stream.input(wire);
  };
  socket.onclose = (e) => {
    stream?.close();
    receive({ kind: "closed", code: e.code });
  };
  return {
    send(value) {
      if (!stream) throw Error("Missing flow stream");
      stream.send(v.parse(ControlMessageSchema, value));
    },
    close: () => socket.terminate(),
  };
};
const signal = v.looseObject({
  event: v.string(),
  pid: v.number(),
  epoch: v.number(),
  frame: v.optional(
    v.looseObject({ type: v.string(), id: v.string(), message: v.optional(v.string()) }),
  ),
});
type Signal = v.InferOutput<typeof signal>;
// The Pi peer reports each frame it reads before acting on it. Holding "get_state" stops a
// session before the daemon can claim the input; holding "prompt" stops it after the write and
// before any native receipt.
type HeldFrame = "get_state" | "prompt";
type Site = Parameters<typeof startInstalled>[0];

async function openFixture(site: Site, dir: string, executable: string) {
  const signals = new Journal<Signal>();
  let gate: {
    frame: HeldFrame;
    since: number;
    released: ReturnType<typeof Promise.withResolvers<void>>;
  } | null = null;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const row = v.parse(signal, await request.json());
      const waiting = row.event === "frameRead" && row.frame?.type === gate?.frame ? gate : null;
      signals.push(row);
      await waiting?.released.promise;
      return new Response(null, { status: 204 });
    },
  });
  const windows = process.platform === "win32" ? await import("../common/terminal-exit") : null;
  const device = await openDeviceCredentials(join(site.client, "device.sqlite"));
  const account = join(dir, "account"),
    sessions = join(dir, "sessions");
  const instanceId = v.parse(ExecutorInstanceIdSchema, "installed-pi");
  const model = { id: "sample-provider/sample-chat", options: {} };
  type Daemon = ReturnType<typeof startInstalled>;
  type Running = {
    daemon: Daemon;
    endpoint: string;
    client: Awaited<ReturnType<typeof connectDevice>>;
    replicas: Set<{ close(): Promise<void> }>;
  };
  let running: Running | undefined;
  let owner: Awaited<ReturnType<Daemon["register"]>> | undefined;
  const caches: SqliteThreadCache[] = [];
  function current() {
    if (!running) throw Error("Installed daemon is not running");
    return running;
  }
  async function request(input: Parameters<Running["client"]["request"]>[0]) {
    const { client, daemon } = current();
    try {
      return await client.request(input);
    } catch (error) {
      throw Error(
        `${input.method} failed (last route event ${client.events.items.at(-1)?.kind}, daemon ${daemon.stderrTail()})`,
        { cause: error },
      );
    }
  }
  async function boot() {
    if (running) throw Error("Installed daemon is already running");
    const daemon = startInstalled(site, "--print-pairing");
    try {
      const publication = await daemon.ready(),
        pair = await daemon.next(pairingRecord);
      if (pair.environmentId !== publication.environmentId)
        throw Error("Unmatched installed pairing record");
      owner ??= await daemon.register();
      const client = await connectDevice(
        new URL(pair.url).origin,
        owner.identity,
        device,
        owner.principal,
        flowDial,
      );
      running = { daemon, endpoint: publication.endpoint, client, replicas: new Set() };
    } catch (error) {
      await daemon.close();
      throw error;
    }
  }
  async function disconnect() {
    const { client, replicas } = current();
    await Promise.all([...replicas].map((replica) => replica.close()));
    replicas.clear();
    client.close();
  }
  async function close() {
    gate?.released.resolve();
    gate = null;
    const failures: unknown[] = [];
    const attempt = async (step: () => void | Promise<void>) => {
      try {
        await step();
      } catch (error) {
        failures.push(error);
      }
    };
    if (running) {
      const { daemon } = running;
      await attempt(disconnect);
      await attempt(() => daemon.close());
      running = undefined;
    }
    for (const cache of caches.splice(0)) await attempt(() => cache.close());
    await attempt(() => device.close());
    await attempt(() => server.stop(true));
    if (failures.length) throw new AggregateError(failures, "Queue release fixture cleanup");
  }
  try {
    await boot();
    const project = accepted(
      await request({
        method: "project.register",
        commandId: commandId(),
        payload: { realPath: site.cwd },
      }),
      "projectRegistered",
    ).project;
    await Promise.all([mkdir(account), mkdir(sessions)]);
    accepted(
      await request({
        method: "executor.configure",
        commandId: commandId(),
        payload: {
          expectedVersion: null,
          registration: {
            family: "pi",
            instanceId,
            displayName: "Pi RPC fixture",
            enabled: true,
            credential: null,
            model,
            permission: { selected: "ask", ceiling: "edits" },
            driver: {
              executable,
              configurationRoot: account,
              historyRoot: sessions,
              endpoint: null,
              variables: {
                KRAKA_PI_LEDGER: { kind: "literal", value: join(dir, "pi-native.jsonl") },
                KRAKA_PI_CONTROL: { kind: "literal", value: server.url.href },
              },
            },
          },
        },
      }),
      "executorConfigured",
    );
    const refreshed = accepted(
      await request({
        method: "executor.refresh",
        commandId: commandId(),
        payload: { projectId: project.id, instanceId },
      }),
      "executorRefreshed",
    );
    if (!refreshed.snapshot || refreshed.readiness.operation.state !== "yes")
      throw Error(`Pi probe unavailable: ${JSON.stringify(refreshed)}`);
    return {
      close,
      boot,
      /** Holds the next peer frame of this type until the daemon is killed or the fixture closes. */
      hold(frame: HeldFrame) {
        if (gate) throw Error("A peer frame is already held");
        gate = { frame, since: signals.items.length, released: Promise.withResolvers<void>() };
      },
      /** The held frames seen so far, one per stopped peer, after `count` of them have arrived. */
      async stopped(count: number) {
        if (!gate) throw Error("No peer frame is held");
        const { frame, since } = gate;
        const rows = () =>
          signals.items
            .slice(since)
            .filter((row) => row.event === "frameRead" && row.frame?.type === frame);
        try {
          await signals.until(() => rows().length >= count, 0, 30_000);
        } catch (cause) {
          throw Error(
            `Waiting for ${count} peers stopped at ${frame}, saw ${rows().length}; daemon stderr tail: ${current().daemon.stderrTail().trim() || "(empty)"}`,
            { cause },
          );
        }
        return rows();
      },
      /**
       * Kills the daemon without a shutdown, then the peers it left stopped at the held frame.
       * An orphaned peer would otherwise wait on this process for its held reply.
       */
      async crash(peers: readonly Signal[]) {
        const { daemon } = current();
        await disconnect();
        const exits = peers.map((peer) => windows?.observeExit(peer.pid));
        daemon.child.kill("SIGKILL");
        await daemon.child.exited;
        await daemon.close();
        running = undefined;
        for (const peer of peers)
          try {
            process.kill(peer.pid, "SIGKILL");
          } catch (error) {
            if (!(error instanceof Error && "code" in error && error.code === "ESRCH")) throw error;
          }
        for (const wait of exits) wait?.();
        gate?.released.resolve();
        gate = null;
      },
      /** The prompt texts the peers have read, in arrival order, with the process that read each. */
      prompts: () =>
        signals.items.flatMap((row) =>
          row.event === "frameRead" && row.frame?.type === "prompt"
            ? [{ pid: row.pid, text: row.frame.message }]
            : [],
        ),
      async start(text: string) {
        return accepted(
          await request({
            method: "thread.start",
            commandId: commandId(),
            payload: {
              projectId: project.id,
              worktreeId: null,
              instanceId,
              model,
              content: { text, references: [], attachments: [] },
            },
          }),
          "threadStarted",
        );
      },
      /** Opens the signed thread connection that a client uses for this thread. */
      async open(threadId: ThreadId) {
        const { endpoint, client, replicas, daemon } = current();
        if (!owner) throw Error("Missing registered owner");
        const cache = new SqliteThreadCache(join(dir, `${crypto.randomUUID()}.sqlite`), "queue");
        caches.push(cache);
        const socket = await connectReplica(endpoint, owner.identity, client, cache, {
          minor: 2,
          subprotocol: "kraka.thread.v1",
        });
        replicas.add(socket);
        const rounds = () =>
          Object.values(cache.read().rows)
            .flatMap((entry) => (entry.row?.objectType === "round" ? [entry.row.value] : []))
            .sort((a, b) => Number(BigInt(a.place) - BigInt(b.place)));
        const until = (predicate: () => boolean, label: string) =>
          socket.until(predicate, label, 30_000).catch((cause) => {
            throw Error(
              `Waiting for ${label}; rounds ${JSON.stringify(rounds().map((r) => [r.place, r.attempt.phase]))}; daemon stderr tail: ${daemon.stderrTail().trim() || "(empty)"}`,
              { cause },
            );
          });
        const opened = await socket.client.open(threadId, null);
        if ((await opened.receipt).kind !== "accepted") throw Error("Thread subscription failed");
        await until(() => socket.heads.length > 0, "initial thread state");
        return {
          rounds,
          until,
          phases: () => rounds().map((round) => round.attempt.phase),
          signed: (
            method: Extract<SignedRequest["method"], `input.${string}`>,
            payload: object,
            id = commandId(),
          ) => socket.client.rpc(method, { threadId, ...payload }, id),
          /** Sends one input and returns once this connection has synchronized its round. */
          async send(text: string) {
            const filed = accepted(
              await socket.client.rpc("input.send", {
                threadId,
                content: { text, attachments: [], references: [] },
              }),
              "inputScheduled",
            );
            await until(
              () => rounds().some((round) => round.id === filed.roundId),
              `the round of ${text}`,
            );
            return filed;
          },
        };
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
export type QueueDaemon = Awaited<ReturnType<typeof openFixture>>;
/** An installed foreground daemon with a Pi peer, one signed owner device and forced restarts. */
export async function withQueueDaemon(
  artifact: Awaited<ReturnType<typeof hostRelease>>,
  peer: string,
  run: (f: QueueDaemon) => Promise<void>,
) {
  await disposableRelease(artifact, async (site, dir) => {
    const fixture = await openFixture(site, dir, peer);
    try {
      await run(fixture);
    } finally {
      await fixture.close();
    }
  });
}

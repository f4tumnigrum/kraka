import assert from "node:assert/strict";
import { cp, mkdir } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import {
  ControlMessageSchema,
  ControlStream,
  decodeFrame,
  ExecutorInstanceIdSchema,
  type EnvironmentIdentity,
  type Message,
  type ProjectId,
  type Round,
  type ThreadId,
} from "@kraka/protocol";
import * as v from "valibot";
import type { RouteDial } from "@kraka/client-runtime";
import { SqliteThreadCache } from "@kraka/cli-client";
import { buildPeer, peerLedger } from "../codex/codex-turn";
import { accepted } from "../common/writer-fixture";
import { repositoryRoot } from "../shared/repository";
import { type Client } from "../common/paired-project";
import { commandId } from "../shared/command-id";
import { within } from "../shared/replay-process";
import { fixture } from "../replay/replay-launch";
import { Journal } from "../shared/journal";
import { connectReplica } from "../common/thread-resume";

const observation = v.looseObject({
  event: v.string(),
  epoch: v.number(),
  handle: v.number(),
  instance: v.string(),
  session: v.string(),
  root: v.string(),
});
type Device = Pick<Client, "device" | "principal">;
type Signed = Pick<Client, "request">;

/** Executor registrations exceed one unframed control frame, so their connection is framed. */
export const framedDial: RouteDial = (url, receive) => {
  const socket = new WebSocket(url, "kraka.flow.v1");
  socket.binaryType = "arraybuffer";
  const utf8 = {
    encode: (text: string) => new TextEncoder().encode(text),
    decode: (bytes: Uint8Array) => new TextDecoder("utf-8", { fatal: true }).decode(bytes),
  };
  let flow: ControlStream | undefined;
  let configured = false;
  socket.onmessage = (event) => {
    const wire = typeof event.data === "string" ? event.data : new Uint8Array(event.data);
    if (!flow) {
      const first = decodeFrame(wire, utf8);
      if (first.lane !== "control" || first.message.kind !== "server.hello")
        throw Error("Expected framed hello");
      flow = new ControlStream(
        first.epoch,
        {
          utf8,
          now: () => performance.now(),
          write(bytes) {
            socket.send(bytes);
            return 1;
          },
        },
        () => configured,
        (message) => {
          if (message.kind === "session.configuration") configured = true;
          receive({ kind: "frame", value: message });
        },
      );
    }
    flow.input(wire);
  };
  socket.onclose = (event) => {
    flow?.close();
    receive({ kind: "closed", code: event.code });
  };
  return {
    send(frame) {
      if (!flow) throw Error("Missing control stream");
      flow.send(v.parse(ControlMessageSchema, frame));
    },
    close(code) {
      socket.close(code);
    },
  };
};

/** The service account can read the install root, so the peer and its recordings live there. */
export async function installEvidencePeer(prefix: string) {
  const directory = join(prefix, "fixture-peer");
  await mkdir(directory, { recursive: true });
  const executable = await buildPeer(directory);
  const recordings = join(directory, "recordings");
  await cp(join(repositoryRoot, dirname(fixture)), recordings, { recursive: true });
  return { directory, executable, recording: join(recordings, basename(fixture)) };
}

/**
 * The state a restart has to carry: one executor root that is still working for the service while
 * its peer already holds the terminal report, and one thread whose three human messages are filed
 * but held before their first claim.
 */
export async function startUpgradeEvidence(input: {
  peer: Awaited<ReturnType<typeof installEvidencePeer>>;
  identity: EnvironmentIdentity;
  device: Device;
  projectId: ProjectId;
  clientDirectory: string;
  signed: Signed;
  endpoint: () => Promise<string>;
  holdDispatch: () => Promise<string>;
}) {
  const run = join(input.peer.directory, "run-" + crypto.randomUUID());
  await mkdir(run, { recursive: true });
  const ledger = peerLedger(join(run, "peer.jsonl"));
  const events = new Journal<v.InferOutput<typeof observation>>();
  const peers = new Map<number, Bun.ServerWebSocket<null>>();
  const open = new Map<Bun.ServerWebSocket<null>, ReturnType<typeof Promise.withResolvers<void>>>();
  const control = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request, server) {
      if (server.upgrade(request, { data: null })) return;
      return new Response(null, { status: 400 });
    },
    websocket: {
      data: null as null,
      open(socket) {
        open.set(socket, Promise.withResolvers<void>());
      },
      close(socket) {
        open.get(socket)?.resolve();
        open.delete(socket);
      },
      message(socket, raw) {
        const row = v.parse(observation, JSON.parse(String(raw)));
        peers.set(row.handle, socket);
        events.push(row);
      },
    },
  });
  // A missing receipt or snapshot names the step it belonged to.
  const step = <T>(name: string, work: Promise<T>) =>
    work.catch((cause) => {
      throw Error(`Upgrade evidence step failed: ${name}: ${String(cause)}`, { cause });
    });
  const request = (command: Parameters<Signed["request"]>[0]) =>
    step(command.method + " receipt", input.signed.request(command));
  const event = (name: string, since = 0) =>
    events
      .until((row) => row.event === name, since, 20000)
      .catch((cause) => {
        throw Error(`Missing peer event ${name}: ${JSON.stringify(events.items.slice(since))}`, {
          cause,
        });
      });
  const caches: SqliteThreadCache[] = [];
  const replicas = new Set<Awaited<ReturnType<typeof connectReplica>>>();
  async function replica(threadId: ThreadId) {
    const cache = new SqliteThreadCache(
      join(input.clientDirectory, "evidence-" + crypto.randomUUID() + ".sqlite"),
      "upgrade-evidence",
    );
    caches.push(cache);
    const snapshots = new Journal<{ rounds: Round[]; messages: Message[] }>();
    const socket = await connectReplica(
      await input.endpoint(),
      input.identity,
      input.device,
      cache,
      {
        minor: 2,
        installedDaemon: true,
        installed() {
          const rows = Object.values(cache.read().rows).map((entry) => entry.row);
          snapshots.push({
            rounds: rows
              .flatMap((row) => (row?.objectType === "round" ? [row.value] : []))
              .sort((a, b) => Number(a.place) - Number(b.place)),
            messages: rows.flatMap((row) => (row?.objectType === "message" ? [row.value] : [])),
          });
        },
      },
    );
    replicas.add(socket);
    accepted(await (await socket.client.open(threadId, null)).receipt, "subscriptionOpened");
    return {
      snapshots,
      rpc: socket.client.rpc.bind(socket.client),
      async close() {
        if (replicas.delete(socket)) await socket.close();
      },
    };
  }
  async function seal() {
    await Promise.all([...replicas].map((socket) => socket.close()));
    replicas.clear();
  }
  let closed = false;
  async function close() {
    if (closed) return;
    closed = true;
    try {
      await seal();
    } finally {
      for (const cache of caches) cache.close();
      await control.stop(true);
    }
  }
  try {
    const instanceId = v.parse(ExecutorInstanceIdSchema, "upgrade-fixture-peer");
    const literal = (value: string) => ({ kind: "literal" as const, value });
    accepted(
      await request({
        method: "executor.configure",
        commandId: commandId(),
        payload: {
          expectedVersion: null,
          registration: {
            family: "codex",
            instanceId,
            displayName: "Upgrade fixture peer",
            enabled: true,
            credential: null,
            driver: {
              executable: input.peer.executable,
              endpoint: null,
              configurationRoot: null,
              historyRoot: null,
              variables: {
                PEER_CONTROL: literal("ws://127.0.0.1:" + control.port),
                PEER_HISTORY_DIRECTORY: literal(run),
                PEER_LEDGER: literal(join(run, "peer.jsonl")),
                PEER_PROFILE: literal("ready"),
                PEER_RECORDING: literal(input.peer.recording),
                PEER_VERSION: literal("0.156.0"),
                PEER_GATE: literal(""),
              },
            },
            model: { id: "gpt-5.4", options: { effort: "medium" } },
            permission: { selected: "ask", ceiling: "ask" },
          },
        },
      }),
      "executorConfigured",
    );
    accepted(
      await request({
        method: "executor.refresh",
        commandId: commandId(),
        payload: { projectId: input.projectId, instanceId },
      }),
      "executorRefreshed",
    );
    const start = async (text: string) =>
      accepted(
        await request({
          method: "thread.start",
          commandId: commandId(),
          payload: {
            projectId: input.projectId,
            instanceId,
            worktreeId: null,
            requestedMode: "ask",
            content: { text, references: [], attachments: [] },
          },
        }),
        "threadStarted",
      );

    // The root: its turn starts, then the peer ends it natively and stores that report without
    // publishing it, so the service still holds a working attempt when the upgrade begins.
    const root = await start("command");
    const turn = await event("turn");
    const rootView = await replica(root.threadId);
    await step(
      "root round working",
      rootView.snapshots.until(
        (s) => s.rounds.some((r) => r.id === root.roundId && r.attempt.phase.kind === "working"),
        0,
        20000,
      ),
    );
    const peer = peers.get(turn.handle);
    if (!peer || peer.send("hide-end") <= 0) throw Error("Missing native peer " + turn.handle);
    const report = v.parse(
      v.looseObject({ outcome: v.string(), published: v.literal(false) }),
      await event("root-ended"),
    );
    await rootView.close();

    // The queue: the controller holds the thread before it claims A, then B and C file behind it.
    const held = input.holdDispatch();
    const a = await start("A");
    assert.equal(await within(held, 20000, "Held dispatch before claim"), a.threadId);
    const queueView = await replica(a.threadId);
    const send = async (text: string) =>
      accepted(
        await step(
          "input.send " + text,
          queueView.rpc("input.send", {
            threadId: a.threadId,
            content: { text, references: [], attachments: [] },
          }),
        ),
        "inputScheduled",
      );
    const b = await send("B");
    const c = await send("C");
    const queued = [a, b, c].map((r) => ({ roundId: r.roundId, messageId: r.messageId }));
    const filed = await step(
      "A, B and C filed",
      queueView.snapshots.until(
        (s) => queued.every((q) => s.rounds.some((r) => r.id === q.roundId)),
        0,
        20000,
      ),
    );
    const positions = filed.rounds.map((r) => ({
      roundId: r.id,
      messageId: r.messageId,
      place: String(r.place),
    }));
    assert.deepEqual(
      positions,
      queued.map((q, i) => ({ ...q, place: String(i + 1) })),
    );
    assert.deepEqual(
      filed.rounds.map((r) => r.attempt.phase.kind),
      ["filed", "filed", "filed"],
    );
    await queueView.close();
    // The executor names each delivery it is handed by its delivery ID.
    const deliveries = () =>
      ledger
        .rows()
        .filter((row) => row.event === "turn/start")
        .map((row) => v.parse(v.looseObject({ clientId: v.string() }), row).clientId);
    assert.equal(deliveries().length, 1);
    // Everything the peers report from here on belongs to the restarted service.
    const since = events.items.length;

    return {
      close,
      /** What the peers have reported so far and how many are still connected. */
      state: () => ({
        events: events.items.map((row) => row.event + "@" + row.handle),
        connected: open.size,
        ledger: ledger.rows().map((row) => row.event + "@" + row.handle),
      }),
      root: { ...root, turn, report },
      queue: { threadId: a.threadId, receipts: [a, b, c], positions },
      /** Reads one recovered service: the root's outcome, the held queue, and the peer's ledger. */
      async readback() {
        const recoveredRoot = await replica(root.threadId);
        const settled = await recoveredRoot.snapshots
          .until(
            (s) =>
              s.rounds.some(
                (r) =>
                  r.id === root.roundId &&
                  !["working", "unobserved", "recovering", "closing"].includes(
                    r.attempt.phase.kind,
                  ),
              ),
            0,
            30000,
          )
          .catch((cause) => {
            throw Error(
              "Recovered root did not settle: " +
                JSON.stringify({
                  rounds: recoveredRoot.snapshots.items.at(-1)?.rounds,
                  peer: events.items.slice(since),
                }),
              { cause },
            );
          });
        const rootRound = settled.rounds.find((r) => r.id === root.roundId);
        const recoveredQueue = await replica(a.threadId);
        const queue = await recoveredQueue.snapshots.until(
          (s) =>
            queued.every((q) => s.rounds.some((r) => r.id === q.roundId)) &&
            queued.every((q) => s.messages.some((m) => m.id === q.messageId)),
          0,
          20000,
        );
        // The peer answered the reconciliation from its stored history, in the original session.
        const read = await event("history-read", since);
        // Client seal, then the peer fence: every native process the service started has gone,
        // so nothing can still append to the ledger.
        await seal();
        await within(
          Promise.all([...open.values()].map((socket) => socket.promise)),
          20000,
          "Native peers closed",
        );
        return {
          rootRound,
          historyRead: read,
          queue: queue.rounds.map((r) => ({
            roundId: r.id,
            messageId: r.messageId,
            place: String(r.place),
            phase: r.attempt.phase,
            text: queue.messages.find((m) => m.id === r.messageId)?.text,
          })),
          deliveries: deliveries(),
        };
      },
      /**
       * Releases the held queue from a signed thread connection and follows A, B and C to the
       * peer. The peer holds every turn until it is told to finish, so each step is read while
       * exactly one of the three is with the executor.
       */
      async release() {
        const view = await replica(a.threadId);
        const phases = () =>
          (view.snapshots.items.at(-1)?.rounds ?? []).map((r) => r.attempt.phase.kind);
        const waitFor = (name: string, reached: (rounds: Round[]) => boolean) =>
          step(
            name,
            view.snapshots
              .until((s) => reached(s.rounds), 0, 30000)
              .catch((cause) => {
                throw Error(`rounds are ${JSON.stringify(phases())}`, { cause });
              }),
          );
        let since = events.items.length;
        const receipt = await step(
          "input.releaseQueue receipt",
          view.rpc("input.releaseQueue", { threadId: a.threadId }),
        );
        const turns: { text: unknown; delivered: string[]; behind: Round["attempt"]["phase"][] }[] =
          [];
        for (const [index, row] of [a, b, c].entries()) {
          const turn = await event("turn", since);
          since = events.items.indexOf(turn) + 1;
          const working = await waitFor(`round ${index + 1} working`, (rounds) =>
            rounds.some((r) => r.id === row.roundId && r.attempt.phase.kind === "working"),
          );
          turns.push({
            text: turn.text,
            delivered: deliveries(),
            behind: working.rounds.slice(index + 1).map((r) => r.attempt.phase),
          });
          const native = peers.get(turn.handle);
          if (!native || native.send("finish") <= 0)
            throw Error("Missing native peer " + turn.handle);
          await waitFor(`round ${index + 1} finished`, (rounds) =>
            rounds.some((r) => r.id === row.roundId && r.attempt.phase.kind === "finished"),
          );
        }
        // Client seal, then the peer fence, as in the readback.
        await seal();
        await within(
          Promise.all([...open.values()].map((socket) => socket.promise)),
          20000,
          "Native peers closed after the release",
        );
        return { receipt, turns, deliveries: deliveries() };
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}

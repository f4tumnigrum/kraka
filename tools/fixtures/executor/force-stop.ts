import { existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import * as v from "valibot";
import {
  InstancePublicationSchema,
  openReceiptReader,
  readInstancePublication,
} from "@kraka/environment";
import type { ExecutorTurnUpdate, ThreadId } from "@kraka/protocol";
import { buildPeer } from "../codex/codex-turn";
import { accepted } from "../common/writer-fixture";
import { configureLocalOwner } from "../common/local-owner";
import { repositoryRoot } from "../shared/repository";
import { connectLocalOwner } from "../common/local-owner-client";
import { refreshExecutor } from "../common/refresh-executor";
import { captureStderr, terminate, within, withState } from "../shared/replay-process";
import { fixture } from "../replay/replay-launch";
import { dispatchObservationMs } from "../common/observation";
import { Journal } from "../shared/journal";

/** A native peer reports each step over its own control socket. Its close is the operating system's exit notice. */
const observation = v.looseObject({
  event: v.string(),
  handle: v.number(),
  instance: v.string(),
  session: v.string(),
  root: v.string(),
});
type Observation = v.InferOutput<typeof observation>;
const saved = v.looseObject({
  view: v.looseObject({ forceCommandId: v.string() }),
  dispatchId: v.string(),
  process: v.object({ pid: v.number(), startedAt: v.number(), generation: v.number() }),
});
const peerRow = v.looseObject({ handle: v.number(), event: v.string() });
type Mode = "codex" | "shared" | "lost-reply";
const content = (text: string) => ({ text, references: [], attachments: [] });

function launch(state: string, rate: number, mode: Mode, timeouts: Journal<string>) {
  const child = Bun.spawn(
    [
      process.execPath,
      join(repositoryRoot, "tools/fixtures/executor/force-stop-writer.ts"),
      state,
      String(rate),
      mode,
    ],
    {
      cwd: repositoryRoot,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      ipc(message) {
        const note = v.parse(
          v.object({ kind: v.literal("stopTimedOut"), stopCommandId: v.string() }),
          message,
        );
        timeouts.push(note.stopCommandId);
      },
    },
  );
  const { tail, drained: stderr } = captureStderr(child.stderr);
  const line = Promise.withResolvers<string>();
  const drained = (async () => {
    let out = "";
    for await (const data of child.stdout) {
      out += new TextDecoder().decode(data);
      if (out.includes("\n")) line.resolve(out.split("\n")[0] ?? "");
    }
    if (!out.includes("\n"))
      line.reject(Error(`Writer exited before readiness (${await child.exited}): ${tail()}`));
  })();
  void line.promise.catch(() => {});
  return {
    tail,
    async ready() {
      const result = v.parse(
        v.strictObject({ kind: v.literal("ready"), publication: InstancePublicationSchema }),
        JSON.parse(await within(line.promise, 11000, "Writer publication")),
      );
      if (
        !Bun.deepEquals(await readInstancePublication(state), result.publication) ||
        result.publication.pid !== child.pid
      )
        throw Error("Unconfirmed writer");
      return result.publication;
    },
    async stop() {
      try {
        if (child.exitCode === null && child.signalCode === null) {
          await child.stdin.end();
          const code = await within(child.exited, 10000, "Force-stop writer shutdown");
          if (code !== 0) throw Error(`Writer exited with ${code}: ${tail()}`);
        }
      } finally {
        await terminate(child);
        await Promise.all([drained, stderr]);
      }
    },
  };
}
async function setup(dir: string, rate: number, mode: Mode) {
  const events = new Journal<Observation>(),
    updates = new Journal<ExecutorTurnUpdate>(),
    timeouts = new Journal<string>();
  type PeerSocket = { handle: number | null; instance: string };
  const peers = new Map<number, Bun.ServerWebSocket<PeerSocket>>();
  const exits = new Set<number>();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req, s) {
      if (s.upgrade(req, { data: { handle: null, instance: "" } })) return;
      return new Response(null, { status: 400 });
    },
    websocket: {
      data: {} as PeerSocket,
      close(ws) {
        const { handle, instance } = ws.data;
        if (handle === null) return;
        exits.add(handle);
        events.push({ event: "socket-closed", handle, instance, session: "", root: "" });
      },
      message(ws, raw) {
        const row = v.parse(observation, JSON.parse(String(raw)));
        ws.data.handle = row.handle;
        ws.data.instance = row.instance;
        peers.set(row.handle, ws);
        events.push(row);
      },
    },
  });
  const clean: (() => unknown | Promise<unknown>)[] = [() => server.stop(true)];
  async function close() {
    const errors: unknown[] = [];
    for (const fn of clean.splice(0).reverse()) {
      try {
        await fn();
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length) throw new AggregateError(errors, "Force-stop fixture cleanup failed");
  }
  try {
    const state = join(dir, "state"),
      projectDirectory = join(dir, "project"),
      ledgerPath = join(dir, "peer.jsonl");
    mkdirSync(projectDirectory, { recursive: true });
    const executable = mode === "shared" ? null : await buildPeer(dir, repositoryRoot);
    await configureLocalOwner(state, [
      "workspace.change",
      "thread.send",
      "settings.change",
      "thread.view",
    ]);
    const writer = launch(state, rate, mode, timeouts);
    clean.push(writer.stop);
    const instance = await writer.ready();
    const connect = async () => {
      const client = await connectLocalOwner(state, instance, (e) => updates.push(e));
      clean.push(() => client.close());
      return client;
    };
    const client = await connect();
    const project = accepted(
      (await client.send("project.register", { realPath: realpathSync.native(projectDirectory) }))
        .receipt,
      "projectRegistered",
    ).project;
    const literal = (value: string) => ({ kind: "literal", value });
    const instanceId = "force-stop-test";
    accepted(
      (
        await client.send("executor.configure", {
          expectedVersion: null,
          registration: {
            family: "codex",
            instanceId,
            displayName: "Synthetic executor",
            enabled: true,
            credential: null,
            driver: {
              executable,
              endpoint: null,
              configurationRoot: null,
              historyRoot: null,
              variables: {
                PEER_CONTROL: literal("ws://127.0.0.1:" + server.port),
                PEER_LEDGER: literal(ledgerPath),
                PEER_PROFILE: literal("ready"),
                PEER_RECORDING: literal(join(repositoryRoot, fixture)),
                PEER_VERSION: literal("0.156.0"),
                PEER_GATE: literal(""),
              },
            },
            model: { id: "gpt-5.4", options: mode === "shared" ? {} : { effort: "medium" } },
            permission: { selected: "ask", ceiling: "ask" },
          },
        })
      ).receipt,
      "executorConfigured",
    );
    accepted(
      (
        await refreshExecutor({ projectId: project.id, instanceId }, () =>
          connectLocalOwner(state, instance),
        )
      ).receipt,
      "executorRefreshed",
    );
    const event = (name: string, since = 0, match: (e: Observation) => boolean = () => true) =>
      events.until((e) => e.event === name && match(e), since, dispatchObservationMs);
    return {
      client,
      connect,
      events,
      updates,
      event,
      close,
      stderr: writer.tail,
      async start(text: string) {
        const since = events.items.length;
        const ids = accepted(
          (
            await client.send("thread.start", {
              projectId: project.id,
              worktreeId: null,
              content: content(text),
            })
          ).receipt,
          "threadStarted",
        );
        const turn = await event("turn", since, (e) => e.text === text);
        await updates.until(
          (e) => e.kind === "round.started" && e.attemptId === ids.attemptId,
          0,
          dispatchObservationMs,
        );
        return { ...ids, turn };
      },
      input: (threadId: ThreadId, text: string) =>
        client.send("input.send", { threadId, content: content(text) }),
      action(handle: number, command: string) {
        const ws = peers.get(handle);
        if (!ws || ws.send(command) <= 0) throw Error("Missing native peer " + handle);
      },
      /** Resolves when the writer's own deadline timer has marked this stop unconfirmed. */
      async timedOut(stopCommandId: string) {
        try {
          await timeouts.until((id) => id === stopCommandId, 0, 15000 / rate + 10000);
        } catch (cause) {
          throw Error(`No timeout publication for ${stopCommandId}: ${writer.tail()}`, { cause });
        }
      },
      exited: (handle: number) => exits.has(handle),
      exit: (handle: number) => event("socket-closed", 0, (e) => e.handle === handle),
      /** What the writer saved and what each native process logged, read apart from any client reply. */
      ledger() {
        const db = openReceiptReader(state);
        try {
          return {
            forces: db
              .query<{ data: string }, []>("SELECT data FROM round_force_stops ORDER BY rowid")
              .all()
              .map((row) => v.parse(saved, JSON.parse(row.data))),
            peer: existsSync(ledgerPath)
              ? readFileSync(ledgerPath, "utf8")
                  .split("\n")
                  .filter(Boolean)
                  .map((row) => v.parse(peerRow, JSON.parse(row)))
              : [],
          };
        } finally {
          db.close(true);
        }
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
export type ForceCase = Awaited<ReturnType<typeof setup>>;
/** One isolated run: its own state directory, writer, native peers and clients. */
export function runForceCase(
  options: { rate: number; mode: Mode },
  run: (s: ForceCase) => Promise<void>,
) {
  return withState(async (dir) => {
    const s = await setup(dir, options.rate, options.mode);
    try {
      await run(s);
    } catch (error) {
      // Keep what the writer and the native peers recorded next to the failing assertion.
      console.error(
        "Force-stop fixture ledger: " +
          JSON.stringify({ ...s.ledger(), observed: s.events.items }) +
          "\nWriter stderr tail:\n" +
          (s.stderr() || "(empty)"),
      );
      throw error;
    } finally {
      await s.close();
    }
  });
}

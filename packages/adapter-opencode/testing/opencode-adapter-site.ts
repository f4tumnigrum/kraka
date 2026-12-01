import { mkdirSync, realpathSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import {
  AttemptIdSchema,
  DeliveryIdSchema,
  ExecutorInstanceIdSchema,
  MessageIdSchema,
  ThreadIdSchema,
  type CapabilityId,
  type NativeSessionId,
} from "@kraka/protocol";
import type {
  AdapterCommand,
  AdapterEventEnvelope,
  AdapterEventPayload,
  ExecutorRegistration,
  ExecutorSession,
  FamilyProbe,
  SessionSetup,
} from "@kraka/environment";
import { opencodeFamily } from "@kraka/adapter-opencode";
import {
  removeFixtureState,
  terminate,
  within,
} from "../../../tools/fixtures/shared/replay-process";
import { Journal } from "../../../tools/fixtures/shared/journal";
import { openCodePeerEntry } from "./peer-entry";

export const peerNote = v.object({
  kind: v.string(),
  pid: v.number(),
  service: v.string(),
  id: v.optional(v.string()),
  sessionID: v.optional(v.string()),
  url: v.optional(v.string()),
  cursor: v.optional(v.string()),
  database: v.optional(v.string()),
});
export type PeerNote = v.InferOutput<typeof peerNote>;
type Hold = { match: (note: PeerNote) => boolean; gate: Promise<void>; open: () => void };
/** The control endpoint a peer reports to. A held note keeps its native request unanswered. */
export function peerControl() {
  const journal = new Journal<PeerNote>();
  const holds = new Set<Hold>();
  let draining = false;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 0,
    async fetch(request) {
      const note = v.parse(peerNote, await request.json());
      journal.push(note);
      if (!draining) for (const hold of [...holds]) if (hold.match(note)) await hold.gate;
      return new Response("ok");
    },
  });
  /** Releases every held native request. Nothing is held afterwards. */
  const release = () => {
    draining = true;
    for (const hold of holds) hold.open();
    holds.clear();
  };
  return {
    journal,
    url: server.url.href,
    release,
    /** Holds every later note the predicate accepts until the returned function runs. */
    hold(match: (note: PeerNote) => boolean) {
      const gate = Promise.withResolvers<void>();
      const hold = { match, gate: gate.promise, open: gate.resolve };
      const since = journal.items.length;
      holds.add(hold);
      return {
        seen: () => journal.until(match, since),
        release() {
          holds.delete(hold);
          gate.resolve();
        },
      };
    },
    async close() {
      release();
      await server.stop(true);
    },
  };
}
const peerPath = openCodePeerEntry;
type Fields = Record<string, unknown>;
type PeerClient = ReturnType<typeof connectPeer>;
const clients = new Map<string, PeerClient>();
/** One client per running peer, so native event IDs stay unique for that peer's lifetime. */
export function peerClient(url: string): PeerClient {
  const known = clients.get(url);
  if (known) return known;
  const created = connectPeer(url);
  clients.set(url, created);
  return created;
}
// Event IDs are unique across every peer of this process, including one restarted on its address.
let seq = 0;
/** Emits native frames and sets native state on one running peer. */
function connectPeer(url: string) {
  const emitted = new Map<string, object>();
  const control = async (suffix: string, body?: unknown) => {
    const response = await fetch(
      url + "/control/" + suffix,
      body === undefined ? {} : { method: "POST", body: JSON.stringify(body) },
    );
    if (!response.ok) throw Error("Peer control failed: " + suffix + " " + response.status);
    return response;
  };
  return {
    url,
    control,
    set: (body: Fields) => control("set", body),
    /** Sends one SSE frame. Reusing an ID replays the identical frame. */
    async emit(type: string, sessionID: string, fields: Fields = {}, id = "evt_" + ++seq) {
      const durable = !/\.(delta|progress)$|^permission\.|^form\./.test(type);
      const frame = emitted.get(id) ?? {
        id,
        type,
        created: Date.now(),
        data: { sessionID, ...fields },
        ...(durable && { durable: { aggregateID: sessionID, seq: ++seq, version: 1 } }),
      };
      emitted.set(id, frame);
      await control("emit", frame);
      return id;
    },
    nextId: () => "evt_" + ++seq,
    async state() {
      return v.parse(
        v.object({
          database: v.string(),
          writes: v.record(v.string(), v.number()),
          compactions: v.array(v.object({ id: v.string(), sessionID: v.string() })),
          sessions: v.record(v.string(), v.looseObject({ id: v.string() })),
          messages: v.record(v.string(), v.array(v.looseObject({ id: v.string() }))),
          replies: v.array(v.unknown()),
          mcp: v.array(v.string()),
          streams: v.number(),
        }),
        await (await control("state")).json(),
      );
    },
    async ledger() {
      return v.parse(
        v.array(
          v.object({
            id: v.string(),
            sessionID: v.string(),
            payload: v.looseObject({ text: v.string() }),
          }),
        ),
        await (await control("ledger")).json(),
      );
    },
  };
}
export const fresh = {
  attempt: () => v.parse(AttemptIdSchema, crypto.randomUUID()),
  delivery: () => v.parse(DeliveryIdSchema, crypto.randomUUID()),
  message: () => v.parse(MessageIdSchema, crypto.randomUUID()),
  thread: () => v.parse(ThreadIdSchema, crypto.randomUUID()),
};
export const nativeItem = (delivery: string) => "msg_" + delivery.replaceAll("-", "");

/**
 * The production OpenCode family against the first-party peer, without a daemon. The peer runs
 * from source under this Bun, either started here (an external service) or by the family itself.
 */
export async function openOpenCodeSite(
  options: {
    owned?: boolean;
    database?: boolean;
    version?: string;
    variables?: Record<string, string>;
    configurationRoot?: boolean;
    permission?: SessionSetup["permission"];
    model?: ExecutorRegistration["model"];
  } = {},
) {
  const dir = realpathSync.native(await mkdtemp(join(tmpdir(), "kraka-opencode-site-")));
  const project = join(dir, "project"),
    config = join(dir, "config");
  mkdirSync(project);
  mkdirSync(config);
  const control = peerControl();
  const cleanups: (() => Promise<void>)[] = [];
  const environment: Record<string, string> = {
    PATH: process.env.PATH ?? "",
    PEER_CONTROL: control.url,
    ...(options.database !== false && { OPENCODE_DB: join(dir, "opencode.db.json") }),
    ...(options.version && { PEER_VERSION: options.version }),
    ...options.variables,
  };
  let external: Bun.Subprocess | null = null;
  const spawnExternal = async (port = 0) => {
    const since = control.journal.items.length;
    external = Bun.spawn(
      [process.execPath, peerPath, "serve", "--hostname", "127.0.0.1", "--port", String(port)],
      { env: { ...process.env, ...environment }, stdout: "ignore", stderr: "inherit" },
    );
    const ready = await control.journal.until((n) => n.kind === "ready", since);
    if (!ready.url) throw Error("Peer reported no URL");
    return ready;
  };
  try {
    const started = options.owned ? null : await spawnExternal();
    const instanceId = v.parse(ExecutorInstanceIdSchema, "opencode-site");
    const permission = options.permission ?? { selected: "ask", ceiling: "open" };
    const registration = (endpoint: string | null): ExecutorRegistration => ({
      family: "opencode",
      instanceId,
      version: v.parse(
        v.custom<ExecutorRegistration["version"]>(() => true),
        "1",
      ),
      displayName: "OpenCode site",
      enabled: true,
      driver: {
        executable: endpoint ? null : process.execPath,
        ...(endpoint ? {} : { args: [peerPath] }),
        endpoint,
        configurationRoot: options.configurationRoot ? config : null,
        historyRoot: null,
        variables: {},
      },
      credential: null,
      model: options.model ?? null,
      permission,
    });
    let endpoint = started?.url ?? null;
    const scopeClosers: (() => Promise<void>)[] = [];
    const scope = {
      onClose: (cleanup: () => Promise<void>) => void scopeClosers.push(cleanup),
      now: Date.now,
      authorize: () => true,
    };
    cleanups.push(async () => {
      for (const close of scopeClosers.splice(0).reverse()) await close();
    });
    const probe = () =>
      opencodeFamily.probe(registration(endpoint), project, { ...environment }, scope);
    const sessions = new Set<ReturnType<typeof wrap>>();
    function wrap(session: ExecutorSession, declaration: FamilyProbe["declaration"]) {
      const seen: AdapterEventEnvelope[] = [];
      const iterator = session.events()[Symbol.asyncIterator]();
      let reading: Promise<IteratorResult<AdapterEventEnvelope>> | null = null;
      let closed = false;
      const wrapped = {
        session,
        seen,
        nativeSessionId: session.nativeSessionId as NativeSessionId,
        payloads: () => seen.map((e) => e.payload),
        /** Reads events until one satisfies the caller. Every event read is kept in `seen`. */
        async until<P extends AdapterEventPayload>(
          match: (payload: AdapterEventPayload) => payload is P,
          label: string,
          from = 0,
        ): Promise<P> {
          for (let index = from; ; index++) {
            while (seen.length <= index) {
              reading ??= iterator.next();
              const next = await within(reading, 10_000, "OpenCode adapter event: " + label);
              reading = null;
              if (next.done) throw Error("Event stream ended before " + label);
              seen.push(next.value);
            }
            const payload = seen[index]?.payload;
            if (payload && match(payload)) return payload;
          }
        },
        kind<K extends AdapterEventPayload["kind"]>(kind: K, label = kind as string, from = 0) {
          return wrapped.until(
            (p): p is Extract<AdapterEventPayload, { kind: K }> => p.kind === kind,
            label,
            from,
          );
        },
        invoke<C extends AdapterCommand>(command: C) {
          const support = declaration.matrix[command.capability as CapabilityId];
          if (support.kind === "unsupported") throw Error("Unsupported " + command.capability);
          return session.invoke({ capabilityVersion: declaration.version, support }, command);
        },
        async close(reason: "finished" | "restart" | "shutdown" = "finished") {
          if (closed) return;
          closed = true;
          sessions.delete(wrapped);
          await session.close(reason);
          await within(
            (reading ?? iterator.next()).catch(() => null),
            10_000,
            "OpenCode event stream end",
          );
        },
      };
      sessions.add(wrapped);
      return wrapped;
    }
    cleanups.push(async () => {
      for (const session of [...sessions]) await session.close("shutdown");
    });
    return {
      dir,
      project,
      control,
      environment,
      instanceId,
      permission,
      probe,
      get peer() {
        const url =
          endpoint ?? control.journal.items.filter((n) => n.kind === "ready" && n.url).at(-1)?.url;
        if (!url) throw Error("Peer is not running");
        return peerClient(url);
      },
      /** Stops the external peer and starts another on the same port. */
      async restartPeer(replace: Record<string, string> = {}) {
        if (!external || !endpoint) throw Error("No external peer");
        const port = Number(new URL(endpoint).port);
        const pid = external.pid;
        await terminate(external);
        // A terminated Windows process cannot report its own exit.
        if (process.platform !== "win32")
          await control.journal.until((n) => n.kind === "exit" && n.pid === pid);
        Object.assign(environment, replace);
        endpoint = (await spawnExternal(port)).url ?? endpoint;
      },
      async open(
        probed: FamilyProbe,
        resume: NativeSessionId | null = null,
        setup: Partial<SessionSetup> & { attemptId?: ReturnType<typeof fresh.attempt> } = {},
        epoch = 0,
      ) {
        const { attemptId = fresh.attempt(), ...rest } = setup;
        const opened = await probed.driver(epoch).open(resume, attemptId, {
          threadTitle: "Sample orchard",
          workingDirectory: project,
          additionalDirectories: [],
          environment: {},
          model: probed.selectModel(options.model ?? null) ?? { id: "default", options: {} },
          permission,
          ...rest,
        });
        if (opened.kind !== "ok")
          throw Error("OpenCode session did not open: " + opened.reason + " " + opened.message);
        return { ...wrap(opened.value, probed.declaration), attemptId };
      },
      async close() {
        const failures: unknown[] = [];
        for (const step of [
          ...cleanups.splice(0).reverse(),
          async () => {
            if (external) await terminate(external);
          },
          () => control.close(),
          () => removeFixtureState(dir),
        ])
          try {
            await step();
          } catch (error) {
            failures.push(error);
          }
        if (failures.length) throw new AggregateError(failures, "OpenCode site shutdown failed");
      },
    };
  } catch (error) {
    if (external) await terminate(external);
    await control.close();
    await removeFixtureState(dir);
    throw error;
  }
}
export type OpenCodeSite = Awaited<ReturnType<typeof openOpenCodeSite>>;

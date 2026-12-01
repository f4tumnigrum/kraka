import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import {
  openReceiptReader,
  registerProject,
  type ExecutorFamily,
  type EnvironmentStore,
  type LocalActor,
} from "@kraka/environment";
import {
  CommandIdSchema,
  type CommandId,
  type ObjectVersion,
  type ProjectId,
  type RequestResult,
  type SignedRequest,
  type ThreadId,
} from "@kraka/protocol";
import { SqliteThreadCache } from "@kraka/cli-client";
import { startWriter } from "@kraka/daemon/testing";
import { claudePeerControl } from "../shared/claude-peer-control";
import { buildPeer } from "../codex/codex-turn";
import { accepted, configureLocalOwner, productRoot } from "../common/writer-fixture";
import { acpHistoryControl, seedNativeHistory } from "./native-history";
import { historyPeerFamily, type FixtureHistoryCall } from "./native-import-family";
import { launchPeer } from "./session-transition-daemon";
import { stateSchema, type PeerState } from "@kraka/environment/testing";
import { startPairedProject } from "../common/paired-project";
import { buildPiPeer } from "@kraka/adapter-pi/testing";
import { removeFixtureState, within } from "../shared/replay-process";
import { fixture as codexRecording } from "../replay/replay-launch";
import { Journal } from "../shared/journal";
import { connectReplica } from "../common/thread-resume";
import { claudeCliPeerEntry } from "@kraka/adapter-claude-code/testing";

export const command = (id: string) => v.parse(CommandIdSchema, id);
async function compile(entry: string, directory: string, name: string) {
  mkdirSync(directory, { recursive: true });
  const executable = join(directory, process.platform === "win32" ? `${name}.exe` : name);
  const build = Bun.spawn(
    [process.execPath, "build", "--compile", entry, "--outfile", executable],
    { stdout: "ignore", stderr: "pipe" },
  );
  const [code, errors] = await Promise.all([build.exited, new Response(build.stderr).text()]);
  if (code !== 0) throw Error(`Building ${entry} failed: ${errors}`);
  return executable;
}
/** Each first-party peer is compiled into a prefix of its own. */
export async function buildNativePeers(root: string) {
  const prefix = (name: string) => {
    const path = join(root, name);
    mkdirSync(path, { recursive: true });
    return path;
  };
  const [codex, claude, pi, acp] = await Promise.all([
    buildPeer(prefix("codex")),
    compile(claudeCliPeerEntry, prefix("claude"), "claude-peer"),
    buildPiPeer(prefix("pi")),
    compile(join(import.meta.dir, "../acp/acp-peer.ts"), prefix("acp"), "acp-peer"),
  ]);
  return { codex, claude, pi, acp };
}
export type NativePeers = Awaited<ReturnType<typeof buildNativePeers>>;
const ledgerRow = v.looseObject({ event: v.string() });
const peerRow = v.looseObject({ kind: v.string() });
function lines(path: string) {
  return existsSync(path) ? readFileSync(path, "utf8").split("\n").filter(Boolean) : [];
}
const jsonLines = (path: string) => lines(path).map((line) => v.parse(ledgerRow, JSON.parse(line)));
const peerLines = (path: string) => lines(path).map((line) => v.parse(peerRow, JSON.parse(line)));
type Method = SignedRequest["method"];

/** The store, two signed clients and the import barrier shared by every daemon in this suite. */
export async function importHarness(
  dir: string,
  projectDirectory: string,
  families: readonly ExecutorFamily[] | undefined,
  registrations: (store: EnvironmentStore) => readonly object[],
  replica: { timeline?: boolean } = {},
) {
  const clean: (() => Promise<void> | void)[] = [];
  const close = async () => {
    const failures: unknown[] = [];
    for (const step of clean.splice(0).reverse())
      try {
        await step();
      } catch (error) {
        failures.push(error);
      }
    if (failures.length) throw new AggregateError(failures, "Native import fixture shutdown");
  };
  try {
    const pairing = await startPairedProject({ stateDir: dir, projectId: "fixture", requests: [] });
    clean.push(pairing.close);
    const stateDir = join(pairing.stateDir, "host");
    await configureLocalOwner(stateDir);
    const arrivals = new Journal<{ key: string; commandId: CommandId }>(),
      commits = new Journal<{ key: string; threadId: ThreadId; version: ObjectVersion }>();
    let gate: Promise<void> | null = null,
      store!: EnvironmentStore,
      projectId!: ProjectId;
    const caches = [0, 1].map(
      (i) => new SqliteThreadCache(join(dir, `replica-${i}.sqlite`), `S40-${i}`),
    );
    clean.push(() => {
      for (const cache of caches) cache.close();
    });
    async function open() {
      const writer = await startWriter(stateDir, null, {
        options: { ...(families ? { families } : {}) },
        probe: {
          opened(s) {
            store = s;
            const actor: LocalActor = {
              environmentId: s.writer.environmentId,
              id: pairing.owner.principal.id,
              allows: () => true,
            };
            const registered = registerProject({
              transaction: s,
              actor,
              commandId: command("register-project"),
              environmentId: actor.environmentId,
              realPath: projectDirectory,
            });
            projectId = accepted(registered, "projectRegistered").project.id;
            for (const registration of registrations(s)) {
              const { instanceId } = v.parse(
                v.looseObject({ instanceId: v.string() }),
                registration,
              );
              s.db.run("INSERT OR IGNORE INTO executor_registrations VALUES(?,?)", [
                instanceId,
                JSON.stringify(registration),
              ]);
            }
            s.services.nativeImportHooks.beforeSourceInsert = async (key, commandId) => {
              arrivals.push({ key, commandId });
              await gate;
            };
            s.services.nativeImportHooks.committed = (key, threadId, version) =>
              commits.push({ key, threadId, version });
          },
        },
      });
      if (writer.kind !== "ready") throw Error("Missing writer");
      const replicas: Awaited<ReturnType<typeof connectReplica>>[] = [];
      try {
        for (const cache of caches)
          replicas.push(
            await connectReplica(writer.instance.endpoint, pairing.identity, pairing.owner, cache, {
              minor: 2,
              ...replica,
            }),
          );
      } catch (error) {
        for (const replica of replicas) await replica.close();
        await writer.close();
        throw error;
      }
      return {
        replicas,
        async close() {
          // Clients first, then the writer, which waits for every executor child it started.
          for (const replica of replicas) await replica.close();
          await writer.close();
        },
      };
    }
    let daemon = await open();
    clean.push(() => daemon.close());
    return {
      close,
      stateDir,
      arrivals,
      commits,
      caches,
      get store() {
        return store;
      },
      get projectId() {
        return projectId;
      },
      replica: (index: 0 | 1) => {
        const replica = daemon.replicas[index];
        if (!replica) throw Error("Missing signed client");
        return replica;
      },
      async rpc<K extends RequestResult["kind"]>(
        index: 0 | 1,
        method: Method,
        payload: unknown,
        kind: K,
        id?: CommandId,
      ) {
        const replica = daemon.replicas[index];
        if (!replica) throw Error("Missing signed client");
        return accepted(await replica.client.rpc(method, payload, id), kind);
      },
      receipt(index: 0 | 1, method: Method, payload: unknown, id?: CommandId) {
        const replica = daemon.replicas[index];
        if (!replica) throw Error("Missing signed client");
        return replica.client.rpc(method, payload, id);
      },
      /** Both writers stop before their write transaction until the returned function runs. */
      hold() {
        const held = Promise.withResolvers<void>();
        gate = held.promise;
        return () => {
          gate = null;
          held.resolve();
        };
      },
      async restart() {
        await daemon.close();
        daemon = await open();
      },
      /** A connection of its own, opened read-only on the committed database. */
      read<T>(query: (db: ReturnType<typeof openReceiptReader>) => T) {
        const db = openReceiptReader(stateDir);
        try {
          return query(db);
        } finally {
          db.close(true);
        }
      },
    };
  } catch (error) {
    await close().catch(() => {});
    throw error;
  }
}

/** The production families against their first-party peers and seeded native history. */
export async function openNativeImport(
  peers: NativePeers,
  options: { acp?: "history" | "resume-only" } = {},
) {
  const dir = await mkdtemp(join(tmpdir(), "kraka-s40-"));
  const history = seedNativeHistory(dir);
  const claude = claudePeerControl(),
    acp = acpHistoryControl(history.cwd);
  const codexLedger = join(dir, "codex-peer.jsonl"),
    piLedger = join(dir, "pi-peer.jsonl");
  const literal = (value: string) => ({ kind: "literal" as const, value });
  const common = { version: "1", enabled: true, credential: null };
  const instances = {
    codex: { id: "codex-history", label: "Codex history" },
    "claude-code": { id: "claude-history", label: "Claude history" },
    pi: { id: "pi-history", label: "Pi history" },
    acp: { id: "acp-history", label: "ACP history" },
  } as const;
  const registrations = [
    {
      ...common,
      family: "codex",
      instanceId: instances.codex.id,
      displayName: instances.codex.label,
      driver: {
        executable: peers.codex,
        endpoint: null,
        configurationRoot: null,
        historyRoot: null,
        variables: {
          PEER_LEDGER: literal(codexLedger),
          PEER_PROFILE: literal("ready"),
          PEER_RECORDING: literal(join(productRoot, codexRecording)),
          PEER_VERSION: literal("0.156.0"),
          PEER_GATE: literal(""),
          PEER_NATIVE_HISTORY: literal(history.codexSeed),
        },
      },
      model: { id: "gpt-5.4", options: { effort: "medium" } },
      permission: { selected: "ask", ceiling: "edits" },
    },
    {
      ...common,
      family: "claude-code",
      instanceId: instances["claude-code"].id,
      displayName: instances["claude-code"].label,
      driver: {
        executable: peers.claude,
        endpoint: null,
        configurationRoot: history.claudeAccount,
        historyRoot: null,
        variables: {
          KRAKA_CLAUDE_PEER: literal(claude.url),
          KRAKA_CLAUDE_CASE: literal("command"),
        },
      },
      model: { id: "claude-sonnet-4-6", options: {} },
      permission: { selected: "ask", ceiling: "ask" },
    },
    {
      ...common,
      family: "pi",
      instanceId: instances.pi.id,
      displayName: instances.pi.label,
      driver: {
        executable: peers.pi,
        endpoint: null,
        configurationRoot: history.piAccount,
        historyRoot: history.piSessions,
        variables: { KRAKA_PI_LEDGER: literal(piLedger) },
      },
      model: { id: "sample-provider/sample-chat", options: {} },
      permission: { selected: "ask", ceiling: "edits" },
    },
    {
      ...common,
      family: "acp",
      instanceId: instances.acp.id,
      displayName: instances.acp.label,
      driver: {
        executable: peers.acp,
        args: [acp.url, options.acp ?? "history"],
        endpoint: null,
        configurationRoot: null,
        historyRoot: null,
        variables: {},
      },
      model: null,
      permission: { selected: "ask", ceiling: "ask" },
    },
  ];
  let harness: Awaited<ReturnType<typeof importHarness>>;
  try {
    harness = await importHarness(dir, history.selected, undefined, () => registrations);
  } catch (error) {
    await claude.close().catch(() => {});
    await acp.close();
    history.release();
    await removeFixtureState(dir);
    throw error;
  }
  let closing: Promise<{
    codex: ReturnType<typeof jsonLines>;
    pi: ReturnType<typeof jsonLines>;
    acp: typeof acp.ledger.items;
    unchanged: boolean;
  }> | null = null;
  return {
    ...harness,
    get store() {
      return harness.store;
    },
    get projectId() {
      return harness.projectId;
    },
    history,
    instances,
    acp,
    codexLedger: () => jsonLines(codexLedger),
    /** Closes clients and the daemon, collects every ledger through peer EOF, then removes the case directory. */
    close() {
      closing ??= (async () => {
        const failures: unknown[] = [];
        const attempt = async (step: () => Promise<unknown> | unknown) => {
          try {
            await step();
          } catch (error) {
            failures.push(error);
          }
        };
        await attempt(harness.close);
        // Every Claude CLI child reports the end of its stdin before the control channel closes.
        await attempt(() => within(claude.close(), 20_000, "Claude peer EOF"));
        await attempt(acp.close);
        const final = {
          codex: jsonLines(codexLedger),
          pi: jsonLines(piLedger),
          acp: [...acp.ledger.items],
          unchanged: history.unchanged(),
        };
        history.release();
        await attempt(() => removeFixtureState(dir));
        if (failures.length) throw new AggregateError(failures, "Native import shutdown failed");
        return final;
      })();
      return closing;
    },
  };
}

/** A handoff-capable fixture family with two peer processes, used where the continuation target must accept copied text. */
export async function openFixtureImport() {
  const dir = await mkdtemp(join(tmpdir(), "kraka-s40-"));
  const clean: (() => Promise<void> | void)[] = [() => removeFixtureState(dir)];
  const shutdown = async () => {
    const failures: unknown[] = [];
    for (const step of clean.splice(0).reverse())
      try {
        await step();
      } catch (error) {
        failures.push(error);
      }
    if (failures.length) throw new AggregateError(failures, "Fixture import shutdown failed");
  };
  try {
    const project = join(dir, "project"),
      elsewhere = join(dir, "elsewhere");
    mkdirSync(project);
    mkdirSync(elsewhere);
    const directory = realpathSync.native(project);
    const at = Date.UTC(2026, 0, 2, 3, 4, 5);
    const sessions = [
      {
        id: "native-alpha",
        directory,
        messages: [
          { id: "n-u1", role: "user", text: "Outline the migration", at },
          { id: "n-a1", role: "assistant", text: "x".repeat(40_000), at: at + 1000 },
          { id: "n-u2", role: "user", text: "Keep only the risks", at: at + 60_000 },
          {
            id: "n-a2",
            role: "assistant",
            text: `Two risks remain. ${"y".repeat(40_000)}`,
            at: null,
          },
        ],
      },
      {
        id: "native-second",
        directory,
        messages: [{ id: "s-u1", role: "user", text: "Review the open risks", at }],
      },
      {
        id: "native-elsewhere",
        directory: realpathSync.native(elsewhere),
        messages: [{ id: "e-u1", role: "user", text: "Another project", at }],
      },
    ];
    const seedFile = join(dir, "fixture-history.json");
    writeFileSync(seedFile, JSON.stringify({ sessions }));
    chmodSync(seedFile, 0o444);
    clean.push(() => chmodSync(seedFile, 0o644));
    const digest = () =>
      new Bun.CryptoHasher("sha256").update(readFileSync(seedFile)).digest("hex");
    const recorded = digest();
    const peers = new Map<string, Awaited<ReturnType<typeof launchPeer>>>();
    const states = new Map<string, PeerState>();
    const call = (id: string, body: object) => {
      const peer = peers.get(id);
      if (!peer) throw Error("Missing peer");
      return peer.call(body);
    };
    for (const name of ["alpha", "beta"]) {
      const peer = await launchPeer(dir, name);
      peers.set(name, peer);
      clean.push(peer.close);
      states.set(name, v.parse(stateSchema, await peer.call({ kind: "declare" })));
    }
    const control = { account: new Map<string, string>(), calls: [] as FixtureHistoryCall[] };
    const harness = await importHarness(
      dir,
      directory,
      [historyPeerFamily(call, seedFile, control)],
      () =>
        [...states.values()].map((peer) => ({
          family: "codex",
          instanceId: peer.instance,
          version: String(peer.revision),
          displayName: `Fixture ${peer.instance}`,
          enabled: true,
          driver: {
            endpoint: null,
            executable: null,
            configurationRoot: null,
            historyRoot: null,
            variables: {},
          },
          credential: null,
          model: { id: peer.model, options: {} },
          permission: { ceiling: "ask", selected: "ask" },
        })),
    );
    // Peers outlive the daemon so their journals are complete when it has stopped.
    clean.push(harness.close);
    const journal = (instance: string) => peerLines(join(dir, `${instance}.jsonl`));
    async function revise(instance: string, patch: object, enabled = true) {
      const state = v.parse(stateSchema, await call(instance, { kind: "revise", ...patch }));
      states.set(instance, state);
      harness.store.db.run(
        "UPDATE executor_registrations SET data=json_set(data,'$.version',?,'$.enabled',json(?)) WHERE id=?",
        [String(state.revision), String(enabled), instance],
      );
    }
    let closing: Promise<{
      alpha: ReturnType<typeof journal>;
      beta: ReturnType<typeof journal>;
      unchanged: boolean;
    }> | null = null;
    return {
      ...harness,
      get store() {
        return harness.store;
      },
      get projectId() {
        return harness.projectId;
      },
      directory,
      sessions,
      calls: control.calls,
      revise,
      /** Signs another account in on this instance. Its printed session IDs stay the same. */
      async signIn(instance: string, account: string) {
        control.account.set(instance, account);
        await revise(instance, { live: true });
      },
      waitForInput: (instance: string) => call(instance, { kind: "waitInput" }),
      async ledger(instance: string) {
        return v.parse(v.array(peerRow), await call(instance, { kind: "fence" }));
      },
      unchanged: () => digest() === recorded,
      /** Stops the daemon, then the peers, and returns each peer's journal as it stood at its exit. */
      close() {
        closing ??= (async () => {
          const final = {
            alpha: [] as ReturnType<typeof journal>,
            beta: [] as ReturnType<typeof journal>,
            unchanged: false,
          };
          clean.splice(2, 0, () => {
            final.alpha = journal("alpha");
            final.beta = journal("beta");
            final.unchanged = digest() === recorded;
          });
          await shutdown();
          return final;
        })();
        return closing;
      },
    };
  } catch (error) {
    await shutdown().catch(() => {});
    throw error;
  }
}

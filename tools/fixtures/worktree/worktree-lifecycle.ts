import { existsSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as v from "valibot";
import {
  CommandReceiptSchema,
  RoundIdSchema,
  keyString,
  type CommandReceipt,
  type RequestResult,
  type SignedRequest,
} from "@kraka/protocol";
import {
  hashId,
  openReceiptReader,
  readManaged,
  readRound,
  readThread,
  worktreeUsers,
} from "@kraka/environment";
import { SqliteThreadCache } from "@kraka/cli-client";
import { scopeKey } from "@kraka/client-runtime";
import { accepted, startWriterFixture } from "../common/writer-fixture";
import { configureLocalOwner } from "../common/local-owner";
import { git as fixtureGit, seedGit } from "../shared/seed-git";
import { startPairedProject } from "../common/paired-project";
import { commandId } from "../shared/command-id";
import { sampleRequest } from "../replay/replay-launch";
import { Journal } from "../shared/journal";
import { connectReplica } from "../common/thread-resume";

const fileTransport = {
  GIT_CONFIG_COUNT: "1",
  GIT_CONFIG_KEY_0: "protocol.file.allow",
  GIT_CONFIG_VALUE_0: "always",
};
/** Fixture Git may clone the suite's own bare repositories. Nothing else is given local transport. */
export function git(cwd: string, ...args: string[]) {
  return fixtureGit(cwd, "-c", "protocol.file.allow=always", ...args);
}
function quiet(path: string) {
  git(path, "config", "core.autocrlf", "false");
  git(path, "config", "core.eol", "lf");
}
function bare(dir: string, name: string, files: Record<string, string>, module?: [string, string]) {
  const source = join(dir, `${name}-source`),
    remote = join(dir, `${name}.git`);
  git(dir, "init", "-b", "main", source);
  quiet(source);
  // Clones made by the writer use the host's defaults. Attributes keep their bytes unconverted.
  const tracked = { ...files, ".gitattributes": "* -text\n" };
  for (const [file, text] of Object.entries(tracked)) writeFileSync(join(source, file), text);
  git(source, "add", "--", ...Object.keys(tracked));
  if (module) git(source, "submodule", "add", "--", module[1], module[0]);
  git(source, "commit", "-m", name);
  git(dir, "clone", "--bare", source, remote);
  return remote.replaceAll("\\", "/");
}
const event = v.variant("event", [
  v.object({
    event: v.literal("preparation"),
    point: v.string(),
    worktreeId: v.string(),
    phase: v.string(),
  }),
  v.object({ event: v.literal("dispatch"), threadId: v.string() }),
  v.object({ event: v.picklist(["round.started", "round.ended"]), roundId: v.string() }),
  v.object({ event: v.literal("control"), op: v.string(), key: v.string() }),
]);
type Event = v.InferOutput<typeof event>;
const setupReport = v.object({
  role: v.picklist(["script", "descendant"]),
  pid: v.number(),
  cwd: v.string(),
  attemptId: v.nullable(v.string()),
  worktreeId: v.nullable(v.string()),
  generation: v.nullable(v.string()),
});
type SetupEvent =
  | ({ kind: "ready" } & v.InferOutput<typeof setupReport>)
  | { kind: "exit"; pid: number; role: string };
/** Up to 50 entries left under a checkout directory, or why it could not be listed. */
function remaining(root: string) {
  if (!existsSync(root)) return "absent";
  try {
    return readdirSync(root, { recursive: true }).slice(0, 50).map(String);
  } catch (error) {
    return `unreadable: ${error instanceof Error ? error.message : error}`;
  }
}
const long = 60000;
/** A missed signal names what was awaited. */
async function awaited<T>(
  journal: Journal<T>,
  label: string,
  match: (item: T) => boolean,
  since = 0,
) {
  try {
    return await journal.until(match, since, long);
  } catch (cause) {
    throw Error(`Timed out waiting for ${label}`, { cause });
  }
}
/** One project with a paired owner session. `modules` adds a direct and a nested submodule from local bare remotes. */
export async function lifecycleHost(
  dir: string,
  options: { modules?: boolean; remote?: boolean } = {},
) {
  const root = realpathSync.native(dir);
  const repo = seedGit(root);
  quiet(repo.path);
  writeFileSync(join(repo.path, ".gitignore"), ".env\n");
  writeFileSync(join(repo.path, ".gitattributes"), "* -text\n");
  git(repo.path, "add", ".gitignore", ".gitattributes");
  if (options.modules) {
    const inner = bare(root, "inner", { "inner.txt": "inner\n" });
    const outer = bare(root, "outer", { "outer.txt": "outer\n" }, ["inner", inner]);
    git(repo.path, "submodule", "add", "--", outer, "modules/outer");
  }
  git(repo.path, "commit", "-m", "fixture");
  const base = git(repo.path, "rev-parse", "HEAD");
  if (options.remote) {
    const origin = join(root, "origin.git").replaceAll("\\", "/");
    git(root, "init", "--bare", "-b", "main", origin);
    git(repo.path, "remote", "add", "origin", origin);
    git(repo.path, "push", "-u", "origin", "main");
  }
  const setup = new Journal<SetupEvent>();
  const listener = Bun.listen<{ buffered: string; pid?: number; role?: string }>({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      open(socket) {
        socket.data = { buffered: "" };
      },
      data(socket, chunk) {
        socket.data.buffered += chunk.toString();
        const end = socket.data.buffered.indexOf("\n");
        if (end < 0 || socket.data.pid !== undefined) return;
        const report = v.parse(setupReport, JSON.parse(socket.data.buffered.slice(0, end)));
        socket.data.pid = report.pid;
        socket.data.role = report.role;
        setup.push({ kind: "ready", ...report });
      },
      close(socket) {
        if (socket.data.pid !== undefined)
          setup.push({ kind: "exit", pid: socket.data.pid, role: socket.data.role ?? "" });
      },
    },
  });
  const pair = await startPairedProject({
    stateDir: root,
    projectId: "project-notes",
    requests: [],
  }).catch((error) => {
    listener.stop(true);
    throw error;
  });
  const state = join(pair.stateDir, "host");
  const events = new Journal<Event>();
  const cache = new SqliteThreadCache(join(pair.stateDir, "views.sqlite"), pair.owner.principal.id);
  let writer: Awaited<ReturnType<typeof startWriterFixture>> | undefined;
  let session: Awaited<ReturnType<typeof connectReplica>> | undefined;
  async function launch() {
    writer = await startWriterFixture({
      stateDir: state,
      projectDirectory: repo.path,
      adapter: "replay",
      point: "worktree-lifecycle",
      // The writer's Git may clone the suite's own bare submodule remotes.
      env: fileTransport,
      ipc(raw) {
        const parsed = v.safeParse(event, raw);
        if (parsed.success) events.push(parsed.output);
      },
    });
    session = await connectReplica(writer.endpoint, pair.identity, pair.owner, cache, {
      minor: 3,
    });
  }
  async function stop(kill = false) {
    const closing = session,
      stopping = writer;
    session = undefined;
    writer = undefined;
    try {
      await closing?.close();
    } finally {
      if (kill) await stopping?.kill();
      await stopping?.close();
    }
  }
  async function close() {
    try {
      await stop();
    } finally {
      try {
        cache.close();
        listener.stop(true);
      } finally {
        await pair.close();
      }
    }
  }
  try {
    await configureLocalOwner(state, [
      "workspace.change",
      "thread.send",
      "thread.view",
      "settings.change",
    ]);
    await launch();
  } catch (error) {
    await close();
    throw error;
  }
  const live = () => {
    if (!writer || !session) throw Error("Writer is stopped");
    return { writer, session };
  };
  const projectId = live().writer.project.id,
    environmentId = live().writer.project.environmentId;
  async function rpc<M extends SignedRequest["method"]>(
    method: M,
    payload: Extract<SignedRequest, { method: M }>["payload"],
    id = commandId(),
  ): Promise<CommandReceipt> {
    return v.parse(CommandReceiptSchema, await live().session.client.rpc(method, payload, id));
  }
  function send(op: "hold" | "release", key: string) {
    const from = events.items.length;
    live().writer.child.send({ op, key });
    return awaited(
      events,
      `${op} acknowledgement for ${key}`,
      (e) => e.event === "control" && e.op === op && e.key === key,
      from,
    );
  }
  function read<T>(run: (db: ReturnType<typeof openReceiptReader>) => T) {
    const db = openReceiptReader(state);
    try {
      return run(db);
    } finally {
      db.close(true);
    }
  }
  return {
    dir: root,
    state,
    /** The directory the writer published. Managed paths are derived from it. */
    stateDirectory: live().writer.instance.stateDirectory,
    repo: { ...repo, base },
    projectId,
    environmentId,
    events,
    setup,
    setupCommand: [
      process.execPath,
      join(import.meta.dir, "worktree-setup.ts"),
      String(listener.port),
    ],
    rpc,
    async result<K extends RequestResult["kind"]>(
      kind: K,
      method: SignedRequest["method"],
      payload: unknown,
    ) {
      return accepted(await rpc(method, payload as never), kind);
    },
    hold: (key: string) => send("hold", key),
    release: (key: string) => send("release", key),
    /** The policy file is the local operator's entry for a project's setup command. */
    setupPolicy(command: string[]) {
      const policies = join(state, "project-policies");
      mkdirSync(policies, { recursive: true });
      writeFileSync(
        join(policies, `${hashId(projectId)}.json`),
        JSON.stringify({ setup: command }),
      );
    },
    /** The replay peer accepts only its recorded input. */
    content: sampleRequest.input,
    async start(worktreeId: string | null) {
      return accepted(
        await rpc("thread.start", {
          projectId,
          worktreeId,
          content: sampleRequest.input,
        } as never),
        "threadStarted",
      );
    },
    async inspect(worktreeId: string) {
      const status = accepted(
        await rpc("worktree.inspect", {
          projectId,
          target: { kind: "worktree", worktreeId },
        } as never),
        "worktreeStatus",
      );
      if (!status.detail) throw Error("Inspection carries no detail");
      return { view: status.view, detail: status.detail };
    },
    /** Preparation reports "settled" after its last state is committed. */
    settled: (worktreeId: string, since = 0) =>
      awaited(
        events,
        `settled preparation of ${worktreeId}`,
        (e) => e.event === "preparation" && e.point === "settled" && e.worktreeId === worktreeId,
        since,
      ),
    reached: (point: string, worktreeId: string, since = 0) =>
      awaited(
        events,
        `preparation point ${point} of ${worktreeId}`,
        (e) => e.event === "preparation" && e.point === point && e.worktreeId === worktreeId,
        since,
      ),
    dispatching: (threadId: string, since = 0) =>
      awaited(
        events,
        `dispatch of thread ${threadId}`,
        (e) => e.event === "dispatch" && e.threadId === threadId,
        since,
      ),
    ended: (roundId: string, since = 0) =>
      awaited(
        events,
        `end of round ${roundId}`,
        (e) => e.event === "round.ended" && e.roundId === roundId,
        since,
      ),
    setupReady: async (role: "script" | "descendant", since = 0) => {
      const ready = await awaited(
        setup,
        `setup ${role} readiness`,
        (e) => e.kind === "ready" && e.role === role,
        since,
      );
      if (ready.kind !== "ready") throw Error("Unexpected setup event");
      return ready;
    },
    setupExit: (pid: number, since = 0) =>
      awaited(
        setup,
        `exit of setup process ${pid}`,
        (e) => e.kind === "exit" && e.pid === pid,
        since,
      ),
    /** Subscribe before the change under test, then wait on the installed view. */
    async watch(threadId: string) {
      const { session: connection } = live();
      // The cache outlives a writer restart. A reopened scope names its installed cursor and reads from the start.
      const installed = Object.values(connection.cache.read().scopes).find(
        (scope) => scope.cursor.scope.kind === "thread" && scope.cursor.scope.threadId === threadId,
      )?.cursor;
      const opened = await connection.client.open(threadId as never, installed ?? null, true);
      accepted(await opened.receipt, "subscriptionOpened");
      const view = (worktreeId: string) => {
        const head = [...connection.heads]
          .reverse()
          .find((h) => h.scope.kind === "thread" && h.scope.threadId === threadId);
        return head
          ? connection.cache.read().scopes[scopeKey(head)]?.worktrees?.[worktreeId]
          : undefined;
      };
      const round = (roundId: string) => {
        const key = keyString({ objectType: "round", id: v.parse(RoundIdSchema, roundId) });
        const row = connection.cache.read().rows[key];
        return row?.row?.objectType === "round" ? row.row.value : undefined;
      };
      return {
        view,
        round,
        /** A finished round has released the checkout, including its closing capture. */
        finished: (roundId: string) =>
          connection.until(
            () => round(roundId)?.attempt.phase.kind === "finished",
            "finished round " + roundId,
            long,
          ),
        until: (
          worktreeId: string,
          match: (state: NonNullable<ReturnType<typeof view>>) => boolean,
          label: string,
        ) =>
          connection.until(
            () => {
              const current = view(worktreeId);
              return current !== undefined && match(current);
            },
            label,
            long,
          ),
      };
    },
    read,
    /** Printed when a case fails, so a missed signal names the last ones that did arrive. */
    diagnostics: () =>
      JSON.stringify({
        // Each claim's record and what is still on disk say how far a removal got and what stopped it.
        worktrees: read((db) =>
          db
            .query<{ id: string }, []>("SELECT id FROM managed_worktrees")
            .all()
            .flatMap(({ id }) => {
              const m = readManaged(db, id);
              if (!m) return [];
              return [
                {
                  worktreeId: id,
                  phase: m.claim.phase.kind,
                  inspection: m.inspection,
                  writer: m.active,
                  cleanup: m.cleanup ?? null,
                  removal: m.removal ?? null,
                  children: (m.children ?? []).slice(-4).map((c) => [c.step, c.exit]),
                  users: worktreeUsers(db, id),
                  path: m.directory.realPath,
                  remaining: remaining(m.directory.realPath),
                },
              ];
            }),
        ),
        events: events.items.slice(-12),
        setup: setup.items.slice(-8),
        rounds: read((db) =>
          db
            .query<{ phase: string }, []>(
              "SELECT json_extract(data,'$.attempt.phase.kind') phase FROM rounds",
            )
            .all()
            .map((row) => row.phase),
        ),
        writer: writer
          ?.stderrTail()
          .split("\n")
          .filter((line) => line && !/^(Writer startup|Checkpoint boundary) timing/.test(line))
          .slice(-12),
      }),
    thread: (id: string) => read((db) => readThread(db, id)),
    round: (id: string) => read((db) => readRound(db, id)),
    /** Stop or kill the writer, leave its state on disk, and start it again with `launch`. */
    stop,
    launch,
    close,
  };
}
export type LifecycleHost = Awaited<ReturnType<typeof lifecycleHost>>;

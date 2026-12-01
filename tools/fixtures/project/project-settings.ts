import { realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as v from "valibot";
import {
  CommandReceiptSchema,
  SettingCheckoutSchema,
  type CommandReceipt,
  type RequestResult,
  type SignedRequest,
} from "@kraka/protocol";
import { openReceiptReader, readManaged, readThread } from "@kraka/environment";
import type { SettingsPeer } from "@kraka/client-runtime";
import { SqliteThreadCache } from "@kraka/cli-client";
import { accepted, startWriterFixture } from "../common/writer-fixture";
import { configureLocalOwner } from "../common/local-owner";
import { connectLocalOwner } from "../common/local-owner-client";
import { seedGit } from "../shared/seed-git";
import { startPairedProject } from "../common/paired-project";
import { commandId } from "../shared/command-id";
import { sampleRequest } from "../replay/replay-launch";
import { Journal } from "../shared/journal";
import { connectReplica } from "../common/thread-resume";
import { git } from "../worktree/worktree-lifecycle";

const fileTransport = {
  GIT_CONFIG_COUNT: "1",
  GIT_CONFIG_KEY_0: "protocol.file.allow",
  GIT_CONFIG_VALUE_0: "always",
};
function quiet(path: string) {
  git(path, "config", "core.autocrlf", "false");
  git(path, "config", "core.eol", "lf");
}
function bare(dir: string, name: string, module?: [string, string]) {
  const source = join(dir, `${name}-source`),
    remote = join(dir, `${name}.git`);
  git(dir, "init", "-b", "main", source);
  quiet(source);
  const files = { [`${name}.txt`]: `${name}\n`, ".gitattributes": "* -text\n" };
  for (const [file, text] of Object.entries(files)) writeFileSync(join(source, file), text);
  git(source, "add", "--", ...Object.keys(files));
  if (module) git(source, "submodule", "add", "--", module[1], module[0]);
  git(source, "commit", "-m", name);
  git(dir, "clone", "--bare", source, remote);
  return { url: remote.replaceAll("\\", "/"), commit: git(source, "rev-parse", "HEAD") };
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
  v.object({ event: v.literal("dropped"), commandId: v.string(), kind: v.string() }),
  v.object({
    event: v.literal("setting"),
    commandId: v.string(),
    method: v.string(),
    receipt: CommandReceiptSchema,
  }),
]);
type Event = v.InferOutput<typeof event>;
const long = 60000;
/**
 * One project on a real writer with three registered identities: the paired owner device, a second
 * paired device with read access, and the local command-line owner. `modules` adds a direct
 * submodule that pins a nested one, both from the suite's own bare repositories.
 */
export async function projectSettingsHost(dir: string, options: { modules?: boolean } = {}) {
  const root = realpathSync.native(dir);
  const repo = seedGit(root);
  quiet(repo.path);
  writeFileSync(join(repo.path, ".gitattributes"), "* -text\n");
  git(repo.path, "add", ".gitattributes");
  let pins: { outer: string; inner: string } | null = null;
  if (options.modules) {
    const inner = bare(root, "inner");
    const outer = bare(root, "outer", ["inner", inner.url]);
    git(repo.path, "submodule", "add", "--", outer.url, "modules/outer");
    pins = { outer: outer.commit, inner: inner.commit };
  }
  git(repo.path, "commit", "-m", "fixture");
  // A known branch that is not checked out anywhere, so the suite can move it.
  git(repo.path, "branch", "feature");
  const feature = git(repo.path, "rev-parse", "refs/heads/feature");
  git(repo.path, "commit", "--allow-empty", "-m", "main moves on");
  const pair = await startPairedProject({
    stateDir: root,
    projectId: "project-notes",
    requests: [["thread.view"]],
  });
  const state = join(pair.stateDir, "host");
  const events = new Journal<Event>();
  const caches: SqliteThreadCache[] = [];
  const closers: (() => Promise<void> | void)[] = [];
  async function close() {
    const errors: unknown[] = [];
    // Clients first, then the writer and its children, then the stores, then the pairing host.
    for (const dispose of closers.splice(0).reverse()) {
      try {
        await dispose();
      } catch (error) {
        errors.push(error);
      }
    }
    for (const cache of caches.splice(0)) cache.close();
    try {
      await pair.close();
    } catch (error) {
      errors.push(error);
    }
    if (errors.length) throw new AggregateError(errors, "Project settings fixture cleanup failed");
  }
  try {
    const phoneDevice = pair.clients[0];
    if (!phoneDevice) throw Error("Missing the second paired device");
    const environment = { kind: "environment" as const, environmentId: pair.identity.id };
    accepted(
      await pair.owner.request({
        method: "access.grant",
        commandId: commandId(),
        payload: {
          target: environment,
          principalId: phoneDevice.principal.id,
          permission: "thread.view",
          modeCeiling: "ask",
          inheritance: "children",
        },
      }),
      "accessChanged",
    );
    writeFileSync(join(state, "setting-peer.json"), JSON.stringify("current"));
    await configureLocalOwner(state, [
      "workspace.change",
      "thread.send",
      "thread.view",
      "settings.change",
    ]);
    const writer = await startWriterFixture({
      stateDir: state,
      projectDirectory: repo.path,
      adapter: "replay",
      point: "project-settings",
      // The writer's Git may clone the suite's own bare submodule remotes. Nothing else may.
      env: fileTransport,
      ipc(raw) {
        const parsed = v.safeParse(event, raw);
        if (parsed.success) events.push(parsed.output);
      },
    });
    closers.push(writer.close);
    async function session(device: typeof pair.owner) {
      const cache = new SqliteThreadCache(join(pair.stateDir, "views.sqlite"), device.principal.id);
      caches.push(cache);
      const connection = await connectReplica(writer.endpoint, pair.identity, device, cache, {
        minor: 3,
      });
      closers.push(connection.close);
      const rpc = async <M extends SignedRequest["method"]>(
        method: M,
        payload: Extract<SignedRequest, { method: M }>["payload"],
        id = commandId(),
      ): Promise<CommandReceipt> =>
        v.parse(CommandReceiptSchema, await connection.client.rpc(method, payload, id));
      const peer: SettingsPeer = { rpc: (method, payload, id) => rpc(method, payload, id) };
      return { deviceId: device.device.deviceId, rpc, peer };
    }
    const owner = await session(pair.owner);
    const phone = await session(phoneDevice);
    let cli = writer.client;
    let cliOpen = true;
    closers.push(() => {
      if (cliOpen) cli.close();
    });
    const projectId = writer.project.id,
      environmentId = writer.project.environmentId;
    const project = { ...environment, kind: "project" as const, projectId };
    async function until(label: string, match: (e: Event) => boolean, since = 0) {
      try {
        return await events.until(match, since, long);
      } catch (cause) {
        throw Error(`Timed out waiting for ${label}`, { cause });
      }
    }
    function control(op: "hold" | "release" | "drop", key: string) {
      const from = events.items.length;
      writer.child.send({ op, key });
      return until(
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
    function claim(worktreeId: string) {
      const m = read((db) => readManaged(db, worktreeId));
      if (!m) throw Error(`Missing worktree ${worktreeId}`);
      return m;
    }
    /** The preparation of this claim reported its last state, and that state is ready. */
    const ready = (worktreeId: string, since = 0) =>
      until(
        `ready generation of ${worktreeId}`,
        (e) =>
          e.event === "preparation" &&
          e.point === "settled" &&
          e.worktreeId === worktreeId &&
          e.phase === "ready",
        since,
      );
    const ended = (roundId: string, since = 0) =>
      until(
        `end of round ${roundId}`,
        (e) => e.event === "round.ended" && e.roundId === roundId,
        since,
      );
    return {
      dir: root,
      state,
      stateDirectory: writer.instance.stateDirectory,
      repo: { path: repo.path, version: repo.version, feature, pins },
      projectId,
      environmentId,
      targets: {
        environment,
        project,
        checkout: (worktreeId: string) =>
          v.parse(SettingCheckoutSchema, { ...project, kind: "checkout", worktreeId }),
      },
      events,
      owner,
      phone,
      /** The local owner on the command socket: a third identity with its own receipts. */
      get cli() {
        return cli;
      },
      cliPeer: {
        rpc: async (method, payload, id) => (await cli.send(method, payload, id, 2)).receipt,
      } satisfies SettingsPeer,
      async reconnectCli() {
        cli.close();
        cliOpen = false;
        cli = await connectLocalOwner(state, writer.instance);
        cliOpen = true;
        return cli;
      },
      content: sampleRequest.input,
      hold: (key: string) => control("hold", key),
      release: (key: string) => control("release", key),
      /** The reply to this command is lost after its commit. The command socket closes instead. */
      drop: (id: string) => control("drop", id),
      dropped: (id: string, since = 0) =>
        until(`the lost reply of ${id}`, (e) => e.event === "dropped" && e.commandId === id, since),
      /** The setting store committed this session write. Arm it before sending. */
      committed: (id: string, since: number) =>
        until(
          `the committed setting of ${id}`,
          (e) => e.event === "setting" && e.commandId === id,
          since,
        ),
      reached: (point: string, worktreeId: string, since = 0) =>
        until(
          `preparation point ${point} of ${worktreeId}`,
          (e) => e.event === "preparation" && e.point === point && e.worktreeId === worktreeId,
          since,
        ),
      ready,
      ended,
      /** A new isolated thread from the owner device, awaited through its ready generation and its turn. */
      async startCheckout(worktreeId: string = crypto.randomUUID()) {
        const from = events.items.length;
        const thread = accepted(
          await owner.rpc("thread.start", {
            projectId,
            worktreeId,
            content: sampleRequest.input,
          } as never),
          "threadStarted",
        );
        await ready(worktreeId, from);
        await ended(thread.roundId, from);
        return { thread, worktreeId, claim: claim(worktreeId) };
      },
      async result<K extends RequestResult["kind"]>(
        client: { rpc: typeof owner.rpc },
        kind: K,
        method: SignedRequest["method"],
        payload: unknown,
      ) {
        return accepted(await client.rpc(method, payload as never), kind);
      },
      async inspect(worktreeId: string) {
        const status = accepted(
          await owner.rpc("worktree.inspect", {
            projectId,
            target: { kind: "worktree", worktreeId },
          } as never),
          "worktreeStatus",
        );
        if (!status.detail) throw Error("Inspection carries no detail");
        return { view: status.view, detail: status.detail };
      },
      claim,
      thread: (id: string) => read((db) => readThread(db, id)),
      receipt: writer.receipt,
      /** Printed when a case fails, so a missed signal names the last ones that did arrive. */
      diagnostics: () =>
        JSON.stringify({
          worktrees: read((db) =>
            db
              .query<{ id: string }, []>("SELECT id FROM managed_worktrees")
              .all()
              .flatMap(({ id }) => {
                const m = readManaged(db, id);
                return m
                  ? [
                      {
                        worktreeId: id,
                        phase: m.claim.phase.kind,
                        inspection: m.inspection,
                        settings: m.claim.settings ?? null,
                        children: (m.children ?? []).slice(-4).map((c) => [c.step, c.exit]),
                      },
                    ]
                  : [];
              }),
          ),
          events: events.items
            .slice(-12)
            .map((e) => (e.event === "setting" ? { event: e.event, commandId: e.commandId } : e)),
          writer: writer
            .stderrTail()
            .split("\n")
            .filter((line) => line && !/^(Writer startup|Checkpoint boundary) timing/.test(line))
            .slice(-12),
        }),
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
export type ProjectSettingsHost = Awaited<ReturnType<typeof projectSettingsHost>>;

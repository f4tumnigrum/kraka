import { expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import * as v from "valibot";
import {
  CommandIdSchema,
  EnvironmentIdSchema,
  WorktreeGenerationSchema,
  HostInstanceIdSchema,
  PrincipalIdSchema,
  REQUEST_METHODS,
  isSettledProjectCreation,
  type AuthorizationTarget,
  type CommandReceipt,
  type PermissionItem,
  type ProjectCreation,
  type ProjectId,
  type RequestResult,
} from "@kraka/protocol";
import { openWriter } from "../store/writer";
import { readRound, readThread } from "../store/store";
import { openStore } from "../store-features/composition";
import { acceptFirstInput } from "../thread/thread-commands";
import { registerProject } from "./project-register-command";
import { classifyStarterFiles, cloneProgress, type ProjectCreationPoint } from "./projects";
import { releaseScratch, restoreScratch } from "./project-registration";
import { removeFixtureState, within } from "../../../../tools/fixtures/shared/replay-process";
import { Journal } from "../../../../tools/fixtures/shared/journal";
import { startRelayController } from "../../../../tools/fixtures/shared/upload-pack-relay";
import { threadDirectory } from "../worktree/thread-directory";

const testing = resolve(import.meta.dir, "../../testing");
const helper = [process.execPath, join(testing, "project-clone-entry.ts")];
const id = () => v.parse(CommandIdSchema, crypto.randomUUID());
function git(directory: string, ...args: string[]) {
  const result = Bun.spawnSync(["git", "-C", directory, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    env: {
      ...process.env,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_TERMINAL_PROMPT: "0",
      GIT_AUTHOR_NAME: "S53 fixture",
      GIT_AUTHOR_EMAIL: "s53@example.invalid",
      GIT_COMMITTER_NAME: "S53 fixture",
      GIT_COMMITTER_EMAIL: "s53@example.invalid",
    },
  });
  if (result.exitCode !== 0) throw Error(result.stderr.toString());
  return result.stdout.toString().trim();
}
function accepted<K extends RequestResult["kind"]>(receipt: CommandReceipt, kind: K) {
  if (receipt.kind !== "accepted" || receipt.result.kind !== kind)
    throw Error(`Expected ${kind}, got ${JSON.stringify(receipt)}`);
  return receipt.result as Extract<RequestResult, { kind: K }>;
}
async function open(state: string) {
  const locked = await openWriter(
    state,
    v.parse(HostInstanceIdSchema, crypto.randomUUID()),
    performance.now() + 5000,
  );
  if (locked.kind !== "writer") throw Error(locked.kind);
  let store: ReturnType<typeof openStore>;
  try {
    store = openStore(locked.lease);
  } catch (e) {
    locked.close();
    throw e;
  }
  const actor = {
    environmentId: locked.lease.environmentId,
    id: v.parse(PrincipalIdSchema, "owner"),
    allows: () => true,
  };
  const service = store.services.projects;
  service.helper = helper;
  const points = new Journal<{ point: ProjectCreationPoint; creation: ProjectCreation }>();
  service.hook = (point, creation) => points.push({ point, creation });
  const ctx = (commandId = id()) => ({ actor, commandId, transaction: store });
  return {
    store,
    actor,
    service,
    points,
    ctx,
    projects: () => accepted(service.list(actor, id()), "projectList").projects,
    /** Follows one operation the way a client's listener does, from before its command is sent. */
    async settled(operationId: string) {
      const seen: ProjectCreation[] = [];
      for (let after: number | null = null; ; ) {
        const { creation }: { creation: ProjectCreation } = accepted(
          await service.read(actor, id(), {
            operationId: v.parse(CommandIdSchema, operationId),
            after,
            waitMs: 20_000,
          }),
          "projectCreation",
        );
        if (creation.sequence !== after) seen.push(creation);
        if (isSettledProjectCreation(creation.state)) return seen;
        if (creation.sequence === after) throw Error("Operation did not settle in time");
        after = creation.sequence;
      }
    },
    async close() {
      await service.close();
      store.db.close(true);
      locked.close();
    },
  };
}
async function withStore(
  run: (f: Awaited<ReturnType<typeof open>> & { dir: string; state: string }) => Promise<void>,
) {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "kraka-projects-")));
  try {
    const state = join(dir, "state");
    mkdirSync(state, { mode: 0o700 });
    const f = await open(state);
    try {
      await run({ ...f, dir, state });
    } finally {
      await f.close();
    }
  } finally {
    await removeFixtureState(dir);
  }
}
/** A bare local remote with two commits and files whose bytes a careless checkout would change. */
function seedRemote(dir: string) {
  const work = join(dir, "seed");
  git(dir, "init", "-q", "-b", "main", work);
  git(work, "config", "core.autocrlf", "false");
  writeFileSync(join(work, ".gitattributes"), "* -text\n");
  writeFileSync(join(work, "readme.md"), "first line\r\nsecond line");
  git(work, "add", ".");
  git(work, "commit", "-q", "-m", "first");
  mkdirSync(join(work, "src"));
  writeFileSync(join(work, "src", "notes.txt"), "naïve café ☕\n");
  git(work, "add", ".");
  git(work, "commit", "-q", "-m", "second");
  const remote = join(dir, "remote.git");
  git(dir, "clone", "-q", "--bare", work, remote);
  return { remote, head: git(remote, "rev-parse", "HEAD") };
}
const stale = (path: string) =>
  readdirSync(path).filter((name) => name.endsWith(".exit") || name.endsWith(".tmp"));

test(
  "a symlink resolves to the registered project",
  () =>
    withStore(async ({ dir, store, actor, ctx, projects }) => {
      const real = join(dir, "checkout");
      mkdirSync(real);
      const register = (realPath: string) =>
        accepted(
          registerProject({ ...ctx(), environmentId: actor.environmentId, realPath }),
          "projectRegistered",
        ).project;
      const project = register(real);
      expect(project.root).toMatchObject({ realPath: real, generation: "1", repository: null });
      const alias = join(dir, "alias");
      symlinkSync(real, alias, process.platform === "win32" ? "junction" : "dir");
      expect(register(alias)).toEqual(project);
      expect(projects()).toEqual([project]);
      expect(store.db.query("SELECT count(*) n FROM projects").get()).toEqual({ n: 1 });
    }),
  30000,
);

test(
  "git initialization keeps the root identity and leaves an existing repository alone",
  () =>
    withStore(async ({ dir, service, actor, ctx }) => {
      const plain = join(dir, "plain");
      mkdirSync(plain);
      writeFileSync(join(plain, "kept.txt"), "kept");
      const before = accepted(
        registerProject({ ...ctx(), environmentId: actor.environmentId, realPath: plain }),
        "projectRegistered",
      ).project;
      if (!before.root) throw Error("Missing root");
      expect(before.root.relativeToCheckout).toBeNull();
      const target = {
        projectId: before.id,
        directoryId: before.root.directoryId,
        generation: before.root.generation,
      };
      expect(
        service.initialize(ctx(), {
          ...target,
          generation: v.parse(WorktreeGenerationSchema, "2"),
        }),
      ).toMatchObject({
        kind: "rejected",
        failure: { kind: "invalidState" },
      });
      const command = ctx();
      const first = accepted(service.initialize(command, target), "projectCreation").creation;
      if (first.state.kind !== "completed") throw Error(JSON.stringify(first));
      expect(first).toMatchObject({ operationId: command.commandId, operation: "initialize" });
      expect<unknown>(first.state.project).toEqual({
        ...before,
        version: "2",
        root: { ...before.root, relativeToCheckout: "" },
      });
      expect(realpathSync.native(git(plain, "rev-parse", "--show-toplevel"))).toBe(plain);
      expect(readFileSync(join(plain, "kept.txt"), "utf8")).toBe("kept");
      // The same command returns its first receipt. A new one finds the repository and changes nothing.
      expect(accepted(service.initialize(command, target), "projectCreation").creation).toEqual(
        first,
      );
      git(plain, "checkout", "-q", "-b", "topic");
      const again = accepted(service.initialize(ctx(), target), "projectCreation").creation;
      expect(again.state).toEqual({ kind: "completed", project: first.state.project });
      expect(git(plain, "symbolic-ref", "--short", "HEAD")).toBe("topic");
    }),
  30000,
);

test(
  "starter files keep their exact bytes and every conflict is typed",
  () =>
    withStore(async ({ dir, service, ctx, projects }) => {
      const files = [
        { path: "README.md", text: "# Title\r\nno trailing newline" },
        { path: "src/notes/café.txt", text: "naïve ☕ \u0000 tab\tend\n" },
      ];
      const made = accepted(
        service.create(ctx(), { parentPath: dir, name: "fresh", files }),
        "projectCreation",
      ).creation;
      if (made.state.kind !== "completed") throw Error(JSON.stringify(made));
      const root = join(dir, "fresh");
      expect(made.state.project).toMatchObject({
        source: { kind: "created", name: "fresh" },
        root: { realPath: root, generation: "1" },
      });
      for (const file of files)
        expect(readFileSync(join(root, ...file.path.split("/")))).toEqual(
          Buffer.from(file.text, "utf8"),
        );
      expect(projects()).toEqual([made.state.project]);

      const refused = (name: string, starter: typeof files) => {
        const { creation } = accepted(
          service.create(ctx(), { parentPath: dir, name, files: starter }),
          "projectCreation",
        );
        if (creation.state.kind !== "failed") throw Error(JSON.stringify(creation));
        return creation.state;
      };
      const one = (path: string) => [{ path, text: "x" }];
      expect(refused("a", [...one("same.txt"), ...one("SAME.txt")])).toEqual({
        kind: "failed",
        stage: "validating",
        reason: "duplicatePath",
        path: "SAME.txt",
      });
      expect(refused("b", [...one("dir"), ...one("dir/inner.txt")]).reason).toBe("duplicatePath");
      for (const path of ["/etc/passwd", "C:\\boot.ini", "c:relative"])
        expect(refused("c", one(path))).toMatchObject({ reason: "absolutePath", path });
      for (const path of [
        "../up.txt",
        "a/../../up.txt",
        "a//b",
        "./a",
        "a\\b",
        ".git/hooks/pre-commit",
      ])
        expect(refused("d", one(path))).toMatchObject({ reason: "traversal", path });
      expect(refused("bad/name", one("a.txt")).reason).toBe("invalidName");
      expect(refused("..", one("a.txt")).reason).toBe("invalidName");
      // Nothing above reached the disk.
      for (const name of ["a", "b", "c", "d"]) expect(existsSync(join(dir, name))).toBe(false);

      // An existing target is refused before the other file is written.
      const occupied = join(dir, "occupied");
      mkdirSync(join(occupied, "docs"), { recursive: true });
      writeFileSync(join(occupied, "docs", "guide.md"), "mine");
      expect(refused("occupied", [...one("new.txt"), ...one("docs/guide.md")])).toEqual({
        kind: "failed",
        stage: "validating",
        reason: "existingFile",
        path: "docs/guide.md",
      });
      expect(readFileSync(join(occupied, "docs", "guide.md"), "utf8")).toBe("mine");
      expect(existsSync(join(occupied, "new.txt"))).toBe(false);
      // A registered root is not created a second time.
      expect(refused("fresh", one("other.txt")).reason).toBe("destinationOccupied");
      expect(projects()).toHaveLength(1);

      expect(classifyStarterFiles([{ path: "a/b.txt", text: "" }])).toEqual({
        kind: "ok",
        files: [{ path: "a/b.txt", segments: ["a", "b.txt"], text: "" }],
      });
    }),
  30000,
);

test("clone progress lines become typed progress", () => {
  expect(cloneProgress("Receiving objects:  45% (9/20), 1.20 MiB | 2.00 MiB/s")).toEqual({
    phase: "Receiving objects",
    percent: 45,
    completed: 9,
    total: 20,
  });
  expect(cloneProgress("remote: Enumerating objects: 12, done.")).toEqual({
    phase: "Enumerating objects",
    percent: null,
    completed: 12,
    total: null,
  });
  expect(cloneProgress("Cloning into '/somewhere/else'...")).toBeNull();
  expect(cloneProgress("fatal: repository not found")).toBeNull();
}, 30000);

test(
  "a clone reports progress and registers only the verified checkout",
  () =>
    withStore(async ({ dir, state, service, ctx, settled, projects, points }) => {
      const { remote, head } = seedRemote(dir);
      const destination = join(dir, "cloned");
      const command = ctx();
      const listening = settled(command.commandId);
      const queued = accepted(
        service.clone(command, { source: "file://" + remote, destination }),
        "projectCreation",
      ).creation;
      expect(queued).toEqual({
        operationId: command.commandId,
        operation: "clone",
        sequence: 0,
        state: { kind: "queued" },
      });
      const records = await listening;
      const last = records.at(-1);
      if (last?.state.kind !== "completed") throw Error(JSON.stringify(records));
      // A listener may miss a record that was replaced before it asked again, never the order.
      expect(records[0]).toEqual(queued);
      expect(
        records.every((r, index) => index === 0 || r.sequence > records[index - 1]!.sequence),
      ).toBe(true);
      expect(records.some((r) => r.state.kind === "started" && r.state.progress)).toBe(true);
      const project = last.state.project;
      expect(project).toMatchObject({
        source: { kind: "clone", remote },
        root: { realPath: destination, generation: "1", relativeToCheckout: "" },
      });
      expect(git(destination, "rev-parse", "HEAD")).toBe(head);
      expect(readFileSync(join(destination, "readme.md"), "utf8")).toBe(
        "first line\r\nsecond line",
      );
      expect(projects()).toEqual([project]);
      expect(points.items.map((p) => p.point).filter((p) => p !== "progress")).toEqual([
        "childStarted",
        "groupExited",
        "registered",
      ]);
      expect(stale(join(state, "project-clones"))).toEqual([]);

      const failure = async (source: string, target: string) => {
        const next = ctx();
        accepted(service.clone(next, { source, destination: target }), "projectCreation");
        const state = (await settled(next.commandId)).at(-1)?.state;
        if (state?.kind !== "failed") throw Error(JSON.stringify(state));
        return state;
      };
      // An occupied destination keeps its bytes. A registered checkout is occupied too.
      const occupied = join(dir, "occupied");
      mkdirSync(occupied);
      writeFileSync(join(occupied, "mine.txt"), "mine");
      expect(await failure(remote, occupied)).toEqual({
        kind: "failed",
        stage: "validating",
        reason: "destinationOccupied",
      });
      expect(readdirSync(occupied)).toEqual(["mine.txt"]);
      expect(readFileSync(join(occupied, "mine.txt"), "utf8")).toBe("mine");
      expect((await failure(remote, destination)).reason).toBe("destinationOccupied");
      expect((await failure(join(dir, "missing.git"), join(dir, "x"))).reason).toBe(
        "sourceUnavailable",
      );
      expect((await failure("https://example.invalid/r.git", join(dir, "x"))).reason).toBe(
        "sourceUnavailable",
      );
      expect((await failure(remote, join(dir, "no", "parent"))).reason).toBe("parentUnavailable");
      expect(existsSync(join(dir, "x"))).toBe(false);
      expect(projects()).toEqual([project]);
    }),
  60000,
);

test(
  "a canceled clone never registers a checkout",
  () =>
    withStore(async ({ dir, service, actor, ctx, settled, projects, points, store }) => {
      const relay = await startRelayController(dir);
      try {
        const { remote, head } = seedRemote(dir);
        service.cloneOptions = relay.options;
        const destination = join(dir, "cancelled");
        const command = ctx();
        const listening = settled(command.commandId);
        accepted(service.clone(command, { source: remote, destination }), "projectCreation");
        const [barrier] = await Promise.all([
          relay.blocked(),
          points.until((p) => p.point === "childStarted", 0, 30_000),
        ]);
        const target = { operationId: command.commandId };
        // Another principal cannot stop it, nor see that it exists.
        const stranger = { ...actor, id: v.parse(PrincipalIdSchema, "stranger") };
        expect(
          service.cancel({ actor: stranger, commandId: id(), transaction: store }, target),
        ).toMatchObject({ kind: "rejected", failure: { kind: "notFound" } });
        expect(
          await service.read(stranger, id(), { ...target, after: null, waitMs: 0 }),
        ).toMatchObject({ kind: "rejected", failure: { kind: "notFound" } });
        const cancel = ctx();
        const answer = accepted(service.cancel(cancel, target), "projectCreation").creation;
        expect(answer.state.kind).toBe("started");
        expect(points.items.at(-1)?.point).toBe("cancelAccepted");
        barrier.release();
        const records = await listening;
        expect(records.at(-1)?.state).toEqual({ kind: "cancelled", stage: "cloning" });
        expect(points.items.map((p) => p.point)).toContain("groupExited");
        expect(points.items.map((p) => p.point)).not.toContain("registered");
        expect(accepted(service.cancel(cancel, target), "projectCreation").creation).toEqual(
          answer,
        );
        // Bytes left in the destination are not a project.
        mkdirSync(destination, { recursive: true });
        writeFileSync(join(destination, "leftover.txt"), "partial");
        expect(projects()).toEqual([]);
        expect(store.db.query("SELECT count(*) n FROM projects").get()).toEqual({ n: 0 });
        const blockedByLeftover = ctx();
        accepted(
          service.clone(blockedByLeftover, { source: remote, destination }),
          "projectCreation",
        );
        expect((await settled(blockedByLeftover.commandId)).at(-1)?.state).toMatchObject({
          kind: "failed",
          reason: "destinationOccupied",
        });
        expect(readFileSync(join(destination, "leftover.txt"), "utf8")).toBe("partial");
        // Once the foreign bytes are gone the same destination takes a complete clone.
        rmSync(join(destination, "leftover.txt"));
        const retry = ctx();
        const following = settled(retry.commandId);
        accepted(service.clone(retry, { source: remote, destination }), "projectCreation");
        (await relay.blocked()).release();
        const done = (await following).at(-1)?.state;
        if (done?.kind !== "completed") throw Error(JSON.stringify(done));
        expect(git(destination, "rev-parse", "HEAD")).toBe(head);
        expect(projects()).toEqual([done.project]);
      } finally {
        await relay.close();
      }
    }),
  90000,
);

/**
 * Runs one clone under an owner that is killed, and returns once that owner has exited.
 * Mid-transfer, the owner is killed only after two signals: it has published progress, and the
 * relay holds the pack. That barrier is taken here and never released, so the next clone in the
 * test receives its own.
 */
async function crash(
  options: { state: string; source: string; destination: string; cloneOptions: string[] },
  at: "childStarted" | { transfer: Awaited<ReturnType<typeof startRelayController>> },
) {
  const operationId = id();
  const owner = Bun.spawn(
    [
      process.execPath,
      join(testing, "project-clone-crash.ts"),
      JSON.stringify({
        ...options,
        operationId,
        helper,
        at: at === "childStarted" ? at : "transfer",
      }),
    ],
    { stdin: "pipe", stdout: "pipe", stderr: "pipe" },
  );
  const errors = new Response(owner.stderr).text();
  const reader = owner.stdout.getReader();
  try {
    if (at !== "childStarted") {
      const published = reader.read().then(async (first) => {
        if (first.done) throw Error("Owner exited before publishing progress: " + (await errors));
      });
      await within(
        Promise.all([published, at.transfer.blocked()]),
        30_000,
        "Published progress and a held pack",
      );
    }
    await owner.stdin.end();
    await within(owner.exited, 30_000, "Crashing clone owner exit");
  } finally {
    if (owner.exitCode === null && owner.signalCode === null) owner.kill("SIGKILL");
    await owner.exited;
    await reader.cancel().catch(() => {});
  }
  if (owner.signalCode !== "SIGKILL" && owner.exitCode !== 137 && owner.exitCode !== 1)
    throw Error(`Owner did not crash: ${await errors}`);
  await errors;
  return operationId;
}
test("an interrupted clone is reconciled after restart and never becomes a project", async () => {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "kraka-projects-")));
  const relay = await startRelayController(dir);
  try {
    const state = join(dir, "state");
    mkdirSync(state, { mode: 0o700 });
    const { remote, head } = seedRemote(dir);
    const destination = join(dir, "interrupted");
    // The owner dies after committing the helper's identity and before Git may write.
    const operationId = await crash(
      { state, source: remote, destination, cloneOptions: relay.options },
      "childStarted",
    );
    const f = await open(state);
    try {
      const unfinished = () =>
        f.store.db.query("SELECT count(*) n FROM project_creations WHERE unfinished=1").get();
      expect(unfinished()).toEqual({ n: 1 });
      f.service.recover();
      const records = await f.settled(operationId);
      expect(records.at(-1)?.state).toEqual({
        kind: "failed",
        stage: "cloning",
        reason: "interrupted",
      });
      expect(unfinished()).toEqual({ n: 0 });
      expect(f.projects()).toEqual([]);
      expect(readdirSync(destination)).toEqual([]);
      // The directory this operation made is taken up by the next clone.
      f.service.cloneOptions = relay.options;
      const retry = f.ctx();
      const following = f.settled(retry.commandId);
      accepted(f.service.clone(retry, { source: remote, destination }), "projectCreation");
      (await relay.blocked()).release();
      const done = (await following).at(-1)?.state;
      if (done?.kind !== "completed") throw Error(JSON.stringify(done));
      expect(git(destination, "rev-parse", "HEAD")).toBe(head);
      expect(f.projects()).toEqual([done.project]);
    } finally {
      await f.close();
    }
  } finally {
    await relay.close();
    await removeFixtureState(dir);
  }
}, 90000);

test.skipIf(process.platform === "win32")(
  "a partial clone left by a killed process group is reused only after its identity is reconciled",
  async () => {
    const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "kraka-projects-")));
    const relay = await startRelayController(dir);
    try {
      const state = join(dir, "state");
      mkdirSync(state, { mode: 0o700 });
      const { remote, head } = seedRemote(dir);
      const destination = join(dir, "partial");
      // Git is mid-transfer when its whole group and then the owner are killed. Nothing cleans up.
      const operationId = await crash(
        { state, source: remote, destination, cloneOptions: relay.options },
        { transfer: relay },
      );
      expect(readdirSync(destination)).toEqual([".git"]);
      const f = await open(state);
      try {
        // Before reconciliation the operation still owns the destination.
        const early = f.ctx();
        accepted(f.service.clone(early, { source: remote, destination }), "projectCreation");
        expect((await f.settled(early.commandId)).at(-1)?.state).toMatchObject({
          kind: "failed",
          reason: "destinationOccupied",
        });
        f.service.recover();
        expect((await f.settled(operationId)).at(-1)?.state).toEqual({
          kind: "failed",
          stage: "cloning",
          reason: "interrupted",
        });
        expect(f.projects()).toEqual([]);
        expect(readdirSync(destination)).toEqual([".git"]);
        f.service.cloneOptions = relay.options;
        const retry = f.ctx();
        const following = f.settled(retry.commandId);
        accepted(f.service.clone(retry, { source: remote, destination }), "projectCreation");
        (await relay.blocked()).release();
        const done = (await following).at(-1)?.state;
        if (done?.kind !== "completed") throw Error(JSON.stringify(done));
        expect(git(destination, "rev-parse", "HEAD")).toBe(head);
        expect(f.projects()).toEqual([done.project]);
      } finally {
        await f.close();
      }
    } finally {
      await relay.close();
      await removeFixtureState(dir);
    }
  },
  90000,
);

test(
  "projectless threads receive separate directories",
  () =>
    withStore(async ({ dir, state, store, service, actor, ctx, projects }) => {
      const registered = accepted(
        registerProject({ ...ctx(), environmentId: actor.environmentId, realPath: dir }),
        "projectRegistered",
      ).project;
      const scratch = accepted(service.scratch(ctx()), "projectRegistered").project;
      expect<unknown>(scratch).toEqual({
        id: scratch.id,
        environmentId: actor.environmentId,
        version: "1",
        source: { kind: "scratch" },
      });
      expect(accepted(service.scratch(ctx()), "projectRegistered").project).toEqual(scratch);
      const start = () => {
        const started = accepted(
          acceptFirstInput({
            verifiedActor: actor,
            commandId: id(),
            transaction: store,
            threadStart: v.parse(REQUEST_METHODS.startThread.schema.entries.payload, {
              projectId: scratch.id,
              worktreeId: null,
              content: { text: "hello", references: [], attachments: [] },
            }),
          }),
          "threadStarted",
        );
        const thread = readThread(store.db, started.threadId);
        if (!thread) throw Error("Missing thread");
        // A temporary directory needs no preparation, so the first input is not held for one.
        expect(readRound(store.db, started.roundId)?.attempt.phase).toEqual({
          kind: "filed",
          gate: "eligible",
        });
        return thread;
      };
      const a = start(),
        b = start();
      const pathA = threadDirectory(store, a),
        pathB = threadDirectory(store, b);
      if (!pathA || !pathB) throw Error("Scratch directory unavailable");
      expect(pathA).not.toBe(pathB);
      for (const [thread, path] of [
        [a, pathA],
        [b, pathB],
      ] as const) {
        expect(thread).toMatchObject({
          projectId: scratch.id,
          worktreeId: null,
          directory: { kind: "temporary", generation: "1", ownerThreadId: thread.id },
        });
        expect(path).toBe(join(state, "scratch", thread.id));
        expect(readdirSync(path)).toEqual([]);
        writeFileSync(join(path, "marker.txt"), thread.id);
      }
      expect(readFileSync(join(pathA, "marker.txt"), "utf8")).toBe(a.id);
      expect(readFileSync(join(pathB, "marker.txt"), "utf8")).toBe(b.id);
      // A thread cannot resolve through another thread's binding, or through the project root.
      expect(threadDirectory(store, { ...a, directory: b.directory })).toBeNull();
      expect(threadDirectory(store, { ...b, id: a.id })).toBeNull();
      // Scratch offers no isolated worktree, and the registered project is unchanged beside it.
      expect(
        acceptFirstInput({
          verifiedActor: actor,
          commandId: id(),
          transaction: store,
          threadStart: v.parse(REQUEST_METHODS.startThread.schema.entries.payload, {
            projectId: scratch.id,
            worktreeId: crypto.randomUUID(),
            content: { text: "hello", references: [], attachments: [] },
          }),
        }),
      ).toMatchObject({ kind: "rejected", failure: { kind: "notFound" } });
      expect(projects()).toEqual([registered, scratch]);

      // Cleanup keeps a directory that holds a file and removes an empty one.
      expect(releaseScratch(store.db, a.id)).toBe("kept");
      rmSync(join(pathA, "marker.txt"));
      expect(releaseScratch(store.db, a.id)).toBe("removed");
      expect(existsSync(pathA)).toBe(false);
      expect(threadDirectory(store, a)).toBeNull();
      expect(threadDirectory(store, b)).toBe(pathB);
      // The next message gets an empty directory in a new generation. The old binding stays dead.
      const changed: string[] = [];
      expect<unknown>(
        restoreScratch(store.db, a.id, (thread) => changed.push(thread.version)),
      ).toEqual({
        generation: "2",
        oldFiles: "notRestored",
      });
      const restored = readThread(store.db, a.id);
      if (!restored) throw Error("Missing restored thread");
      expect(restored).toMatchObject({ version: "2", directory: { generation: "2" } });
      expect(changed).toEqual(["2"]);
      expect(threadDirectory(store, restored)).toBe(pathA);
      expect(readdirSync(pathA)).toEqual([]);
      expect(threadDirectory(store, a)).toBeNull();
      expect(restoreScratch(store.db, a.id, () => {})).toBeNull();
      expect(readFileSync(join(pathB, "marker.txt"), "utf8")).toBe(b.id);
    }),
  30000,
);

test("the project list holds the projects its reader may view, and is empty rather than refused", async () => {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "kraka-project-list-")));
  try {
    const state = join(dir, "state");
    mkdirSync(state, { mode: 0o700 });
    const locked = await openWriter(
      state,
      v.parse(HostInstanceIdSchema, crypto.randomUUID()),
      performance.now() + 5000,
    );
    if (locked.kind !== "writer") throw Error(locked.kind);
    const store = openStore(locked.lease);
    const service = store.services.projects;
    try {
      const environmentId = locked.lease.environmentId;
      const owner = {
        environmentId,
        id: v.parse(PrincipalIdSchema, "owner"),
        allows: () => true,
      };
      const register = (name: string) => {
        const realPath = join(dir, name);
        mkdirSync(realPath);
        const receipt = registerProject({
          actor: owner,
          commandId: id(),
          transaction: store,
          environmentId,
          realPath,
        });
        if (receipt.kind !== "accepted" || receipt.result.kind !== "projectRegistered")
          throw Error("Project registration failed");
        return receipt.result.project;
      };
      const A = register("A"),
        B = register("B");
      /** A device whose grants cover the listed projects and nothing at the environment. */
      const pairedOn = (...projects: ProjectId[]) => ({
        environmentId,
        id: v.parse(PrincipalIdSchema, "device"),
        allows: (permission: PermissionItem, target: AuthorizationTarget) =>
          permission === "thread.view" &&
          target.kind === "project" &&
          projects.includes(target.projectId),
      });
      const listed = (actor: Parameters<typeof service.list>[0]) => {
        const receipt = service.list(actor, id());
        if (receipt.kind !== "accepted" || receipt.result.kind !== "projectList")
          return receipt.kind === "rejected" ? receipt.failure.kind : receipt.kind;
        return receipt.result.projects.map((project) => project.id);
      };
      expect(listed(owner)).toEqual([A.id, B.id]);
      // Pairing on A grants nothing at the environment. The list is A alone, without a trace of B.
      expect(listed(pairedOn(A.id))).toEqual([A.id]);
      expect(listed(pairedOn(B.id))).toEqual([B.id]);
      expect(listed(pairedOn(A.id, B.id))).toEqual([A.id, B.id]);
      // No visible project is an empty list, the same answer as an environment without projects.
      expect(listed(pairedOn())).toEqual([]);
      // Another right on a project is not the right to see it listed.
      expect(
        listed({
          ...pairedOn(),
          allows: (permission) => permission === "workspace.change",
        }),
      ).toEqual([]);
      // A caller of another environment still learns nothing here.
      expect(
        listed({ ...owner, environmentId: v.parse(EnvironmentIdSchema, "another-environment") }),
      ).toBe("notFound");
    } finally {
      await service.close();
      store.db.close(true);
      locked.close();
    }
  } finally {
    await removeFixtureState(dir);
  }
}, 60000);

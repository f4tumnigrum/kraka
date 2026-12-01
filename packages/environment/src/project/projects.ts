import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as v from "valibot";
import {
  isSettledProjectCreation,
  ProcessIdentitySchema,
  ProjectCreationSchema,
  ProjectSchema,
  REQUEST_METHODS,
  type CommandId,
  type CommandReceipt,
  type ProjectCreation,
  type ProjectCreationFailure,
  type ProjectCreationProgress,
  type ProjectCreationStage,
  type ProjectCreationState,
  type RequestResult,
  type SignedRequest,
  type StarterFile,
} from "@kraka/protocol";
import {
  recordCommand,
  reject,
  type FirstSendContext,
  type LocalActor,
} from "../store/command-receipts";
import { readProject, type FirstSendStore } from "../store/first-send-store";
import { gitEnvironment, runGit, revParseLines } from "../git/git-process";
import { nextVersion } from "../thread/input-store";
import { privateHooks } from "../git/private-git";
import { cloneExitSchema } from "./project-clone-worker";
import { physicalDirectory, projectRoot } from "./project-directory";
import { installProject, scratchProject } from "./project-registration";
import { removeTree } from "../store/remove-tree";
import { worktreeWorkerCommand, writerStart } from "../worktree/worktree-worker";

type Payload<M extends SignedRequest["method"]> = Extract<SignedRequest, { method: M }>["payload"];
export type ProjectCreationPoint =
  | "childStarted"
  | "progress"
  | "cancelAccepted"
  | "groupExited"
  | "registered";
/** Private witness for tests. Each point reports the record committed at that moment. */
export type ProjectCreationHook = (point: ProjectCreationPoint, creation: ProjectCreation) => void;

export const projectCreationTables = `
CREATE TABLE IF NOT EXISTS project_creations(id TEXT PRIMARY KEY,actor TEXT NOT NULL,target TEXT,unfinished INTEGER NOT NULL,data TEXT NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS unfinished_project_creation ON project_creations(target) WHERE unfinished=1;
CREATE INDEX IF NOT EXISTS project_creation_target ON project_creations(target);
`;
const physical = v.strictObject({ realPath: v.string(), identity: v.string() });
const rowSchema = v.strictObject({
  actor: v.string(),
  creation: ProjectCreationSchema,
  clone: v.nullable(
    v.strictObject({
      /** The canonical real path of the local remote, and the file URL handed to Git for it. */
      source: v.string(),
      url: v.string(),
      target: v.string(),
      parent: physical,
      /** The destination as this operation prepared it. Only `created` directories are ever reused. */
      disk: v.nullable(physical),
      created: v.boolean(),
      child: v.nullable(ProcessIdentitySchema),
      token: v.nullable(v.string()),
      cancelRequested: v.boolean(),
    }),
  ),
});
type Row = v.InferOutput<typeof rowSchema>;
type Clone = NonNullable<Row["clone"]>;
const cloneSeconds = 3600;
const progressIntervalMs = 200;

function present(path: string) {
  try {
    lstatSync(path);
    return true;
  } catch (e) {
    if (e instanceof Error && "code" in e && e.code === "ENOENT") return false;
    throw e;
  }
}
function unchanged(directory: v.InferOutput<typeof physical>) {
  return Bun.deepEquals(physicalDirectory(directory.realPath), directory);
}
/** Git prints `<phase>: <percent>% (<done>/<total>)` or `<phase>: <count>`, optionally relayed from the remote. */
export function cloneProgress(text: string): ProjectCreationProgress | null {
  const m = /^(?:remote: )?([A-Za-z][A-Za-z ]*?):\s+(?:(\d+)% \((\d+)\/(\d+)\)|(\d+)\b)/.exec(text);
  if (!m?.[1]) return null;
  return m[2] !== undefined
    ? {
        phase: m[1],
        percent: Math.min(100, Number(m[2])),
        completed: Number(m[3]),
        total: Number(m[4]),
      }
    : { phase: m[1], percent: null, completed: Number(m[5]), total: null };
}
type StarterRefusal = {
  reason: Extract<ProjectCreationFailure, "absolutePath" | "traversal" | "duplicatePath">;
  path: string;
};
/**
 * Classifies starter paths before anything touches the disk. A path names one file below the
 * project with `/` separators. Names are compared without case, since the host may not keep it.
 */
export function classifyStarterFiles(
  files: readonly StarterFile[],
): { kind: "ok"; files: { path: string; segments: string[]; text: string }[] } | StarterRefusal {
  const taken = new Set<string>(),
    directories = new Set<string>();
  const accepted = [];
  for (const { path, text } of files) {
    if (/^(?:[\\/]|[A-Za-z]:)/.test(path)) return { reason: "absolutePath", path };
    const segments = path.split("/");
    if (
      path.includes("\\") ||
      path.includes("\0") ||
      segments.some((s) => s === "" || s === "." || s === ".." || s.toLowerCase() === ".git")
    )
      return { reason: "traversal", path };
    const names = segments.map((s) => s.toLowerCase());
    const key = names.join("/");
    if (taken.has(key) || directories.has(key)) return { reason: "duplicatePath", path };
    for (let depth = 1; depth < names.length; depth++) {
      const ancestor = names.slice(0, depth).join("/");
      if (taken.has(ancestor)) return { reason: "duplicatePath", path };
      directories.add(ancestor);
    }
    taken.add(key);
    accepted.push({ path, segments, text });
  }
  return { kind: "ok", files: accepted };
}
function validName(name: string) {
  return (
    name !== "." &&
    name !== ".." &&
    name === name.trim() &&
    !name.endsWith(".") &&
    /^[^\\/\0:*?"<>|]+$/.test(name)
  );
}
/** A local path or file URL that names a Git repository on this host, as its real path. */
function localRepository(source: string) {
  let path = source;
  if (/^file:/i.test(source)) {
    try {
      path = fileURLToPath(new URL(source));
    } catch {
      return null;
    }
  }
  if (!isAbsolute(path)) return null;
  const directory = physicalDirectory(path);
  return directory && runGit(directory.realPath, ["rev-parse", "--git-dir"]).exitCode === 0
    ? directory
    : null;
}

/**
 * Reads a child's pipe as text until it ends or the child has exited. A process the child started
 * can inherit the pipe and hold it open, and must not be able to keep its owner waiting.
 */
async function untilExit(
  stream: ReadableStream<Uint8Array>,
  exited: Promise<unknown>,
  receive: (text: string) => void,
) {
  const reader = stream.getReader(),
    decoder = new TextDecoder();
  const gone = exited.then(
    () => null,
    () => null,
  );
  try {
    for (;;) {
      const next = await Promise.race([reader.read(), gone]);
      if (!next || next.done) return;
      receive(decoder.decode(next.value, { stream: true }));
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
}

export class ProjectCreations {
  hook: ProjectCreationHook | undefined;
  /** Test seams: the command that starts the clone helper, and extra `git clone` options. */
  helper: string[] | undefined;
  cloneOptions: string[] = [];
  private readonly live = new Map<string, Row>();
  private readonly active = new Map<string, Promise<void>>();
  private readonly helpers = new Map<string, { cancel(): void; release(): void }>();
  private readonly waiters = new Map<string, Set<() => void>>();
  private closing: Promise<void> | undefined;
  constructor(private readonly store: FirstSendStore) {}
  private get target() {
    return { kind: "environment" as const, environmentId: this.store.writer.environmentId };
  }
  private get exits() {
    return join(this.store.writer.stateDirectory, "project-clones");
  }
  private load(id: string): Row | null {
    const live = this.live.get(id);
    if (live) return live;
    const row = this.store.db
      .query<{ data: string }, [string]>("SELECT data FROM project_creations WHERE id=?")
      .get(id);
    return row ? v.parse(rowSchema, JSON.parse(row.data)) : null;
  }
  private save(row: Row) {
    this.store.db.run(
      "INSERT INTO project_creations VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data,unfinished=excluded.unfinished",
      [
        row.creation.operationId,
        row.actor,
        row.clone?.target ?? null,
        Number(!isSettledProjectCreation(row.creation.state)),
        JSON.stringify(row),
      ],
    );
  }
  private wake(id: string) {
    for (const wake of [...(this.waiters.get(id) ?? [])]) wake();
  }
  private publish(row: Row, state: ProjectCreationState, point?: ProjectCreationPoint) {
    row.creation = { ...row.creation, sequence: row.creation.sequence + 1, state };
    this.save(row);
    this.wake(row.creation.operationId);
    if (point) this.hook?.(point, row.creation);
  }
  /** Sync operations commit their only record inside the command's receipt transaction. */
  private record(
    ctx: FirstSendContext,
    operation: ProjectCreation["operation"],
    state: ProjectCreationState,
    clone: Row["clone"] = null,
  ): RequestResult {
    const row: Row = {
      actor: ctx.actor.id,
      creation: { operationId: ctx.commandId, operation, sequence: 0, state },
      clone,
    };
    this.save(row);
    this.wake(ctx.commandId);
    return { kind: "projectCreation", creation: row.creation };
  }
  private registered(path: string) {
    return !!this.store.db
      .query("SELECT 1 FROM projects WHERE environment=? AND path=?")
      .get(this.store.writer.environmentId, path);
  }

  /** The environment's single Scratch project. Starting a thread in it allocates that thread's own directory. */
  scratch(ctx: FirstSendContext) {
    return recordCommand(ctx, REQUEST_METHODS.openScratchProject, {}, this.target, () => ({
      kind: "projectRegistered",
      project: scratchProject(this.store.db, this.store.writer),
    }));
  }
  /**
   * The projects this reader may view, by a grant on the project or one it inherits. Pairing on a
   * project grants nothing at the environment, so no environment right is asked for. A reader
   * without any visible project gets an empty list, the same answer as an empty environment.
   */
  list(actor: LocalActor, commandId: CommandId): CommandReceipt {
    if (actor.environmentId !== this.store.writer.environmentId)
      return reject(commandId, "notFound");
    const projects = this.store.db
      .query<{ data: string }, [string]>(
        "SELECT data FROM projects WHERE environment=? ORDER BY rowid",
      )
      .all(this.store.writer.environmentId)
      .map((row) => v.parse(ProjectSchema, JSON.parse(row.data)))
      .filter((p) => actor.allows("thread.view", { kind: "project", projectId: p.id }));
    return { kind: "accepted", commandId, result: { kind: "projectList", projects } };
  }

  /** Runs `git init` only where no repository contains the root. An existing repository is left as it is. */
  initialize(ctx: FirstSendContext, p: Payload<"project.initialize">) {
    return recordCommand(ctx, REQUEST_METHODS.initializeProject, p, this.target, () => {
      const { db, writer } = this.store;
      if (this.load(ctx.commandId)) return reject(ctx.commandId, "idConflict");
      const project = readProject(db, p.projectId);
      const path = project?.root ? this.store.projectDirectory(project.id) : null;
      if (!project?.root || !path || project.environmentId !== writer.environmentId)
        return reject(ctx.commandId, "notFound");
      if (
        project.root.directoryId !== p.directoryId ||
        project.root.generation !== p.generation ||
        project.root.realPath !== path
      )
        return reject(ctx.commandId, "invalidState");
      const fail = (stage: ProjectCreationStage, reason: ProjectCreationFailure) =>
        this.record(ctx, "initialize", { kind: "failed", stage, reason });
      if (runGit(path, ["rev-parse", "--git-dir"]).exitCode === 0)
        return this.record(ctx, "initialize", { kind: "completed", project });
      if (runGit(path, ["init"]).exitCode !== 0) return fail("writing", "gitFailed");
      const top = runGit(path, ["rev-parse", "--show-toplevel"]);
      const checkout =
        top.exitCode === 0 ? physicalDirectory(revParseLines(top.stdout)[0] ?? "") : null;
      if (checkout?.realPath !== path || this.store.projectDirectory(project.id) !== path)
        return fail("verifying", "verificationFailed");
      // The root keeps its directory identity. Only what Git now reports about it changes.
      const { repository, origin, relativeToCheckout } = projectRoot(path);
      const next = v.parse(ProjectSchema, {
        ...project,
        root: { ...project.root, repository, origin, relativeToCheckout },
        version: nextVersion(project.version),
      });
      db.run("UPDATE projects SET data=? WHERE id=?", [JSON.stringify(next), project.id]);
      return this.record(ctx, "initialize", { kind: "completed", project: next });
    });
  }

  /** Creates `<parent>/<name>` with the starter files and registers it, or refuses before writing anything. */
  create(ctx: FirstSendContext, p: Payload<"project.create">) {
    return recordCommand(ctx, REQUEST_METHODS.createProject, p, this.target, () => {
      if (this.load(ctx.commandId)) return reject(ctx.commandId, "idConflict");
      const fail = (
        stage: ProjectCreationStage,
        reason: ProjectCreationFailure,
        path?: string,
      ): RequestResult =>
        this.record(ctx, "create", { kind: "failed", stage, reason, ...(path && { path }) });
      if (!validName(p.name)) return fail("validating", "invalidName");
      const starter = classifyStarterFiles(p.files);
      if (!("kind" in starter)) return fail("validating", starter.reason, starter.path);
      // A signed payload is well-formed Unicode, so these are exactly the bytes the client named.
      const files = starter.files.map((f) => ({ ...f, bytes: Buffer.from(f.text, "utf8") }));
      const parent = physicalDirectory(p.parentPath);
      if (!parent) return fail("validating", "parentUnavailable");
      const root = join(parent.realPath, p.name);
      const existing = present(root);
      if (existing) {
        if (physicalDirectory(root)?.realPath !== root || this.registered(root))
          return fail("validating", "destinationOccupied");
        for (const f of files) {
          for (let depth = 1; depth <= f.segments.length; depth++) {
            const path = join(root, ...f.segments.slice(0, depth));
            if (!present(path)) break;
            const stat = lstatSync(path);
            if (stat.isSymbolicLink()) return fail("validating", "traversal", f.path);
            if (depth === f.segments.length || !stat.isDirectory())
              return fail("validating", "existingFile", f.path);
          }
        }
      }
      try {
        if (!existing) mkdirSync(root);
      } catch {
        return fail("writing", "writeFailed");
      }
      for (const f of files) {
        const path = join(root, ...f.segments);
        try {
          mkdirSync(dirname(path), { recursive: true });
          writeFileSync(path, f.bytes, { flag: "wx" });
          if (!readFileSync(path).equals(f.bytes)) return fail("writing", "writeFailed", f.path);
        } catch (e) {
          const taken = e instanceof Error && "code" in e && e.code === "EEXIST";
          return fail("writing", taken ? "existingFile" : "writeFailed", f.path);
        }
      }
      const disk = physicalDirectory(root);
      const installed =
        disk?.realPath === root
          ? installProject(this.store.db, this.store.writer.environmentId, disk, {
              kind: "created",
              name: p.name,
            })
          : null;
      if (installed?.kind !== "created") return fail("registering", "destinationOccupied");
      return this.record(ctx, "create", { kind: "completed", project: installed.project });
    });
  }

  /** Whether a destination can take a clone, and whether that first means removing our own leftover. */
  private destination(target: string) {
    if (!present(target)) return "absent" as const;
    const directory = physicalDirectory(target);
    if (directory?.realPath !== target || this.registered(target)) return "occupied" as const;
    const entries = readdirSync(target);
    if (!entries.length) return "empty" as const;
    if (entries.some((entry) => entry !== ".git")) return "occupied" as const;
    // Only a settled operation with a confirmed-empty process group gives up its own directory.
    const reusable = this.store.db
      .query<{ data: string }, [string]>(
        "SELECT data FROM project_creations WHERE target=? AND unfinished=0",
      )
      .all(target)
      .map((row) => v.parse(rowSchema, JSON.parse(row.data)))
      .some(
        ({ clone, creation: { state } }) =>
          clone?.created &&
          clone.disk?.identity === directory.identity &&
          (state.kind === "cancelled" ||
            (state.kind === "failed" && state.reason !== "ownershipUnconfirmed")),
      );
    return reusable ? ("leftover" as const) : ("occupied" as const);
  }
  clone(ctx: FirstSendContext, p: Payload<"project.clone">) {
    const receipt = recordCommand(ctx, REQUEST_METHODS.cloneProject, p, this.target, () => {
      if (this.load(ctx.commandId)) return reject(ctx.commandId, "idConflict");
      const fail = (reason: ProjectCreationFailure) =>
        this.record(ctx, "clone", { kind: "failed", stage: "validating", reason });
      const source = localRepository(p.source);
      if (!source) return fail("sourceUnavailable");
      const requested = resolve(p.destination);
      const parent = physicalDirectory(dirname(requested));
      if (!parent || requested === dirname(requested)) return fail("parentUnavailable");
      const target = join(parent.realPath, basename(requested));
      const busy = this.store.db
        .query("SELECT 1 FROM project_creations WHERE target=? AND unfinished=1")
        .get(target);
      if (busy || this.destination(target) === "occupied") return fail("destinationOccupied");
      // The operation is durable before any directory is made or Git is started.
      return this.record(
        ctx,
        "clone",
        { kind: "queued" },
        {
          source: source.realPath,
          url: pathToFileURL(source.realPath).href,
          target,
          parent,
          disk: null,
          created: false,
          child: null,
          token: null,
          cancelRequested: false,
        },
      );
    });
    if (receipt.kind === "accepted" && !this.active.has(ctx.commandId) && !this.closing) {
      const row = this.load(ctx.commandId);
      if (row?.clone && row.creation.state.kind === "queued" && !row.clone.token)
        this.track(row, (live, c) => this.run(live, c));
    }
    return receipt;
  }
  /** One object carries an operation while it runs, so a cancel and the clone see the same record. */
  private track(row: Row, work: (row: Row, c: Clone) => Promise<void>) {
    const id = row.creation.operationId;
    this.live.set(id, row);
    const run = Bun.sleep(0)
      .then(() => {
        if (!row.clone) throw Error("Only a clone runs in the background");
        return work(row, row.clone);
      })
      .catch((error) => {
        // An unexpected fault leaves no claim that the destination is ours to reuse.
        if (!isSettledProjectCreation(row.creation.state))
          this.publish(row, {
            kind: "failed",
            stage: "cloning",
            reason: "ownershipUnconfirmed",
          });
        console.error("Project creation failed", error);
      })
      .finally(() => {
        this.live.delete(id);
        this.active.delete(id);
      });
    this.active.set(id, run);
  }
  private async run(live: Row, c: Clone) {
    const fail = (stage: ProjectCreationStage, reason: ProjectCreationFailure) =>
      this.publish(live, { kind: "failed", stage, reason });
    if (c.cancelRequested) return this.publish(live, { kind: "cancelled", stage: "validating" });
    if (this.closing) return fail("validating", "interrupted");
    if (!unchanged(c.parent)) return fail("validating", "parentUnavailable");
    const found = this.destination(c.target);
    if (found === "occupied") return fail("validating", "destinationOccupied");
    // A leftover keeps its directory: only what the earlier clone wrote inside is removed. Deleting
    // and recreating the directory itself can fail on Windows while its removal is still pending.
    if (found === "leftover") await removeTree(join(c.target, ".git"), { retries: 8 });
    else if (found === "absent") mkdirSync(c.target);
    if (found !== "empty") c.created = true;
    const disk = physicalDirectory(c.target);
    if (disk?.realPath !== c.target || readdirSync(c.target).length)
      return fail("validating", "destinationOccupied");
    c.disk = disk;
    c.token = crypto.randomUUID();
    this.save(live);
    const { exit, said } = await this.execute(live, c);
    await this.settle(live, c, exit, said);
  }
  private exit(c: Clone) {
    if (!c.token || !c.child) return null;
    const path = join(this.exits, `${c.token}.exit`);
    if (!existsSync(path)) return null;
    const record = v.parse(cloneExitSchema, JSON.parse(readFileSync(path, "utf8")));
    return record.token === c.token &&
      record.pid === c.child.pid &&
      record.startedAt === c.child.startedAt
      ? record
      : null;
  }
  /** Starts the helper, commits its identity, then lets Git write. Returns after the helper has exited. */
  private async execute(row: Row, c: Clone) {
    const state = this.store.writer.stateDirectory;
    if (!c.token) throw Error("Clone has no permit token");
    mkdirSync(this.exits, { recursive: true, mode: 0o700 });
    const task = {
      kind: "projectClone",
      token: c.token,
      result: join(this.exits, `${c.token}.exit`),
      cwd: c.parent.realPath,
      argv: [
        "git",
        ...(process.platform === "win32" ? ["-c", "core.longpaths=true"] : []),
        "-c",
        privateHooks(state),
        "clone",
        "--progress",
        ...this.cloneOptions,
        "--",
        c.url,
        c.target,
      ],
      seconds: cloneSeconds,
    };
    const entry = this.helper ?? [
      process.execPath,
      ...(Bun.isStandaloneExecutable ? [] : [Bun.main]),
    ];
    const child = Bun.spawn([...entry, worktreeWorkerCommand, JSON.stringify(task)], {
      detached: process.platform !== "win32",
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      env: gitEnvironment(),
    });
    const id = row.creation.operationId;
    // What the helper and Git last said, kept for the log line of a clone that does not complete.
    const said = { helper: "", git: [] as string[] };
    const errors = untilExit(child.stderr, child.exited, (text) => {
      said.helper = (said.helper + text).slice(-2048);
    });
    try {
      let pending = "",
        registered = false,
        published = 0,
        last: ProjectCreationProgress | null = null;
      await untilExit(child.stdout, child.exited, (text) => {
        pending += text;
        const lines = pending.split("\n");
        pending = lines.pop() ?? "";
        for (const line of lines) {
          if (!registered) {
            const identity = v.parse(ProcessIdentitySchema, JSON.parse(line));
            if (identity.pid !== child.pid) throw Error("Wrong clone helper");
            registered = true;
            c.child = identity;
            this.publish(
              row,
              { kind: "started", stage: "cloning", progress: null },
              "childStarted",
            );
            this.helpers.set(id, {
              cancel() {
                child.stdin.write("cancel\n");
                child.stdin.flush();
              },
              release() {
                child.stdin.end();
              },
            });
            // The identity is committed. Only now may Git write.
            child.stdin.write(`${c.token}\n`);
            child.stdin.flush();
            if (c.cancelRequested) this.helpers.get(id)?.cancel();
            if (this.closing) child.stdin.end();
            continue;
          }
          const parsed = v.safeParse(v.object({ progress: v.string() }), JSON.parse(line));
          const progress = parsed.success ? cloneProgress(parsed.output.progress) : null;
          if (parsed.success && !progress)
            said.git = [...said.git, parsed.output.progress.slice(0, 512)].slice(-8);
          if (!progress || Bun.deepEquals(progress, last)) continue;
          const now = performance.now();
          if (
            progress.phase === last?.phase &&
            progress.percent !== 100 &&
            now - published < progressIntervalMs
          )
            continue;
          last = progress;
          published = now;
          this.publish(row, { kind: "started", stage: "cloning", progress }, "progress");
        }
      });
      const code = await child.exited;
      await errors;
      return { exit: this.exit(c), said: { helperExit: code, ...said } };
    } finally {
      this.helpers.delete(id);
      child.stdin.end();
      await child.exited;
      await errors;
    }
  }
  /**
   * No member of the helper's process group may outlive it before the destination is judged.
   * `observedExit` says this process started the helper and has seen it exit.
   */
  private async groupGone(c: Clone, observedExit: boolean) {
    if (!c.child) return true;
    if (process.platform === "win32")
      // The helper's job closes with it and ends every member, so the helper's exit is the proof.
      // A PID we spawned can still be opened for a moment after that exit, with its original
      // start time. Only a helper this process never held is asked for by PID.
      return (
        observedExit || (await writerStart(c.child.pid).catch(() => null)) !== c.child.startedAt
      );
    try {
      process.kill(-c.child.pid, 0);
      return false;
    } catch (e) {
      return e instanceof Error && "code" in e && e.code === "ESRCH";
    }
  }
  private async settle(
    row: Row,
    c: Clone,
    exit: v.InferOutput<typeof cloneExitSchema> | null,
    observed: { helperExit: number; helper: string; git: string[] } | null,
  ) {
    const fail = (stage: ProjectCreationStage, reason: ProjectCreationFailure) => {
      // The typed reason is all a client is told. The host's log keeps what Git and the helper said.
      if (stage === "cloning")
        console.error(
          "Project clone did not complete " +
            JSON.stringify({ operationId: row.creation.operationId, reason, exit, ...observed }),
        );
      this.publish(row, { kind: "failed", stage, reason });
    };
    if (!(await this.groupGone(c, observed !== null)))
      return fail("cloning", "ownershipUnconfirmed");
    this.hook?.("groupExited", row.creation);
    if (c.token) rmSync(join(this.exits, `${c.token}.exit`), { force: true });
    if (c.cancelRequested) return this.publish(row, { kind: "cancelled", stage: "cloning" });
    if (!exit || exit.stopped) return fail("cloning", "interrupted");
    if (exit.code !== 0) return fail("cloning", "gitFailed");
    this.publish(row, { kind: "started", stage: "verifying", progress: null });
    const disk = physicalDirectory(c.target);
    const git = (...args: string[]) => {
      const r = runGit(c.target, args);
      return r.exitCode === 0 ? (revParseLines(r.stdout)[0] ?? "") : null;
    };
    const top = git("rev-parse", "--show-toplevel");
    if (
      !disk ||
      !c.disk ||
      disk.realPath !== c.target ||
      disk.identity !== c.disk.identity ||
      !top ||
      physicalDirectory(top)?.realPath !== c.target ||
      git("config", "--local", "--get", "remote.origin.url") !== c.url ||
      (runGit(c.source, ["rev-parse", "--verify", "HEAD^{commit}"]).exitCode === 0 &&
        git("rev-parse", "--verify", "HEAD^{commit}") === null)
    )
      return fail("verifying", "verificationFailed");
    // The project root, its directory record and the completed operation commit together.
    const registered = this.store.db.transaction(() => {
      if (c.cancelRequested) {
        this.publish(row, { kind: "cancelled", stage: "registering" });
        return false;
      }
      const installed = installProject(this.store.db, this.store.writer.environmentId, disk, {
        kind: "clone",
        remote: c.source,
      });
      if (installed?.kind !== "created") {
        fail("registering", "destinationOccupied");
        return false;
      }
      this.publish(row, { kind: "completed", project: installed.project });
      return true;
    })();
    if (registered) this.hook?.("registered", row.creation);
  }

  cancel(ctx: FirstSendContext, p: Payload<"project.cancelCreation">) {
    const accepted: { row?: Row } = {};
    const receipt = recordCommand(
      ctx,
      REQUEST_METHODS.cancelProjectCreation,
      p,
      this.target,
      () => {
        const row = this.load(p.operationId);
        // Only the principal that started the operation can stop it.
        if (!row || row.actor !== ctx.actor.id) return reject(ctx.commandId, "notFound");
        if (
          row.clone &&
          !row.clone.cancelRequested &&
          !isSettledProjectCreation(row.creation.state)
        ) {
          row.clone.cancelRequested = true;
          this.save(row);
          accepted.row = row;
        }
        return { kind: "projectCreation", creation: row.creation };
      },
    );
    if (accepted.row) {
      this.hook?.("cancelAccepted", accepted.row.creation);
      this.helpers.get(p.operationId)?.cancel();
    }
    return receipt;
  }
  private changed(id: string, ms: number) {
    return new Promise<void>((done) => {
      const set = this.waiters.get(id) ?? new Set();
      this.waiters.set(id, set);
      const wake = () => {
        clearTimeout(timer);
        set.delete(wake);
        if (!set.size) this.waiters.delete(id);
        done();
      };
      const timer = setTimeout(wake, ms);
      set.add(wake);
    });
  }
  /** The committed record, held until it passes `after`, settles, or the wait ends. */
  async read(
    actor: LocalActor,
    commandId: CommandId,
    p: Payload<"project.creation">,
  ): Promise<CommandReceipt> {
    const deadline = performance.now() + p.waitMs;
    for (;;) {
      if (
        actor.environmentId !== this.store.writer.environmentId ||
        !actor.allows("thread.view", this.target)
      )
        return reject(commandId, "notFound");
      const row = this.load(p.operationId);
      if (row && row.actor !== actor.id) return reject(commandId, "notFound");
      const left = deadline - performance.now();
      if (
        row &&
        (p.after === null ||
          row.creation.sequence > p.after ||
          isSettledProjectCreation(row.creation.state) ||
          left <= 0 ||
          this.closing)
      )
        return {
          kind: "accepted",
          commandId,
          result: { kind: "projectCreation", creation: row.creation },
        };
      if (left <= 0 || this.closing) return reject(commandId, "notFound");
      await this.changed(p.operationId, left);
    }
  }

  /** After a restart no helper has an owner. Each unfinished operation is settled from what survived. */
  recover() {
    for (const { id } of this.store.db
      .query<{ id: string }, []>("SELECT id FROM project_creations WHERE unfinished=1")
      .all()) {
      const row = this.active.has(id) ? null : this.load(id);
      if (row) this.track(row, (live, c) => this.resume(live, c));
    }
  }
  private async resume(row: Row, c: Clone) {
    if (!c.child) {
      // Git never received its permit, so nothing was written under this operation.
      return this.publish(
        row,
        c.cancelRequested
          ? { kind: "cancelled", stage: "validating" }
          : { kind: "failed", stage: "validating", reason: "interrupted" },
      );
    }
    const alive = async (child: NonNullable<typeof c.child>) =>
      (await writerStart(child.pid).catch(() => null)) === child.startedAt;
    if (!this.exit(c) && (await alive(c.child))) {
      // The helper stops when its owner's pipe ends. Ask once more in case it has not noticed.
      try {
        process.kill(process.platform === "win32" ? c.child.pid : -c.child.pid, "SIGTERM");
      } catch {
        /* It has exited since the observation. */
      }
      const deadline = performance.now() + 10_000;
      while (!this.exit(c) && (await alive(c.child)) && performance.now() < deadline)
        await Bun.sleep(50);
    }
    // Git's own exit status is the only proof that a clone finished while nobody watched.
    await this.settle(row, c, this.exit(c), null);
  }
  /** Stops every helper and waits for its operation to settle. Waiting reads return what is committed. */
  close() {
    this.closing ??= (async () => {
      for (const helper of this.helpers.values()) helper.release();
      for (const set of [...this.waiters.values()]) for (const wake of [...set]) wake();
      while (this.active.size) await Promise.allSettled([...this.active.values()]);
    })();
    return this.closing;
  }
}

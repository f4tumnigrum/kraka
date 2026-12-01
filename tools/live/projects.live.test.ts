// Live cases 7; required groups ["1.", "2.", "3.", "4.", "5.", "6.", "7."]
// Live shell bash
import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import * as v from "valibot";
import {
  CommandIdSchema,
  GitObjectIdSchema,
  type CommandReceipt,
  type ProjectCreation,
} from "@kraka/protocol";
import {
  managedView,
  openReceiptReader,
  readRound,
  readThread,
  saveManaged,
  transitionWorktree,
} from "@kraka/environment";
import { nativeBrowserSkipReason } from "../fixtures/shared/browser-selection";
import { accepted } from "../fixtures/common/writer-fixture";
import { finishedCapture } from "../fixtures/common/local-owner-client";
import { idle, peer, readClaim } from "../fixtures/worktree/isolated-start";
import { git } from "../fixtures/shared/seed-git";
import {
  blob,
  seedRemote,
  seedRepository,
  startProjectsCase,
  type ProjectsCase,
} from "../fixtures/project/projects-live";
import { withState } from "../fixtures/shared/replay-process";

const skip = await nativeBrowserSkipReason();
if (skip && process.env.CI === "true") throw Error(skip);
if (skip) console.info(skip);
const caseMs = 120_000;

function withCase(run: (f: ProjectsCase) => Promise<void>) {
  return withState(async (dir) => {
    const f = await startProjectsCase(dir);
    try {
      await run(f);
    } finally {
      await f.close();
    }
  });
}
function creation(receipt: CommandReceipt) {
  return accepted(receipt, "projectCreation").creation;
}
function completed(record: ProjectCreation | undefined) {
  if (record?.state.kind !== "completed")
    throw Error("Expected a completed operation: " + JSON.stringify(record));
  return record.state.project;
}
function rooted<T extends { root?: unknown }>(project: T) {
  if (!project.root) throw Error("Project has no root");
  return project as T & { root: NonNullable<T["root"]> };
}
function stored<T>(state: string, read: (db: Database) => T) {
  const db = openReceiptReader(state);
  try {
    return read(db);
  } finally {
    db.close(true);
  }
}
async function start(f: ProjectsCase, projectId: string, worktreeId: string | null = null) {
  const receipt = await f.browser.request("thread.start", {
    projectId,
    worktreeId,
    content: f.daemon.payload.content,
  });
  return accepted(receipt, "threadStarted");
}
/** The branch the browser reads for a thread through that thread's own directory binding. */
async function status(f: ProjectsCase, threadId: string) {
  const binding = stored(f.state, (db) => readThread(db, threadId))?.directory;
  if (!binding) throw Error("Thread has no directory binding");
  const receipt = await f.browser.request("git.readStatus", {
    granularity: "branch",
    target: {
      kind: "thread",
      threadId,
      directoryId: binding.directoryId,
      generation: binding.generation,
    },
  });
  return accepted(receipt, "gitStatus").snapshot;
}

test.skipIf(!!skip)(
  "1. Register and initialize (J-1.1)",
  () =>
    withCase(async (f) => {
      console.log(`${git(f.root, "--version")}; browser ${f.browserVersion}`);
      const selected = join(f.root, "selected");
      mkdirSync(selected);
      writeFileSync(join(selected, "kept.txt"), "kept");
      const project = rooted(
        accepted(
          await f.browser.request("project.register", { realPath: selected }),
          "projectRegistered",
        ).project,
      );
      expect(project).toMatchObject({
        environmentId: f.daemon.instance.environmentId,
        version: "1",
        root: {
          realPath: selected,
          generation: "1",
          repository: null,
          origin: null,
          relativeToCheckout: null,
        },
      });
      const alias = join(f.root, "alias");
      symlinkSync(selected, alias, process.platform === "win32" ? "junction" : "dir");
      expect(
        accepted(
          await f.browser.request("project.register", { realPath: alias }),
          "projectRegistered",
        ).project,
      ).toEqual(project);
      const listed = (await f.projects()).filter((p) => p.root?.realPath === selected);
      expect(listed).toEqual([project]);
      // The project's effective defaults are read independently of its registration.
      const defaults = accepted(
        await f.browser.request("settings.read", {
          field: "worktreeSubmodules",
          target: {
            kind: "project",
            environmentId: project.environmentId,
            projectId: project.id,
          },
          checkout: null,
        }),
        "settingRead",
      ).readback;
      expect(defaults.effective.source.kind).toBe("builtin");

      const initialized = completed(
        creation(
          await f.browser.request("project.initialize", {
            projectId: project.id,
            directoryId: project.root.directoryId,
            generation: project.root.generation,
          }),
        ),
      );
      expect<unknown>(initialized).toEqual({
        ...project,
        version: "2",
        root: { ...project.root, relativeToCheckout: "" },
      });
      expect(realpathSync.native(git(selected, "rev-parse", "--show-toplevel"))).toBe(selected);
      expect(readFileSync(join(selected, "kept.txt"), "utf8")).toBe("kept");
      expect((await f.projects()).filter((p) => p.id === project.id)).toEqual([initialized]);

      // The replay executor is the one selected for this root. It reports where it really ran.
      const turn = await start(f, project.id);
      await f.ended(turn.roundId);
      const started = await Bun.file(join(f.state, `started-${turn.roundId}`)).json();
      expect(started).toMatchObject({
        phase: "working",
        attemptId: turn.attemptId,
        selectedMode: "ask",
        supportedModes: ["ask"],
        enforcement: "adapter",
      });
      expect(await Bun.file(join(f.state, `peer-${turn.deliveryId}`)).json()).toMatchObject({
        cwd: selected,
        attemptId: turn.attemptId,
        deliveryId: turn.deliveryId,
        nativeSessionId: started.nativeSessionId,
      });
    }),
  caseMs,
);

test.skipIf(!!skip)(
  "2. Create and select a checkout (J-2.1)",
  () =>
    withCase(async (f) => {
      const files = [
        { path: "README.md", text: "# Starter\r\nno newline at the end" },
        { path: "src/notes/naïve.txt", text: "café ☕\ttab\n" },
      ];
      const made = rooted(
        completed(
          creation(
            await f.browser.request("project.create", { parentPath: f.root, name: "made", files }),
          ),
        ),
      );
      const root = join(f.root, "made");
      expect(made).toMatchObject({
        source: { kind: "created", name: "made" },
        root: { realPath: root, generation: "1", relativeToCheckout: null },
      });
      for (const file of files)
        expect(readFileSync(join(root, ...file.path.split("/")))).toEqual(
          Buffer.from(file.text, "utf8"),
        );
      const project = rooted(
        completed(
          creation(
            await f.browser.request("project.initialize", {
              projectId: made.id,
              directoryId: made.root.directoryId,
              generation: made.root.generation,
            }),
          ),
        ),
      );
      git(root, "config", "core.autocrlf", "false");
      writeFileSync(join(root, ".gitattributes"), "* -text\n");
      git(root, "add", ".");
      git(root, "commit", "-q", "-m", "seed");
      const seed = git(root, "rev-parse", "HEAD");
      const rootBranch = git(root, "branch", "--show-current");

      const worktreeId = crypto.randomUUID();
      const shared = await start(f, project.id);
      await f.ended(shared.roundId);
      const isolated = await start(f, project.id, worktreeId);
      await f.ended(isolated.roundId);

      // Preparation progressed and the claim was ready in its first generation before the delivery.
      const delivering = f.events.items.findIndex(
        (e) => e.event === "delivering" && e.deliveryId === isolated.deliveryId,
      );
      expect(f.events.items[delivering]).toMatchObject({
        threadId: isolated.threadId,
        claim: { phase: "ready", generation: "1" },
      });
      const prepared = f.events.items
        .slice(0, delivering)
        .filter((e) => e.event === "preparation" && e.worktreeId === worktreeId)
        .map((e) => e.point);
      expect(prepared).toEqual(["claimed", "registered", "settled"]);
      expect(
        f.events.items.filter((e) => e.event === "delivering" && e.threadId === isolated.threadId),
      ).toHaveLength(1);

      const claim = readClaim(f.state, worktreeId),
        path = claim.directory.realPath;
      expect(managedView(claim)).toMatchObject({
        availability: "usable",
        status: {
          projectId: project.id,
          threadId: isolated.threadId,
          generation: "1",
          phase: {
            kind: "ready",
            origin: { kind: "projectHead", ref: "HEAD", commit: seed },
          },
        },
      });
      const threads = stored(f.state, (db) => ({
        shared: readThread(db, shared.threadId),
        isolated: readThread(db, isolated.threadId),
      }));
      expect(threads.shared).toMatchObject({
        projectId: project.id,
        worktreeId: null,
        directory: { kind: "projectRoot", directoryId: project.root.directoryId },
      });
      expect(threads.isolated).toMatchObject({
        projectId: project.id,
        worktreeId,
        directory: { kind: "managedWorktree", ownerThreadId: isolated.threadId, generation: "1" },
      });
      // Each executor delivery recorded the directory its thread is bound to.
      expect(peer(f.state, shared.deliveryId).cwd).toBe(root);
      expect(peer(f.state, isolated.deliveryId).cwd).toBe(path);
      expect(path).not.toBe(root);
      expect(git(path, "rev-parse", "HEAD")).toBe(seed);
      expect(git(path, "branch", "--show-current")).toBe(claim.claim.branch);
      for (const file of files)
        expect(readFileSync(join(path, ...file.path.split("/")))).toEqual(
          Buffer.from(file.text, "utf8"),
        );
      // The browser reads each thread's actual branch through that thread's own binding.
      expect(await status(f, shared.threadId)).toMatchObject({
        kind: "branch",
        head: { kind: "branch", name: rootBranch, tip: seed },
      });
      expect(await status(f, isolated.threadId)).toMatchObject({
        kind: "branch",
        head: { kind: "branch", name: claim.claim.branch, tip: seed },
      });
    }),
  caseMs,
);

test.skipIf(!!skip)(
  "3. Clone",
  () =>
    withCase(async (f) => {
      const { remote, head, files } = seedRemote(f.root);
      const destination = join(f.root, "cloned");
      const operationId = crypto.randomUUID();
      await f.browser.watch(operationId);
      const queued = creation(
        await f.browser.request(
          "project.clone",
          { source: pathToFileURL(remote).href, destination },
          operationId,
        ),
      );
      expect(queued).toEqual({
        operationId: v.parse(CommandIdSchema, operationId),
        operation: "clone",
        sequence: 0,
        state: { kind: "queued" },
      });
      // The pack is held on the relay's pipe. Negotiation progress has already been published.
      const [barrier] = await Promise.all([
        f.relay.blocked(),
        f.witness(operationId, "childStarted"),
        f.witness(operationId, "progress"),
      ]);
      const during = creation(
        await f.browser.request("project.creation", { operationId, after: null, waitMs: 0 }),
      );
      expect(during.state).toMatchObject({ kind: "started", stage: "cloning" });
      if (during.state.kind !== "started" || !during.state.progress)
        throw Error("Expected published progress: " + JSON.stringify(during));
      expect(existsSync(join(destination, "readme.md"))).toBe(false);
      expect((await f.projects()).some((p) => p.root?.realPath === destination)).toBe(false);
      barrier.release();
      const records = await f.settled(operationId);
      if (records.at(-1)?.state.kind !== "completed")
        throw Error(`Clone settled as ${JSON.stringify(records.at(-1))}; ${await f.diagnose()}`);
      await f.witness(operationId, "groupExited");
      await f.witness(operationId, "registered");
      expect(records.some((r) => r.state.kind === "started")).toBe(true);
      expect(
        records.every((r, i) => i === 0 || r.sequence > (records[i - 1]?.sequence ?? -1)),
      ).toBe(true);
      const project = rooted(completed(records.at(-1)));
      expect(project).toMatchObject({
        source: { kind: "clone", remote },
        root: { realPath: destination, generation: "1", relativeToCheckout: "" },
      });
      expect(git(destination, "rev-parse", "HEAD")).toBe(head);
      expect(git(remote, "rev-parse", "HEAD")).toBe(head);
      for (const file of files)
        expect(readFileSync(join(destination, ...file.split("/")))).toEqual(blob(remote, file));

      // The browser reads the committed root, then sends. The executor ran in that root.
      const listed = (await f.projects()).find((p) => p.id === project.id);
      expect(listed).toEqual(project);
      const turn = await start(f, project.id);
      await f.ended(turn.roundId);
      expect(peer(f.state, turn.deliveryId).cwd).toBe(destination);

      // An occupied destination is refused with its stage, and keeps its bytes.
      const occupied = join(f.root, "occupied");
      mkdirSync(occupied);
      writeFileSync(join(occupied, "mine.txt"), "mine");
      const refusedId = crypto.randomUUID();
      await f.browser.watch(refusedId);
      const refused = creation(
        await f.browser.request(
          "project.clone",
          { source: remote, destination: occupied },
          refusedId,
        ),
      );
      expect(refused.state).toEqual({
        kind: "failed",
        stage: "validating",
        reason: "destinationOccupied",
      });
      expect(await f.settled(refusedId)).toEqual([refused]);
      expect(readdirSync(occupied)).toEqual(["mine.txt"]);
      expect(readFileSync(join(occupied, "mine.txt"), "utf8")).toBe("mine");
      expect((await f.projects()).some((p) => p.root?.realPath === occupied)).toBe(false);
    }),
  caseMs,
);

test.skipIf(!!skip)(
  "4. Cancel",
  () =>
    withCase(async (f) => {
      const { remote } = seedRemote(f.root);
      const destination = join(f.root, "cancelled");
      const operationId = crypto.randomUUID();
      await f.browser.watch(operationId);
      creation(
        await f.browser.request("project.clone", { source: remote, destination }, operationId),
      );
      const [barrier, started] = await Promise.all([
        f.relay.blocked(),
        f.witness(operationId, "childStarted"),
      ]);
      expect(started.creation?.state).toEqual({
        kind: "started",
        stage: "cloning",
        progress: null,
      });
      const answer = creation(await f.browser.request("project.cancelCreation", { operationId }));
      expect(answer.state.kind).toBe("started");
      // The relay stays blocked until the daemon has accepted the cancellation.
      await f.witness(operationId, "cancelAccepted");
      barrier.release();
      const records = await f.settled(operationId);
      if (records.at(-1)?.state.kind !== "cancelled")
        throw Error(`Clone settled as ${JSON.stringify(records.at(-1))}; ${await f.diagnose()}`);
      await f.witness(operationId, "groupExited");
      expect(records.at(-1)?.state).toEqual({ kind: "cancelled", stage: "cloning" });
      expect(
        f.events.items.some(
          (e) =>
            e.event === "projectCreation" &&
            e.point === "registered" &&
            e.creation?.operationId === operationId,
        ),
      ).toBe(false);
      // Leftover bytes alone never count as a project.
      mkdirSync(destination, { recursive: true });
      writeFileSync(join(destination, "leftover.txt"), "partial");
      expect((await f.projects()).some((p) => p.root?.realPath === destination)).toBe(false);
      expect(
        stored(f.state, (db) =>
          db.query("SELECT count(*) n FROM projects WHERE path=?").get(destination),
        ),
      ).toEqual({ n: 0 });
      await idle(f.daemon);
      expect(f.ledger()).toEqual([]);
      expect(f.events.items.some((e) => e.event === "delivering")).toBe(false);
    }),
  caseMs,
);

test.skipIf(!!skip)(
  "5. No project (J-1.1)",
  () =>
    withCase(async (f) => {
      const before = (await f.projects()).filter((p) => p.id === f.daemon.project.id);
      expect<unknown>(before).toEqual([f.daemon.project]);
      const scratch = accepted(
        await f.browser.request("project.scratch", {}),
        "projectRegistered",
      ).project;
      expect<unknown>(scratch).toEqual({
        id: scratch.id,
        environmentId: f.daemon.instance.environmentId,
        version: "1",
        source: { kind: "scratch" },
      });
      // Selecting No project a second time finds the same single Scratch project.
      expect(
        accepted(await f.browser.request("project.scratch", {}), "projectRegistered").project,
      ).toEqual(scratch);
      const turns = [await start(f, scratch.id), await start(f, scratch.id)];
      for (const turn of turns) await f.ended(turn.roundId);
      const paths = turns.map((turn) => peer(f.state, turn.deliveryId).cwd);
      expect(new Set(paths).size).toBe(2);
      for (const [index, turn] of turns.entries()) {
        const path = paths[index] ?? "";
        expect(dirname(path)).toBe(join(f.daemon.instance.stateDirectory, "scratch"));
        expect(basename(path)).toBe(turn.threadId);
        expect(stored(f.state, (db) => readThread(db, turn.threadId))).toMatchObject({
          projectId: scratch.id,
          worktreeId: null,
          directory: { kind: "temporary", ownerThreadId: turn.threadId, generation: "1" },
        });
        writeFileSync(join(path, "marker.txt"), turn.threadId);
        // The browser resolves the thread to its own directory, which is no repository.
        expect((await status(f, turn.threadId)).kind).toBe("notRepository");
      }
      for (const [index, turn] of turns.entries()) {
        const path = paths[index] ?? "";
        expect(readdirSync(path)).toEqual(["marker.txt"]);
        expect(readFileSync(join(path, "marker.txt"), "utf8")).toBe(turn.threadId);
      }
      // The original project reads back unchanged beside Scratch.
      const after = await f.projects();
      expect(after.filter((p) => p.id === f.daemon.project.id)).toEqual(before);
      expect(after.filter((p) => p.source?.kind === "scratch")).toEqual([scratch]);
    }),
  caseMs,
);

test.skipIf(!!skip)(
  "6. Preparation failure (S-THREAD-004)",
  () =>
    withCase(async (f) => {
      const repo = seedRepository(f.root, "repo");
      const project = accepted(
        await f.browser.request("project.register", { realPath: repo.path }),
        "projectRegistered",
      ).project;
      f.setup(project, [process.execPath, "-e", "process.exit(7)"]);
      const worktreeId = crypto.randomUUID();
      // The first send is accepted under a valid independent-worktree policy.
      const turn = await start(f, project.id, worktreeId);
      await f.until(
        "the preparing event",
        (e) =>
          e.event === "preparation" && e.point === "beforeSetup" && e.worktreeId === worktreeId,
      );
      await idle(f.daemon);
      const claim = readClaim(f.state, worktreeId);
      expect(claim.claim).toMatchObject({
        threadId: turn.threadId,
        generation: "1",
        phase: {
          kind: "preparing",
          script: { kind: "failed", reason: "workspace_preparation_failed: setup exited 7" },
        },
      });
      expect(stored(f.state, (db) => readRound(db, turn.roundId))).toMatchObject({
        id: turn.roundId,
        threadId: turn.threadId,
        place: "1",
        attempt: {
          attemptId: turn.attemptId,
          deliveryId: turn.deliveryId,
          phase: { kind: "filed", gate: "held" },
        },
      });
      // The browser is told why the original thread cannot take another instruction.
      const followup = await f.browser.request("input.send", {
        threadId: turn.threadId,
        content: f.daemon.payload.content,
      });
      expect(followup).toMatchObject({
        kind: "rejected",
        failure: {
          kind: "worktreeRestoreFailed",
          threadId: turn.threadId,
          worktreeId,
          generation: "1",
          reason: "setupFailed",
          view: {
            availability: "unavailable",
            status: {
              threadId: turn.threadId,
              phase: {
                kind: "preparing",
                script: { kind: "failed", reason: "workspace_preparation_failed: setup exited 7" },
              },
            },
          },
        },
      });
      await idle(f.daemon);
      // The held input reached no executor.
      expect(f.ledger()).toEqual([]);
      expect(f.events.items.some((e) => e.event === "delivering")).toBe(false);
      expect(
        stored(
          f.state,
          (db) =>
            db
              .query("SELECT id FROM rounds WHERE json_extract(data,'$.threadId')=?")
              .all(turn.threadId).length,
        ),
      ).toBe(1);
    }),
  caseMs,
);

test.skipIf(!!skip)(
  "7. Restore failure (S-WORK-008)",
  () =>
    withCase(async (f) => {
      const repo = seedRepository(f.root, "repo");
      const project = accepted(
        await f.browser.request("project.register", { realPath: repo.path }),
        "projectRegistered",
      ).project;
      const worktreeId = crypto.randomUUID();
      const turn = await start(f, project.id, worktreeId);
      await f.ended(turn.roundId);
      // The thread is settled with its history before its checkout is retired.
      await finishedCapture(f.daemon.client, turn);
      await idle(f.daemon);
      const ready = readClaim(f.state, worktreeId);
      expect(managedView(ready).availability).toBe("usable");
      const path = ready.directory.realPath;
      const previousHead = v.parse(GitObjectIdSchema, git(path, "rev-parse", "HEAD"));
      const beforeRestart = f.events.items.length;

      const browser = await f.restart(() => {
        // A confirmed cleanup, built with the prerequisite's transitions: no registration, no directory.
        const operationId = v.parse(CommandIdSchema, crypto.randomUUID());
        const cleaning = transitionWorktree(ready.claim, {
          kind: "clean",
          operationId,
          generation: ready.claim.generation,
          inspection: {
            kind: "inspected",
            head: previousHead,
            occupied: false,
            staged: [],
            unstaged: [],
            untracked: [],
            ignored: [],
            publication: "published",
          },
        });
        if (cleaning.kind !== "ok") throw Error("Fixture could not retire the checkout");
        git(repo.path, "worktree", "remove", "--force", path);
        const removed = transitionWorktree(cleaning.value, {
          kind: "removed",
          operationId,
          generation: ready.claim.generation,
        });
        if (removed.kind !== "ok") throw Error("Fixture has no absent claim");
        const writer = new Database(join(f.state, "environment.sqlite"));
        try {
          saveManaged(writer, {
            ...ready,
            claim: { ...removed.value, settings: ready.claim.settings },
          });
        } finally {
          writer.close(true);
        }
        expect(existsSync(path)).toBe(false);
        // The repository is gone, so the host has nothing to rebuild the checkout from.
        renameSync(repo.path, repo.path + ".unavailable");
      });
      const send = { threadId: turn.threadId, content: f.daemon.payload.content };
      const commandId = crypto.randomUUID();
      const refused = await browser.request("input.send", send, commandId);
      expect(refused).toMatchObject({
        kind: "rejected",
        commandId,
        failure: {
          kind: "worktreeRestoreFailed",
          threadId: turn.threadId,
          worktreeId,
          generation: "1",
          reason: "sourceUnavailable",
          view: { status: { phase: { kind: "absent", previousHead } } },
        },
      });
      expect(await browser.request("input.send", send, commandId)).toEqual(refused);
      // The caller still sees the original history, and nothing started in the missing directory.
      const history = await f.daemon.client.readInputHistory(turn.threadId);
      expect(history.rounds.map((round) => round.id)).toEqual([turn.roundId]);
      expect(history.rounds[0]?.attempt.phase.kind).toBe("finished");
      await idle(f.daemon);
      expect(existsSync(path)).toBe(false);
      expect(f.ledger()).toEqual([`peer-${turn.deliveryId}`]);
      expect(f.events.items.slice(beforeRestart).some((e) => e.event === "delivering")).toBe(false);
    }),
  caseMs,
);

import { git, seedGit } from "../../../../tools/fixtures/shared/seed-git";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { Database } from "bun:sqlite";
import { writerGitPaths } from "../git/private-git";
import { DiffCleanup, diffCleanupTables } from "./diff-cleanup";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  gitCommand,
  gitPath,
  gitAlternateDirectory,
  gitCheckoutArgs,
  gitEnvironment,
} from "../git/git-process";
import { win32 } from "node:path";
import { captureBoundary, captureLayout } from "./capture-boundary";
import { LocalDiffService, compareCaptureFiles, countChangedLines } from "./local-diff";
import { ThreadJournal } from "../thread/thread-journal";
import { test, expect } from "bun:test";
import * as v from "valibot";
import { transitionRound } from "../thread/round";
import {
  WorktreeGenerationSchema,
  DiffRequestSchema,
  AttemptIdSchema,
  RoundAttemptSchema,
  REQUEST_METHODS,
  hasMethodPermissions,
  CaptureIdSchema,
  CHANGE_LINES_MINOR,
  EnvironmentIdSchema,
  CheckpointCaptureSchema,
  CommandIdSchema,
  GitObjectIdSchema,
  NativeItemIdSchema,
  ObjectVersionSchema,
  RollbackProgressSchema,
  RollbackTargetSchema,
  RoundIdSchema,
  ThreadIdSchema,
  ThreadSchema,
  WorktreeIdSchema,
  checkpointSummary,
} from "@kraka/protocol";
import {
  attributeFile,
  beginCapture,
  captureWorkspace,
  checkpointRef,
  transitionCapture,
  beginRollback,
  transitionRollback,
  type CaptureEvent,
  type CaptureState,
  type RollbackEvent,
} from "./checkpoints";
import { removeFixtureState } from "../../../../tools/fixtures/shared/replay-process";
import { settled } from "../../../../tools/fixtures/shared/settled";
const key = {
  id: v.parse(CaptureIdSchema, "first capture"),
  attemptId: v.parse(AttemptIdSchema, "first attempt"),
  roundId: v.parse(RoundIdSchema, "first round"),
  threadId: v.parse(ThreadIdSchema, "thread-a"),
  worktreeId: v.parse(WorktreeIdSchema, "w"),
};
const oid = (char: string) => v.parse(GitObjectIdSchema, char.repeat(40));
const point = (k: typeof key, side: "before" | "after", char: string) => ({
  ref: checkpointRef(k, side),
  commit: oid(char),
  tree: oid(char),
});
const version = v.parse(ObjectVersionSchema, "3");
function step(state: CaptureState, event: CaptureEvent): CaptureState {
  const r = transitionCapture(state, event);
  if (r.kind === "rejected") throw new Error(r.reason);
  return r.value;
}

test("copied environment identities have distinct checkpoint refs in each state directory", () => {
  const first = mkdtempSync(join(tmpdir(), "kraka-writer-refs-"));
  try {
    const second = join(first, "copy");
    mkdirSync(second);
    const environmentId = v.parse(EnvironmentIdSchema, "same-environment");
    const ref = (state: string) =>
      checkpointRef(
        { ...key, environmentId, writer: writerGitPaths(state, environmentId).writer },
        "before",
      );
    expect(ref(first)).toBe(ref(join(first, ".")));
    expect(ref(first)).not.toBe(ref(second));
  } finally {
    rmSync(first, { recursive: true, force: true });
  }
}, 30000);

test("uses the newly published baseline for each attempt, including edits made between rounds", () => {
  const next = {
    ...key,
    id: v.parse(CaptureIdSchema, "next capture"),
    attemptId: v.parse(AttemptIdSchema, "next attempt"),
    roundId: v.parse(RoundIdSchema, "next round"),
  };
  const k = beginCapture(next);
  expect(captureWorkspace(k)).toMatchObject({
    ref: checkpointRef(next, "before"),
    compareFrom: null,
  });
  expect(captureWorkspace(k)?.privateIndexPath).not.toEqual(
    captureWorkspace(beginCapture(key))?.privateIndexPath,
  );
  expect(transitionCapture(k, { ...next, kind: "rootEnded" }).kind).toBe("rejected");
  expect(
    transitionCapture(k, { ...next, kind: "baselinePublished", point: point(key, "after", "1") })
      .kind,
  ).toBe("rejected");
  const baseline = {
    ...next,
    kind: "baselinePublished" as const,
    point: point(next, "before", "2"),
  };
  const working = step(k, baseline);
  expect(step(working, baseline)).toBe(working);
  const after = step(working, { ...next, kind: "rootEnded" });
  const publication = {
    ...next,
    kind: "endPublished" as const,
    point: point(next, "after", "3"),
    version,
    comparison: { kind: "compared" as const, files: [] },
  };
  const recorded = step(after, publication);
  expect(recorded).toMatchObject({
    kind: "settled",
    capture: {
      id: next.id,
      roundId: next.roundId,
      attemptId: next.attemptId,
      result: { comparison: { before: oid("2"), after: oid("3") } },
    },
  });
  expect(step(after, publication)).toEqual(recorded);
  expect(step(recorded, publication)).toBe(recorded);
}, 30000);

test("attributes each path from matching evidence and leaves overlapping or unseen writers unknown", () => {
  const writer = { ...key, itemId: v.parse(NativeItemIdSchema, "tool-1"), path: "owned" };
  const other = { ...writer, threadId: v.parse(ThreadIdSchema, "thread-b") };
  expect(attributeFile("owned", [writer, { ...other, path: "other" }], "complete")).toMatchObject({
    kind: "observed",
    threadId: key.threadId,
    attemptId: key.attemptId,
  });
  expect(attributeFile("owned", [writer, other], "complete")).toEqual({
    kind: "unknown",
    reason: "overlap",
  });
  expect(attributeFile("owned", [writer], "sharedWriter")).toEqual({
    kind: "unknown",
    reason: "sharedWriter",
  });
  expect(attributeFile("unobserved", [writer], "complete")).toEqual({
    kind: "unknown",
    reason: "noObservation",
  });
}, 30000);

test("distinguishes an uncomputed summary, a proven empty comparison, missing capture and capture failure", () => {
  const waiting = step(
    step(beginCapture(key), {
      ...key,
      kind: "baselinePublished",
      point: point(key, "before", "1"),
    }),
    { ...key, kind: "rootEnded" },
  );
  const file = {
    path: "edited",
    previousPath: null,
    change: "modified" as const,
    owner: attributeFile("edited", [], "sharedWriter"),
  };
  for (const [comparison, expected] of [
    [{ kind: "compared", files: [] }, { kind: "empty" }],
    [
      { kind: "compared", files: [file] },
      { kind: "changed", fileCount: 1 },
    ],
    [
      { kind: "unknown", reason: "comparison interrupted" },
      { kind: "unknown", reason: "comparison interrupted" },
    ],
  ] as const) {
    const settled = step(waiting, {
      ...key,
      kind: "endPublished",
      point: point(key, "after", "2"),
      version,
      comparison,
    });
    if (settled.kind !== "settled") throw new Error("Expected settlement");
    expect(checkpointSummary(v.parse(CheckpointCaptureSchema, settled.capture).result)).toEqual(
      expected,
    );
  }
  for (const kind of ["missing", "error"] as const) {
    const result = step(waiting, {
      ...key,
      kind,
      boundary: "after",
      reason: "directory unavailable",
      version,
    });
    expect(result).toMatchObject({
      kind: "settled",
      baseline: point(key, "before", "1"),
      capture: { result: { kind, boundary: "after" } },
    });
  }
  expect(checkpointSummary({ kind: "ready", worktreeId: key.worktreeId }).kind).toBe("unknown");
}, 30000);

test("a settled round totals the lines Git counts for its change, and a capture or a peer from before the counts carries none", () => {
  const dir = mkdtempSync(join(tmpdir(), "kraka-change-lines-")),
    db = new Database(":memory:");
  try {
    const repo = seedGit(dir);
    const write = (name: string, body: string | Uint8Array) =>
      writeFileSync(join(repo.path, name), body);
    const tree = () => {
      git(repo.path, "add", "-A");
      return v.parse(GitObjectIdSchema, git(repo.path, "write-tree"));
    };
    const directory = {
      path: repo.path,
      address: {
        kind: "managedWorktree" as const,
        threadId: key.threadId,
        worktreeId: key.worktreeId,
        directoryId: "dir",
        generation: v.parse(WorktreeGenerationSchema, "1"),
      },
    };
    const waiting = step(
      step(beginCapture(key), {
        ...key,
        kind: "baselinePublished",
        point: point(key, "before", "1"),
      }),
      { ...key, kind: "rootEnded" },
    );
    const settle = (from: ReturnType<typeof tree>, to: ReturnType<typeof tree>) => {
      const files = from === to ? [] : compareCaptureFiles(directory, from, to);
      const ended = step(waiting, {
        ...key,
        kind: "endPublished",
        point: point(key, "after", "2"),
        version,
        comparison: {
          kind: "compared",
          files,
          lines: files.length ? countChangedLines(repo.path, from, to) : null,
        },
      });
      if (ended.kind !== "settled") throw Error("Expected settlement");
      return v.parse(CheckpointCaptureSchema, ended.capture);
    };
    write("edited.txt", "one\ntwo\nthree\n");
    write("removed.txt", "gone\ngone too\n");
    write("moved.txt", "a\nb\nc\nd\ne\nf\ng\nh\n");
    write("image.bin", new Uint8Array([0, 1, 2, 3]));
    const base = tree();
    write("edited.txt", "one\nTWO\nthree\nfour\n");
    rmSync(join(repo.path, "removed.txt"));
    write("added.txt", "x\ny\nz\n");
    git(repo.path, "mv", "moved.txt", "renamed.txt");
    write("renamed.txt", "a\nb\nc\nd\ne\nf\ng\nh\ni\n");
    write(process.platform === "win32" ? "spaced name.txt" : "1\t2\ttabbed.txt", "tab\n");
    const text = tree();
    write("image.bin", new Uint8Array([0, 9, 8, 7, 6]));
    const mixed = tree();
    git(repo.path, "mv", "renamed.txt", "again.txt");
    const moved = tree();

    const counted = settle(base, mixed);
    expect(checkpointSummary(counted.result)).toEqual({
      kind: "changed",
      fileCount: 6,
      insertions: 7,
      deletions: 3,
    });
    expect(checkpointSummary(settle(base, text).result)).toEqual({
      kind: "changed",
      fileCount: 5,
      insertions: 7,
      deletions: 3,
    });
    expect(checkpointSummary(settle(mixed, mixed).result)).toEqual({ kind: "empty" });
    const binary = checkpointSummary(settle(text, mixed).result);
    expect(binary).toEqual({ kind: "changed", fileCount: 1 });
    expect("insertions" in binary || "deletions" in binary).toBe(false);
    expect(checkpointSummary(settle(mixed, moved).result)).toEqual({
      kind: "changed",
      fileCount: 1,
      insertions: 0,
      deletions: 0,
    });
    expect(countChangedLines(repo.path, base, oid("f"))).toBeNull();
    expect(countChangedLines(join(dir, "absent"), base, mixed)).toBeNull();

    const environmentId = v.parse(EnvironmentIdSchema, "environment");
    db.exec(
      "CREATE TABLE threads(id TEXT PRIMARY KEY,data TEXT NOT NULL); CREATE TABLE messages(id TEXT PRIMARY KEY,data TEXT NOT NULL); CREATE TABLE rounds(id TEXT PRIMARY KEY,data TEXT NOT NULL);",
    );
    const sync = ThreadJournal.open(db, environmentId);
    const thread = v.parse(ThreadSchema, {
      id: key.threadId,
      projectId: "project",
      worktreeId: key.worktreeId,
      title: "thread",
      lineage: { kind: "root" },
      version: "1",
    });
    const earlier = v.parse(CheckpointCaptureSchema, {
      ...counted,
      id: "earlier capture",
      result: {
        ...counted.result,
        comparison: {
          before: oid("1"),
          after: oid("2"),
          summary: { kind: "changed", fileCount: 6 },
        },
      },
    });
    db.transaction(() => {
      sync.record([{ objectType: "thread", value: thread }]);
      sync.record(
        [counted, earlier].map((value) => ({ objectType: "checkpointCapture" as const, value })),
        { captureThread: thread.id },
      );
    })();
    const read = (protocolMinor: number) => {
      const view = sync.read(
        {
          threadId: thread.id,
          environmentId,
          canRead: () => true,
          timelineItems: false,
          protocolMinor,
        },
        "visible",
      );
      const summaries = new Map(
        view.rows.flatMap(({ row }) =>
          row.objectType === "checkpointCapture"
            ? [[row.value.id, checkpointSummary(row.value.result)] as const]
            : [],
        ),
      );
      return { shapeVersion: view.head.shapeVersion, summaries };
    };
    const current = read(CHANGE_LINES_MINOR),
      older = read(CHANGE_LINES_MINOR - 1);
    expect(current.summaries.get(counted.id)).toEqual(checkpointSummary(counted.result));
    for (const summary of [
      current.summaries.get(earlier.id),
      older.summaries.get(earlier.id),
      older.summaries.get(counted.id),
    ]) {
      expect(summary).toEqual({ kind: "changed", fileCount: 6 });
      expect(summary).not.toHaveProperty("insertions");
      expect(summary).not.toHaveProperty("deletions");
    }
    expect(older.shapeVersion).not.toBe(current.shapeVersion);
  } finally {
    db.close(true);
    rmSync(dir, { recursive: true, force: true });
  }
}, 60000);

test("preserves successful dialogue rollback when file restore fails, retries or has an uncertain outcome", () => {
  const id = v.parse(CommandIdSchema, "rollback");
  const target = v.parse(RollbackTargetSchema, {
    threadId: key.threadId,
    worktreeId: key.worktreeId,
    roundId: key.roundId,
    attemptId: key.attemptId,
    captureId: key.id,
    boundary: "before",
  });
  const capture = v.parse(CheckpointCaptureSchema, {
    id: key.id,
    roundId: key.roundId,
    attemptId: key.attemptId,
    version,
    result: {
      kind: "ready",
      worktreeId: key.worktreeId,
      comparison: {
        before: oid("1"),
        after: oid("2"),
        summary: { kind: "unknown", reason: "summary pending" },
      },
    },
  });
  let state = beginRollback(id, target, "both");
  const move = (event: RollbackEvent) => {
    const result = transitionRollback(state, event);
    if (result.kind === "rejected") throw new Error(result.reason);
    state = result.value;
  };
  const dialogue = { commandId: id, part: "dialogue" as const, execution: 1 };
  const files = { commandId: id, part: "files" as const, execution: 1 };
  expect(
    transitionRollback(state, { ...files, kind: "claim", capture, exclusive: false }),
  ).toMatchObject({
    kind: "ok",
    value: { files: { kind: "failed", reason: "sharedWorkspace" }, dialogue: { kind: "pending" } },
  });
  move({ ...dialogue, kind: "claim" });
  move({ ...dialogue, kind: "succeeded" });
  move({ ...files, capture, exclusive: true, kind: "claim" });
  move({ ...files, kind: "failed", reason: "busy", retryable: true });
  expect(v.parse(RollbackProgressSchema, state)).toMatchObject({
    dialogue: { kind: "succeeded" },
    files: { kind: "failed", reason: "busy" },
  });
  expect(transitionRollback(state, { ...dialogue, kind: "retry" }).kind).toBe("rejected");
  move({ ...files, kind: "retry" });
  move({ ...files, capture, exclusive: true, kind: "claim", execution: 2 });
  expect(transitionRollback(state, { ...files, kind: "succeeded" }).kind).toBe("rejected");
  move({ ...files, kind: "unknown", execution: 2, reason: "process exited" });
  expect(transitionRollback(state, { ...files, kind: "retry", execution: 2 }).kind).toBe(
    "rejected",
  );
  move({ ...files, kind: "verified", execution: 2, finding: "applied" });
  expect(state).toMatchObject({
    dialogue: { kind: "succeeded", execution: 1 },
    files: { kind: "succeeded", execution: 2 },
  });
  expect(
    transitionRollback(beginRollback(id, target, "files"), { ...dialogue, kind: "claim" }).kind,
  ).toBe("rejected");
}, 30000);

test("a newly settled capture can finalize its matching round and joint rollback requires both object rights", () => {
  const base = step(beginCapture(key), {
    ...key,
    kind: "baselinePublished",
    point: point(key, "before", "1"),
  });
  const ended = step(base, { ...key, kind: "rootEnded" });
  const record = step(ended, {
    ...key,
    kind: "error",
    boundary: "after",
    reason: "unreadable",
    version,
  });
  if (record.kind !== "settled") throw new Error("Expected capture settlement");
  const attempt = v.parse(RoundAttemptSchema, {
    attemptId: key.attemptId,
    deliveryId: "delivery",
    phase: {
      kind: "closing",
      root: { sessionId: "native", id: "root", beganAt: 1 },
      receipt: null,
      endedAt: 2,
      captureId: key.id,
    },
  });
  const report = {
    kind: "captureSettled" as const,
    attemptId: attempt.attemptId,
    deliveryId: attempt.deliveryId,
    capture: record.capture,
  };
  expect(transitionRound(attempt, report)).toMatchObject({
    kind: "ok",
    value: { kind: "finished", captureId: key.id },
  });
  const method = REQUEST_METHODS.rollbackBoth;
  expect(hasMethodPermissions(method, new Set(["thread.send"]))).toBe(false);
  expect(hasMethodPermissions(method, new Set(["workspace.change"]))).toBe(false);
  expect(hasMethodPermissions(method, new Set(["thread.send", "workspace.change"]))).toBe(true);
  expect(hasMethodPermissions(REQUEST_METHODS.restoreFiles, new Set(["workspace.change"]))).toBe(
    true,
  );
}, 30000);

test("a shallow commit retains its verified right endpoint when its actual first parent is absent", async () => {
  const root = mkdtempSync(join(tmpdir(), "kraka-shallow-"));
  const db = new Database(":memory:");
  const git = (...args: string[]) => {
    const r = Bun.spawnSync(["git", "-C", root, ...args], {
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Fixture",
        GIT_AUTHOR_EMAIL: "fixture@example.invalid",
        GIT_COMMITTER_NAME: "Fixture",
        GIT_COMMITTER_EMAIL: "fixture@example.invalid",
      },
    });
    if (r.exitCode !== 0) throw Error(r.stderr.toString());
    return r.stdout.toString().trim();
  };
  try {
    git("init", "-q", "-b", "main");
    git("commit", "--allow-empty", "-qm", "root");
    writeFileSync(join(root, "file"), "tip");
    git("add", "file");
    git("commit", "-qm", "tip");
    const copy = join(root, "shallow");
    git("clone", "-q", "--depth", "1", "--no-local", root, copy);
    const query = v.parse(DiffRequestSchema, {
      kind: "commit",
      commit: git("rev-parse", "HEAD"),
      threadId: key.threadId,
      worktreeId: key.worktreeId,
    });
    db.exec(diffCleanupTables);
    const service = new LocalDiffService(
      new DiffCleanup(db, writerGitPaths(root, "shallow-fixture")),
    );
    const diff = await service.readLocalDiff({
      actor: { scope: "viewer", directoryDiff: false },
      query,
      cursor: null,
      resolvedDirectory: {
        path: copy,
        address: {
          kind: "managedWorktree",
          threadId: key.threadId,
          worktreeId: key.worktreeId,
          directoryId: "shallow",
          generation: v.parse(WorktreeGenerationSchema, "1"),
        },
      },
    });
    expect(diff).toMatchObject({
      kind: "unavailable",
      reason: "missingFirstParent",
      from: null,
      to: { relation: "commit", oid: git("rev-parse", "HEAD") },
    });
  } finally {
    db.close(true);
    rmSync(root, { recursive: true, force: true });
  }
}, 30000);

test("both capture and attempt identities must match; a conflicting baseline cannot replace the first publication", () => {
  const before = beginCapture(key),
    report = { ...key, kind: "baselinePublished" as const, point: point(key, "before", "1") };
  expect(transitionCapture(before, { ...report, id: v.parse(CaptureIdSchema, "other") })).toEqual({
    kind: "rejected",
    reason: "wrongCapture",
  });
  expect(
    transitionCapture(before, { ...report, attemptId: v.parse(AttemptIdSchema, "other") }),
  ).toEqual({ kind: "rejected", reason: "wrongAttempt" });
  expect(
    transitionCapture(step(before, report), { ...report, point: point(key, "before", "2") }),
  ).toEqual({ kind: "rejected", reason: "idConflict" });
}, 30000);

test("a range cursor keeps the first before and the fixed last after across pages", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kraka-capture-pages-")),
    db = new Database(":memory:");
  db.exec(diffCleanupTables);
  const service = new LocalDiffService(new DiffCleanup(db, writerGitPaths(dir, "range-fixture")));
  try {
    const repo = seedGit(dir),
      left = v.parse(GitObjectIdSchema, repo.base);
    writeFileSync(join(repo.path, "large"), "x".repeat(10_001_000) + "fixed end\n");
    git(repo.path, "add", "large");
    git(repo.path, "commit", "-qm", "last");
    const right = v.parse(GitObjectIdSchema, git(repo.path, "rev-parse", "HEAD"));
    const query = {
      kind: "roundRange" as const,
      threadId: key.threadId,
      worktreeId: key.worktreeId,
      fromCaptureId: key.id,
      toCaptureId: v.parse(CaptureIdSchema, "last"),
    };
    const pair = {
      from: {
        kind: "round" as const,
        captureId: key.id,
        boundary: "before" as const,
        commit: left,
      },
      to: {
        kind: "round" as const,
        captureId: query.toCaptureId,
        boundary: "after" as const,
        commit: right,
      },
      fromTree: v.parse(GitObjectIdSchema, git(repo.path, "rev-parse", left + "^{tree}")),
      toTree: v.parse(GitObjectIdSchema, git(repo.path, "rev-parse", right + "^{tree}")),
    };
    const input = {
      actor: { scope: "viewer", directoryDiff: true },
      query,
      resolvedDirectory: {
        path: repo.path,
        address: {
          kind: "managedWorktree" as const,
          threadId: key.threadId,
          worktreeId: key.worktreeId,
          directoryId: "dir",
          generation: v.parse(WorktreeGenerationSchema, "1"),
        },
      },
      captureRange: () => ({ pair }),
    };
    const page = await service.readLocalDiff({ ...input, cursor: null });
    if (page.kind !== "changed" || !page.next) throw Error("Missing range cursor");
    expect(Buffer.byteLength(page.patch)).toBe(10_000_000);
    expect(page.truncated).toBe(true);
    writeFileSync(join(repo.path, "large"), "later version\n");
    git(repo.path, "commit", "-qam", "later");
    expect(
      (
        await service.readLocalDiff({
          ...input,
          query: { ...query, toCaptureId: key.id },
          cursor: page.next,
        })
      ).kind,
    ).toBe("unavailable");
    const end = await service.readLocalDiff({
      ...input,
      cursor: page.next,
      captureRange: () => {
        throw Error("recomputed endpoints");
      },
    });
    if (end.kind !== "changed") throw Error("Lost range");
    expect(end.to).toEqual(pair.to);
    expect(end.patch).toContain("fixed end");
    expect(end.truncated).toBe(false);
    expect(end.next).toBeNull();
  } finally {
    service.close();
    db.close(true);
    rmSync(dir, { recursive: true, force: true });
  }
}, 60000);

test("capture commands request long-path support for Windows drive and UNC paths beyond MAX_PATH", () => {
  const state = beginCapture({ ...key, environmentId: v.parse(EnvironmentIdSchema, "windows") });
  const workspace = captureWorkspace(state);
  if (!workspace) throw Error("Missing workspace");
  const runner = String.raw`D:\a\_temp\kraka-replay-AAAAAA`;
  const index = win32.join(
    runner,
    "paired-BBBBBB",
    "host",
    "capture-scratch",
    workspace.privateIndexPath,
  );
  const ref = win32.join(runner, "project", ".git", workspace.ref);
  expect(index.length).toBeLessThan(260);
  const old = captureWorkspace(state, "legacy");
  if (!old) throw Error("Missing legacy workspace");
  expect(
    win32.join(runner, "paired-BBBBBB", "host", "capture-scratch", old.privateIndexPath).length,
  ).toBeGreaterThan(260);
  expect((ref + ".lock").length).toBeGreaterThan(260);
  expect(gitPath(index, "win32")).toBe(index.split(win32.sep).join("/"));
  expect(gitAlternateDirectory("D:/other;repo/objects", "win32")).toBe('"D:/other;repo/objects"');
  expect(gitAlternateDirectory("D:/other/objects", "win32")).toBe("D:/other/objects");
  expect(gitAlternateDirectory("/tmp/a:b/objects", "darwin")).toBe('"/tmp/a:b/objects"');
  const drive = win32.toNamespacedPath(index);
  expect(gitPath(drive, "win32")).toBe(gitPath(index, "win32"));
  expect(gitPath("//?/UNC/server/share/objects", "win32")).toBe("//server/share/objects");
  const cwd = mkdtempSync(join(tmpdir(), "kraka-longpaths-"));
  try {
    const r = Bun.spawnSync(
      gitCommand(cwd, ["config", "--type=bool", "--get", "core.longpaths"], "win32"),
    );
    expect(r.exitCode).toBe(0);
    expect(r.stdout.toString().trim()).toBe("true");
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 30000);

test("read-tree seeds the linked checkout's private index from an unrelated working directory", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kraka-read-tree-")),
    linked = join(dir, process.platform === "win32" ? "linked checkout" : "linked \ncheckout"),
    outside = join(dir, "unrelated"),
    scratch = join(dir, "scratch");
  try {
    const main = seedGit(dir, "main checkout");
    git(main.path, "worktree", "add", "-qb", "side", linked);
    writeFileSync(join(linked, "version.txt"), "linked commit");
    git(linked, "commit", "-qam", "distinct linked HEAD");
    const headTree = v.parse(GitObjectIdSchema, git(linked, "rev-parse", "HEAD^{tree}"));
    expect(headTree).not.toBe(git(main.path, "rev-parse", "HEAD^{tree}"));
    const raw = (flag: string) => {
      const p = Bun.spawnSync(["git", "rev-parse", flag], { cwd: linked, env: gitEnvironment() });
      if (p.exitCode !== 0) throw Error(p.stderr.toString());
      return p.stdout.toString().replace(/\r?\n$/, "");
    };
    const gitDir = raw("--absolute-git-dir"),
      workTree = raw("--show-toplevel");
    expect(gitDir).not.toBe(git(main.path, "rev-parse", "--absolute-git-dir"));
    const realIndex = join(gitDir, "index"),
      original = readFileSync(realIndex);
    mkdirSync(outside);
    const state = beginCapture({
      ...key,
      environmentId: v.parse(EnvironmentIdSchema, "checkout-env"),
    });
    const binding = {
      kind: "managedWorktree" as const,
      directoryId: "linked",
      generation: v.parse(WorktreeGenerationSchema, "1"),
      worktreeId: key.worktreeId,
      ownerThreadId: key.threadId,
    };
    const leaseKey = {
      environmentId: v.parse(EnvironmentIdSchema, "checkout-env"),
      directoryId: binding.directoryId,
      generation: binding.generation,
      operationId: "seed",
    };
    let seeded = false;
    const stop = Error("inspected sealed index");
    expect(
      await settled(
        captureBoundary({
          captureKey: state,
          boundary: "before",
          directoryBinding: binding,
          scratch,
          seal: null,
          layout: "compact",
          source: null,
          recover: false,
          lease: {
            key: leaseKey,
            path: linked,
            acquiredAt: performance.now(),
            revalidate: () => "current",
            installObjects: async () => {
              throw Error("unexpected publication");
            },
            git: async (args, env = {}, input, timeout) => {
              const seed = args.includes("read-tree");
              const cwd = seed ? outside : linked;
              const run = (argv: string[]) =>
                Bun.spawnSync(gitCommand(".", argv), {
                  cwd,
                  env: gitEnvironment(env),
                  stdin: input ?? "ignore",
                  timeout: timeout ?? 5000,
                });
              if (seed) {
                expect(args).toContain("--git-dir=" + gitDir);
                expect(args).toContain("--work-tree=" + workTree);
                expect(run(["read-tree", "HEAD"]).exitCode).not.toBe(0);
              }
              const p = run(args);
              if (seed && p.exitCode === 0) {
                const tree = run([...gitCheckoutArgs({ gitDir, workTree }), "write-tree"]);
                expect(tree.exitCode).toBe(0);
                expect(tree.stdout.toString().trim()).toBe(headTree);
                seeded = true;
              }
              return p;
            },
          },
          bindSource: () => {},
          remember: (seal) => {
            expect(seal.tree).toBe(headTree);
          },
          hook: (stage) => {
            if (stage === "sealed") throw stop;
          },
        }),
      ),
    ).toThrow(stop.message);
    expect(seeded).toBe(true);
    expect(readFileSync(realIndex)).toEqual(original);
  } finally {
    await removeFixtureState(dir);
  }
}, 60000);

test("checkout arguments preserve Git's Windows output and private overrides replace mixed-case environment keys", () => {
  const checkout = { gitDir: "D:/source tree/.git/worktrees/linked", workTree: "D:/linked tree" };
  expect(gitCheckoutArgs(checkout)).toEqual([
    "--git-dir=D:/source tree/.git/worktrees/linked",
    "--work-tree=D:/linked tree",
  ]);
  const env = gitEnvironment(
    { GIT_INDEX_FILE: "private/index", GIT_OBJECT_DIRECTORY: "private/objects" },
    "win32",
    {
      Path: "git-bin",
      gIt_Dir: "other",
      git_work_tree: "other",
      Git_Common_Dir: "other",
      git_index_file: "wrong",
      Git_Object_Directory: "wrong",
      git_alternate_object_directories: "wrong",
    },
  );
  expect(env).toEqual({
    PATH: "git-bin",
    GIT_INDEX_FILE: "private/index",
    GIT_OBJECT_DIRECTORY: "private/objects",
    GIT_TERMINAL_PROMPT: "0",
    GIT_OPTIONAL_LOCKS: "0",
    LC_ALL: "C",
  });
}, 30000);

test("a sealed legacy boundary still resolves its original private object directory", () => {
  const root = mkdtempSync(join(tmpdir(), "kraka-old-seal-"));
  try {
    const state = beginCapture(key),
      legacy = captureWorkspace(state, "legacy");
    if (!legacy) throw Error("Missing workspace");
    const objects = join(root, legacy.privateObjectDirectory);
    expect(captureLayout(root, key, "before", null)).toBe("compact");
    expect(
      captureLayout(root, key, "before", {
        tree: oid("1"),
        parent: null,
        date: "@1 +0000",
        name: "kraka",
        email: "checkpoint@kraka.invalid",
        message: "kraka " + key.id + " before",
        objects,
      }),
    ).toBe("legacy");
    mkdirSync(objects, { recursive: true });
    expect(captureLayout(root, key, "before", null)).toBe("legacy");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 30000);

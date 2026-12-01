// Live cases 5; required groups ["1.", "2.", "3.", "4.", "5."]
import { expect, test } from "bun:test";
import { createHash, generateKeyPairSync } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import * as v from "valibot";
import {
  CommandIdSchema,
  DeviceIdSchema,
  DeviceKeyIdSchema,
  P256PublicKeySchema,
  REQUEST_METHODS,
  WORKSPACE_FILE_READ_LIMIT_BYTES,
  WorkspaceTargetSchema,
  type CommandId,
  type WorkspaceSearchResult,
  type WorkspaceTarget,
} from "@kraka/protocol";
import { managedView, openReceiptReader, readThread } from "@kraka/environment";
import type { WorkspaceFileEvent } from "@kraka/environment";
import type { WorkspaceReply } from "@kraka/client-runtime";
import { openAccessHost } from "@kraka/daemon/testing";
import { hostEditorFile } from "@kraka/daemon/testing";
import { launchBrowser } from "../fixtures/shared/browser-selection";
import {
  accepted,
  configureLocalOwner,
  productRoot,
  startFirstSendFixture,
} from "../fixtures/common/first-send";
import { readClaim } from "../fixtures/worktree/isolated-start";
import { git, seedGit } from "../fixtures/shared/seed-git";
import { withState, within } from "../fixtures/shared/replay-process";
import { Journal } from "../fixtures/shared/journal";
import type { BrowserFiles, FixtureCredentials } from "../fixtures/project/workspace-files-browser";
import { settled } from "../fixtures/shared/settled";

/** Every wait names what it waits for and outlasts a slow runner's process start. */
const observationMs = 30_000;
const caseMs = 180_000;
const rootNotes = "root one\nroot two\nroot needle here\n";
const treeNotes = "tree one\ntree two\nlet needle = 1;\n";
const sha256 = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const editorRecord = v.object({
  executable: v.string(),
  argv: v.array(v.string()),
  cwd: v.string(),
  path: v.string(),
  line: v.string(),
  column: v.string(),
});
type EditorRecord = v.InferOutput<typeof editorRecord>;
type Browser = typeof globalThis & {
  S58Client: { connect(input: FixtureCredentials): Promise<BrowserFiles> };
};
type Files = BrowserFiles["files"];

function value<T>(reply: WorkspaceReply<T>): T {
  if (reply.kind !== "result") throw Error("Expected a result, got " + JSON.stringify(reply));
  return reply.value;
}
function refusal<T>(reply: WorkspaceReply<T>) {
  if (reply.kind !== "rejected" || reply.failure.kind !== "workspaceRefused")
    throw Error("Expected a workspace refusal, got " + JSON.stringify(reply));
  return reply.failure;
}

async function prepare(dir: string) {
  // A failed setup names the step it was in, so a runner's log shows where it stopped.
  let stage = "seeding the project repository";
  const repo = seedGit(dir);
  git(repo.path, "config", "core.autocrlf", "false");
  writeFileSync(join(repo.path, "notes.txt"), rootNotes);
  mkdirSync(join(repo.path, "src"));
  writeFileSync(join(repo.path, "src", "main.txt"), "main\n");
  git(repo.path, "add", "notes.txt", "src/main.txt");
  git(repo.path, "commit", "-m", "files");
  const head = git(repo.path, "rev-parse", "HEAD");
  const state = join(dir, "state");
  const completed = new Journal<{ roundId: string; threadId: string }>();
  const fileEvents = new Journal<WorkspaceFileEvent>();
  // The editor reports here when it has written its record. Its connection closes as it exits.
  const editorExits = new Journal<EditorRecord>();
  const ledger = join(dir, "editor-ledger.jsonl");
  const signal = Bun.listen<{ text: string }>({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      open(socket) {
        socket.data = { text: "" };
      },
      data(socket, chunk) {
        socket.data.text += chunk.toString();
      },
      close(socket) {
        const parsed = v.safeParse(editorRecord, JSON.parse(socket.data.text || "null"));
        if (parsed.success) editorExits.push(parsed.output);
      },
    },
  });
  const cleanup: (() => unknown)[] = [() => signal.stop(true)];
  async function close() {
    const errors: unknown[] = [];
    for (const step of cleanup.reverse()) {
      try {
        await step();
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length) throw new AggregateError(errors, "Workspace file fixture cleanup failed");
  }
  try {
    // The product's private directory entry creates the state directory. On Windows it rejects
    // one that anything else made first, because that directory's owner is not this user.
    stage = "creating the state directory through the product";
    await configureLocalOwner(state);
    stage = "bundling the browser client into the state directory";
    const build = await Bun.build({
      entrypoints: [join(productRoot, "tools/fixtures/project/workspace-files-browser.ts")],
      format: "iife",
      target: "browser",
      outdir: state,
      naming: "s58-client.js",
    });
    if (!build.success) throw Error(build.logs.join("\n"));
    const daemon = await startFirstSendFixture({
      stateDir: state,
      projectDirectory: repo.path,
      adapter: "replay",
      point: "workspace-files",
      onStage(name) {
        stage = name;
      },
      ipc(message) {
        const ended = v.safeParse(
          v.object({ event: v.literal("completed"), roundId: v.string(), threadId: v.string() }),
          message,
        );
        if (ended.success) completed.push(ended.output);
        const file = v.safeParse(
          v.object({ event: v.literal("workspaceFile"), record: v.any() }),
          message,
        );
        if (file.success) fileEvents.push(file.output.record);
      },
    });
    cleanup.push(() => daemon.close());
    stage = "writing the host editor configuration";
    // The host launcher runs `bun editor.ts` with the verified path, line and column appended.
    writeFileSync(
      join(state, hostEditorFile),
      JSON.stringify({
        command: [
          process.execPath,
          join(productRoot, "tools/fixtures/project/workspace-editor.ts"),
          "--ledger",
          ledger,
          "--signal",
          String(signal.port),
        ],
      }),
      { mode: 0o600 },
    );
    stage = "registering the browser device with the fixture owner";
    const access = await openAccessHost(state, {
      present: async () => true,
      approve: async () => true,
    });
    let credentials: FixtureCredentials;
    try {
      const keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
      const key = v.parse(
        v.object({
          kty: v.literal("EC"),
          crv: v.literal("P-256"),
          x: v.string(),
          y: v.string(),
          d: v.string(),
        }),
        keys.privateKey.export({ format: "jwk" }),
      );
      const deviceId = v.parse(DeviceIdSchema, "files-test-device"),
        keyId = v.parse(DeviceKeyIdSchema, "files-test-key");
      const point = Buffer.concat([
        Buffer.from([4]),
        Buffer.from(key.x, "base64url"),
        Buffer.from(key.y, "base64url"),
      ]);
      await access.trusted.confirm({
        kind: "bootstrap",
        environment: access.identity,
        deviceId,
        keyId,
        publicKey: v.parse(P256PublicKeySchema, point.toString("base64url")),
      });
      const device = access.store.device(deviceId);
      if (!device) throw Error("Fixture device registration failed");
      credentials = {
        identity: access.identity,
        principal: device.principal,
        signer: { kind: "device", deviceId, keyId },
        url: daemon.instance.endpoint,
        privateKey: key,
      };
    } finally {
      access.close();
    }
    const root = daemon.project.root;
    if (!root) throw Error("Missing registered project root");
    const projectTarget = v.parse(WorkspaceTargetSchema, {
      kind: "project",
      projectId: daemon.project.id,
      directoryId: root.directoryId,
      generation: root.generation,
    });
    async function thread(worktreeId: string | null) {
      stage = worktreeId
        ? "starting the isolated replay thread"
        : "starting the shared replay thread";
      const { receipt } = await daemon.client.send("thread.start", {
        ...daemon.payload,
        worktreeId,
      });
      const turn = accepted(receipt, "threadStarted");
      await completed
        .until((e) => e.roundId === turn.roundId && e.threadId === turn.threadId, 0, observationMs)
        .catch((cause) => {
          throw Error("The replay round did not end for thread " + turn.threadId, { cause });
        });
      const db = openReceiptReader(state);
      try {
        const saved = readThread(db, turn.threadId);
        if (!saved?.directory) throw Error("Thread directory binding missing");
        return v.parse(WorkspaceTargetSchema, {
          kind: "thread",
          threadId: saved.id,
          directoryId: saved.directory.directoryId,
          generation: saved.directory.generation,
        });
      } finally {
        db.close(true);
      }
    }
    // One replay thread shares the registered root. One owns a checkout at the project HEAD.
    const shared = await thread(null);
    const worktreeId = crypto.randomUUID();
    const isolated = await thread(worktreeId);
    stage = "checking the isolated checkout";
    const claim = readClaim(state, worktreeId);
    if (managedView(claim).availability !== "usable")
      throw Error("Isolated checkout is not usable");
    const worktree = claim.directory.realPath;
    if (git(worktree, "rev-parse", "HEAD") !== head) throw Error("Isolated checkout left the HEAD");
    git(worktree, "config", "core.autocrlf", "false");
    return {
      dir,
      repo,
      state,
      head,
      daemon,
      credentials,
      projectTarget,
      shared,
      isolated,
      worktree,
      fileEvents,
      editorExits,
      ledger,
      close,
    };
  } catch (error) {
    await close().catch(() => {});
    throw Error(
      `Workspace file fixture failed while ${stage}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}
type Fixture = Awaited<ReturnType<typeof prepare>>;

function ledgerRecords(f: Fixture, offset = 0) {
  if (!existsSync(f.ledger)) return [];
  return readFileSync(f.ledger)
    .subarray(offset)
    .toString()
    .split("\n")
    .filter(Boolean)
    .map((line) => v.parse(editorRecord, JSON.parse(line)));
}
const ledgerOffset = (f: Fixture) => (existsSync(f.ledger) ? statSync(f.ledger).size : 0);

let versionsLogged = false;
async function withFiles(
  run: (
    f: Fixture,
    browser: {
      files: { [K in keyof Files]: (...args: Parameters<Files[K]>) => ReturnType<Files[K]> };
      /** Whether the browser runtime would let this read authorize an overwrite. */
      mayOverwrite(target: WorkspaceTarget, path: string): Promise<boolean>;
      reconnect(): Promise<void>;
    },
  ) => Promise<void>,
) {
  await withState(async (dir) => {
    const f = await prepare(dir);
    try {
      const driver = await launchBrowser();
      try {
        if (!versionsLogged) {
          versionsLogged = true;
          console.log(
            `Workspace file fixture ${JSON.stringify({ bun: Bun.version, browser: driver.version(), git: f.repo.version })}`,
          );
        }
        const context = await driver.newContext();
        try {
          const page = await context.newPage();
          const url = new URL("/s58", f.credentials.url);
          url.protocol = "http:";
          await page.goto(url.href);
          const connect = () =>
            page.evaluateHandle(
              (credentials) => (globalThis as Browser).S58Client.connect(credentials),
              f.credentials,
            );
          let client = await connect();
          const call = (name: keyof Files, args: unknown[]) =>
            within(
              client.evaluate(
                (c, r) =>
                  (c.files[r.name as keyof Files] as (...a: unknown[]) => Promise<unknown>)(
                    ...r.args,
                  ),
                { name, args },
              ),
              observationMs * 2,
              "browser " + name + " receipt",
            );
          const files = new Proxy(
            {},
            {
              get:
                (_, name: string) =>
                (...args: unknown[]) =>
                  call(name as keyof Files, args),
            },
          ) as Parameters<typeof run>[1]["files"];
          await run(f, {
            files,
            mayOverwrite: (target, path) =>
              client.evaluate(
                async (c, r) => {
                  const read = await c.files.read(r.target, r.path);
                  return read.kind === "result" && c.overwriteBase(read.value) !== null;
                },
                { target, path },
              ),
            async reconnect() {
              await client.evaluate((c) => c.close());
              client = await connect();
            },
          });
          await client.evaluate((c) => c.close());
        } finally {
          await context.close();
        }
      } finally {
        await driver.close();
      }
    } finally {
      await f.close();
    }
  });
}

async function searchAll(
  files: Parameters<Parameters<typeof withFiles>[0]>[1]["files"],
  target: WorkspaceTarget,
  mode: "name" | "content",
  query: string,
) {
  const hits: WorkspaceSearchResult["hits"] = [];
  let after: string | null = null;
  for (let page = 0; page < 200; page++) {
    const search: WorkspaceSearchResult = value(await files.search(target, mode, query, after));
    hits.push(...search.hits);
    if (search.coverage === "complete" || !search.next) return { hits, coverage: search.coverage };
    after = search.next;
  }
  throw Error("Search did not finish within 200 pages");
}

/** Wait for the editor child that reports `path`, then read the single record it appended. */
async function editorRun(f: Fixture, offset: number, since: number, path: string) {
  const exited = await f.editorExits
    .until((record) => record.path === path, since, observationMs)
    .catch((cause) => {
      throw Error("The test editor did not report and exit for " + path, { cause });
    });
  const records = ledgerRecords(f, offset);
  expect(records).toEqual([exited]);
  return exited;
}

test(
  "1. Select and locate",
  () =>
    withFiles(async (f, { files }) => {
      const root = f.daemon.project.root;
      if (!root) throw Error("Missing project root");
      expect(f.credentials.identity.id).toBe(f.daemon.project.environmentId);
      expect(root.realPath).toBe(realpathSync.native(f.repo.path));
      expect(f.shared).toMatchObject({
        directoryId: root.directoryId,
        generation: root.generation,
      });
      expect(f.isolated.directoryId).not.toBe(root.directoryId);
      expect(realpathSync.native(f.worktree)).not.toBe(root.realPath);
      // The same relative name holds different bytes in the root and in the thread's checkout.
      writeFileSync(join(f.worktree, "notes.txt"), treeNotes);
      const host = value(await files.browseHost(dirname(root.realPath)));
      expect(host.entries).toContainEqual({ name: "repo", kind: "directory" });
      expect(JSON.stringify(host)).not.toContain("needle");
      const inside = value(await files.browseHost(root.realPath));
      expect(inside.entries).toContainEqual({ name: "notes.txt", kind: "file" });
      expect(inside.entries).toContainEqual({ name: "src", kind: "directory" });
      const listed = value(await files.list(f.isolated)).entries;
      expect(listed.filter((entry) => entry.name !== ".git")).toEqual([
        { name: "src", kind: "directory" },
        { name: "notes.txt", kind: "file" },
        { name: "version.txt", kind: "file" },
      ]);
      expect(value(await files.list(f.isolated, "src")).entries).toEqual([
        { name: "main.txt", kind: "file" },
      ]);
      const named = await searchAll(files, f.isolated, "name", "notes");
      expect(named).toEqual({
        coverage: "complete",
        hits: [{ kind: "name", path: "notes.txt", entryKind: "file" }],
      });
      const text = await searchAll(files, f.isolated, "content", "needle");
      expect(text.hits).toEqual([
        { kind: "content", path: "notes.txt", line: 3, column: 5, preview: "let needle = 1;" },
      ]);
      expect(value(await files.read(f.isolated, "notes.txt"))).toMatchObject({
        kind: "complete",
        text: treeNotes,
        bytes: Buffer.byteLength(treeNotes),
        digest: sha256(treeNotes),
      });
      for (const target of [f.projectTarget, f.shared])
        expect(value(await files.read(target, "notes.txt"))).toMatchObject({
          kind: "complete",
          text: rootNotes,
          digest: sha256(rootNotes),
        });
    }),
  caseMs,
);

test(
  "2. Bounded read",
  () =>
    withFiles(async (f, { files, mayOverwrite }) => {
      const total = 2_097_152;
      const closed = Promise.withResolvers<{ cwd: string; name: string; bytes: number }>();
      const writer = Bun.spawn(
        [
          process.execPath,
          join(productRoot, "tools/fixtures/project/workspace-file-writer.ts"),
          "large.txt",
          String(total),
          "TRUE-END",
        ],
        {
          cwd: f.worktree,
          stdin: "ignore",
          stdout: "ignore",
          stderr: "inherit",
          ipc(message) {
            const ack = v.safeParse(
              v.object({
                event: v.literal("closed"),
                cwd: v.string(),
                name: v.string(),
                bytes: v.number(),
              }),
              message,
            );
            if (ack.success) closed.resolve(ack.output);
          },
        },
      );
      try {
        const ack = await within(closed.promise, observationMs, "file writer close acknowledgment");
        expect(realpathSync.native(ack.cwd)).toBe(realpathSync.native(f.worktree));
        expect(ack).toMatchObject({ name: "large.txt", bytes: total });
      } finally {
        expect(await within(writer.exited, observationMs, "file writer exit")).toBe(0);
      }
      const actual = readFileSync(join(f.worktree, "large.txt"));
      expect(actual.length).toBe(total);
      expect(actual.subarray(total - 8).toString()).toBe("TRUE-END");
      const read = value(await files.read(f.isolated, "large.txt"));
      if (read.kind !== "truncated") throw Error("A prefix was reported as " + read.kind);
      expect(read.totalBytes).toBe(total);
      expect(read.readBytes).toBe(Buffer.byteLength(read.prefix));
      expect(read.readBytes).toBeLessThanOrEqual(WORKSPACE_FILE_READ_LIMIT_BYTES);
      expect(read.readBytes).toBeGreaterThan(0);
      expect(sha256(read.prefix)).toBe(sha256(actual.subarray(0, read.readBytes)));
      expect(read.prefix).not.toContain("TRUE-END");
      // The prefix is partial content: it carries no digest and cannot authorize an overwrite.
      expect(read).not.toHaveProperty("digest");
      expect(await mayOverwrite(f.isolated, "large.txt")).toBe(false);
      expect(await mayOverwrite(f.isolated, "notes.txt")).toBe(true);
    }),
  caseMs,
);

test(
  "3. Save and conflict",
  () =>
    withFiles(async (f, { files }) => {
      const path = join(f.worktree, "saved.txt");
      const first = "first säve ✓\n",
        second = "second save\r\nwith two lines\n";
      const host = () => {
        const bytes = readFileSync(path);
        return { bytes: bytes.length, digest: sha256(bytes), text: bytes.toString() };
      };
      const created = await files.save(f.isolated, "saved.txt", first, { kind: "absent" });
      expect(value(created)).toEqual({
        kind: "verified",
        target: f.isolated,
        path: "saved.txt",
        bytes: Buffer.byteLength(first),
        digest: sha256(first),
      });
      expect(host()).toEqual({
        bytes: Buffer.byteLength(first),
        digest: sha256(first),
        text: first,
      });
      const read = value(await files.read(f.isolated, "saved.txt"));
      if (read.kind !== "complete") throw Error("Expected the complete saved file");
      expect(read).toMatchObject({ text: first, ...value(created), kind: "complete" });
      const overwritten = await files.save(f.isolated, "saved.txt", second, read);
      expect(value(overwritten)).toMatchObject({
        kind: "verified",
        bytes: Buffer.byteLength(second),
        digest: sha256(second),
      });
      expect(host()).toEqual({
        bytes: Buffer.byteLength(second),
        digest: sha256(second),
        text: second,
      });
      // A different edit that still holds the first digest must not replace the second save.
      const stale = await files.save(f.isolated, "saved.txt", "third edit\n", read);
      expect(value(stale)).toMatchObject({ kind: "conflict", path: "saved.txt" });
      expect(host().text).toBe(second);
      expect(value(await files.read(f.isolated, "saved.txt"))).toMatchObject({
        kind: "complete",
        text: second,
        digest: sha256(second),
      });
      // Receipts follow their write boundary, so both saves are already in the journal.
      const writes = f.fileEvents.items.filter((event) => event.kind === "write");
      expect(writes).toMatchObject([
        { commandId: created.commandId, bytes: Buffer.byteLength(first) },
        { commandId: overwritten.commandId, bytes: Buffer.byteLength(second) },
      ]);
      expect(realpathSync.native(dirname(writes[0]?.kind === "write" ? writes[0].path : ""))).toBe(
        realpathSync.native(f.worktree),
      );
    }),
  caseMs,
);

test(
  "4. Host editor",
  () =>
    withFiles(async (f, { files }) => {
      writeFileSync(join(f.worktree, "notes.txt"), treeNotes);
      const [hit] = (await searchAll(files, f.isolated, "content", "needle")).hits;
      if (hit?.kind !== "content") throw Error("Missing the search hit to open");
      expect(hit).toMatchObject({ path: "notes.txt", line: 3, column: 5 });
      const file = realpathSync.native(join(f.worktree, "notes.txt"));
      const offset = ledgerOffset(f);
      const opened = await files.openEditor(f.isolated, hit.path, hit.line, hit.column);
      expect(value(opened)).toEqual({
        target: f.isolated,
        path: "notes.txt",
        line: 3,
        column: 5,
        outcome: { kind: "launched" },
      });
      const record = await editorRun(f, offset, 0, file);
      expect(record.executable).toBe(process.execPath);
      expect(record.argv.slice(-3)).toEqual([file, "3", "5"]);
      expect(record.argv[0]).toEndWith("workspace-editor.ts");
      expect(realpathSync.native(record.cwd)).toBe(realpathSync.native(f.worktree));
      const spawns = () => f.fileEvents.items.filter((event) => event.kind === "editorSpawn");
      expect(spawns()).toMatchObject([
        { commandId: opened.commandId, executable: process.execPath },
      ]);
      // A missing target is refused before the launcher. A later launch proves nothing was pending.
      rmSync(join(f.worktree, "notes.txt"));
      const missing = await files.openEditor(f.isolated, hit.path, hit.line, hit.column);
      expect(refusal(missing)).toMatchObject({ operation: "openEditor", reason: "missing" });
      const after = ledgerOffset(f);
      expect(ledgerRecords(f, offset)).toHaveLength(1);
      const other = realpathSync.native(join(f.worktree, "version.txt"));
      const drained = await files.openEditor(f.isolated, "version.txt", 1, 1);
      expect(value(drained).outcome).toEqual({ kind: "launched" });
      expect((await editorRun(f, after, 1, other)).argv.slice(-3)).toEqual([other, "1", "1"]);
      expect(spawns().map((event) => event.commandId)).toEqual([
        opened.commandId,
        drained.commandId,
      ]);
    }),
  caseMs,
);

test(
  "5. Refused paths",
  () =>
    withFiles(async (f, { files, reconnect }) => {
      const outside = join(f.dir, "outside");
      mkdirSync(outside);
      const sentinels = [
        join(f.worktree, "kept.txt"),
        join(outside, "sentinel.txt"),
        join(f.dir, "escaped.txt"),
      ];
      for (const path of sentinels) writeFileSync(path, "sentinel bytes");
      // A directory junction needs no privilege on Windows and is an ordinary link elsewhere.
      symlinkSync(outside, join(f.worktree, "linked"), "junction");
      const known = { kind: "complete", digest: sha256("sentinel bytes") } as const;
      const base = {
        kind: "complete" as const,
        target: f.isolated,
        path: "kept.txt",
        text: "sentinel bytes",
        bytes: 14,
        digest: known.digest,
      };
      const refused: CommandId[] = [];

      const stale = v.parse(WorkspaceTargetSchema, {
        ...f.isolated,
        generation: String(BigInt(f.isolated.generation) + 1n),
      });
      expect(refusal(await files.read(stale, "kept.txt"))).toMatchObject({
        operation: "read",
        reason: "bindingUnavailable",
      });
      const staleWrite = await files.save(stale, "kept.txt", "changed", { ...base, target: stale });
      expect(refusal(staleWrite)).toMatchObject({
        operation: "write",
        reason: "bindingUnavailable",
      });
      refused.push(staleWrite.commandId);

      // An escaping path fails the request schema, so the signed boundary never carries it.
      const escaping = "../escaped.txt";
      const escapeId = v.parse(CommandIdSchema, crypto.randomUUID());
      for (const method of [REQUEST_METHODS.readWorkspaceFile, REQUEST_METHODS.writeWorkspaceFile])
        expect(v.safeParse(method.schema.entries.payload.entries.path, escaping).success).toBe(
          false,
        );
      expect(await settled(files.read(f.isolated, escaping))).toThrow();
      expect(
        await settled(
          files.save(f.isolated, escaping, "changed", { ...base, path: escaping }, escapeId),
        ),
      ).toThrow();
      refused.push(escapeId);
      await reconnect();

      expect(refusal(await files.read(f.isolated, "linked/sentinel.txt"))).toMatchObject({
        operation: "read",
        reason: "outsideRoot",
      });
      const linked = await files.save(f.isolated, "linked/sentinel.txt", "changed", {
        ...base,
        path: "linked/sentinel.txt",
      });
      expect(refusal(linked)).toMatchObject({ operation: "write", reason: "outsideRoot" });
      refused.push(linked.commandId);
      const created = await files.save(f.isolated, "linked/new.txt", "created", { kind: "absent" });
      expect(refusal(created)).toMatchObject({ operation: "write", reason: "outsideRoot" });
      refused.push(created.commandId);

      // This accepted save is reported after every earlier request has drained.
      const drained = await files.save(f.isolated, "drained.txt", "drained", { kind: "absent" });
      expect(value(drained)).toMatchObject({ kind: "verified", bytes: 7 });
      const writes = f.fileEvents.items.filter((event) => event.kind === "write");
      expect(writes.map((event) => event.commandId)).toEqual([drained.commandId]);
      for (const id of refused) expect(writes.some((event) => event.commandId === id)).toBe(false);
      for (const path of sentinels) expect(readFileSync(path, "utf8")).toBe("sentinel bytes");
      expect(existsSync(join(outside, "new.txt"))).toBe(false);
    }),
  caseMs,
);

import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import * as v from "valibot";
import {
  CommandIdSchema,
  HostInstanceIdSchema,
  PrincipalIdSchema,
  WORKSPACE_FILE_READ_LIMIT_BYTES,
  WorkspaceTargetSchema,
  type CommandReceipt,
  type RequestResult,
  type WorkspaceTarget,
} from "@kraka/protocol";
import { registerProject } from "./project-register-command";
import { openStore } from "../store-features/composition";
import {
  locateInRoot,
  searchWorkspace,
  utf8PrefixLength,
  type EditorCommand,
  type EditorOutcome,
  type HostEditorLauncher,
  type WorkspaceFileEvent,
} from "./workspace-files";
import { openWriter } from "../store/writer";

const command = () => v.parse(CommandIdSchema, crypto.randomUUID());
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
function accepted<K extends RequestResult["kind"]>(receipt: CommandReceipt, kind: K) {
  if (receipt.kind !== "accepted" || receipt.result.kind !== kind)
    throw Error(`Expected ${kind}, got ${JSON.stringify(receipt)}`);
  return receipt.result as Extract<RequestResult, { kind: K }>;
}
function refusal(receipt: CommandReceipt) {
  if (receipt.kind !== "rejected" || receipt.failure.kind !== "workspaceRefused")
    throw Error(`Expected a workspace refusal, got ${JSON.stringify(receipt)}`);
  return receipt.failure.reason;
}

async function fixture(
  run: (f: {
    dir: string;
    root: string;
    target: WorkspaceTarget;
    actor: Parameters<typeof registerProject>[0]["actor"];
    files: ReturnType<typeof openStore>["services"]["workspaceFiles"];
    events: WorkspaceFileEvent[];
    save(
      path: string,
      text: string,
      expected: { kind: "absent" } | { kind: "complete"; digest: string },
      target?: WorkspaceTarget,
    ): Promise<CommandReceipt>;
  }) => Promise<void>,
) {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "kraka-s58-files-")));
  try {
    const root = join(dir, "project");
    mkdirSync(root);
    const lock = await openWriter(
      join(dir, "state"),
      v.parse(HostInstanceIdSchema, crypto.randomUUID()),
      performance.now() + 5000,
    );
    if (lock.kind !== "writer") throw Error(lock.kind);
    try {
      const store = openStore(lock.lease);
      try {
        const actor = {
          environmentId: lock.lease.environmentId,
          id: v.parse(PrincipalIdSchema, "owner"),
          allows: () => true,
        };
        const registered = accepted(
          registerProject({
            transaction: store,
            actor,
            commandId: command(),
            environmentId: actor.environmentId,
            realPath: root,
          }),
          "projectRegistered",
        ).project;
        if (!registered.root) throw Error("Missing project root");
        const target = v.parse(WorkspaceTargetSchema, {
          kind: "project",
          projectId: registered.id,
          directoryId: registered.root.directoryId,
          generation: registered.root.generation,
        });
        const files = store.services.workspaceFiles;
        const events: WorkspaceFileEvent[] = [];
        files.observe = (event) => events.push(event);
        await run({
          dir,
          root: registered.root.realPath,
          target,
          actor,
          files,
          events,
          async save(path, text, expected, to = target) {
            const bytes = new TextEncoder().encode(text);
            return files.write({
              actor,
              commandId: command(),
              target: to,
              path,
              text,
              bytes: bytes.length,
              digest: sha256(bytes),
              expected,
            });
          },
        });
      } finally {
        store.db.close(true);
      }
    } finally {
      lock.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

test(
  "a listing separates files from directories and host browsing returns no content",
  { timeout: 30000 },
  () =>
    fixture(async ({ dir, root, target, actor, files }) => {
      mkdirSync(join(root, "src"));
      writeFileSync(join(root, "src", "inner.txt"), "inner");
      writeFileSync(join(root, "a.txt"), "secret body");
      const listed = accepted(
        files.list({ actor, commandId: command(), target, directory: null, after: null }),
        "directoryListed",
      ).directory;
      expect(listed).toEqual({
        entries: [
          { name: "src", kind: "directory" },
          { name: "a.txt", kind: "file" },
        ],
        next: null,
      });
      const host = files.listHost({ actor, commandId: command(), directory: dir, after: null });
      expect(accepted(host, "directoryListed").directory.entries).toContainEqual({
        name: "project",
        kind: "directory",
      });
      // The environment's own state never appears, and a host listing carries names and kinds only.
      expect(JSON.stringify(host)).not.toContain("state");
      expect(JSON.stringify(host)).not.toContain("secret body");
      expect(
        refusal(
          files.listHost({
            actor,
            commandId: command(),
            directory: join(dir, "state"),
            after: null,
          }),
        ),
      ).toBe("privatePath");
      expect(
        files.listHost({
          actor: { ...actor, allows: () => false },
          commandId: command(),
          directory: dir,
          after: null,
        }),
      ).toMatchObject({ kind: "rejected", failure: { kind: "missingPermission" } });
    }),
);

test("a large text read reports a bounded prefix", { timeout: 30000 }, () =>
  fixture(async ({ root, target, actor, files }) => {
    const total = 2 * 1024 * 1024;
    const body = Buffer.alloc(total, "a");
    body.write("END!", total - 4);
    writeFileSync(join(root, "large.txt"), body);
    const file = accepted(
      files.read({ actor, commandId: command(), target, path: "large.txt" }),
      "fileRead",
    ).file;
    if (file.kind !== "truncated") throw Error("A prefix was reported as a complete file");
    expect(file.totalBytes).toBe(total);
    expect(file.readBytes).toBe(WORKSPACE_FILE_READ_LIMIT_BYTES);
    expect(Buffer.byteLength(file.prefix)).toBe(file.readBytes);
    expect(file.prefix).toBe(body.subarray(0, file.readBytes).toString());
    expect(file).not.toHaveProperty("digest");
    writeFileSync(join(root, "exact.txt"), body.subarray(0, WORKSPACE_FILE_READ_LIMIT_BYTES));
    const exact = accepted(
      files.read({ actor, commandId: command(), target, path: "exact.txt" }),
      "fileRead",
    ).file;
    expect(exact).toMatchObject({ kind: "complete", bytes: WORKSPACE_FILE_READ_LIMIT_BYTES });
  }),
);

test("a prefix ends before a character the limit would split", { timeout: 30000 }, () =>
  fixture(async ({ root, target, actor, files }) => {
    const lead = Buffer.alloc(WORKSPACE_FILE_READ_LIMIT_BYTES - 1, "a");
    writeFileSync(join(root, "split.txt"), Buffer.concat([lead, Buffer.from("é".repeat(64))]));
    const file = accepted(
      files.read({ actor, commandId: command(), target, path: "split.txt" }),
      "fileRead",
    ).file;
    if (file.kind !== "truncated") throw Error("Expected a prefix");
    expect(file.readBytes).toBe(WORKSPACE_FILE_READ_LIMIT_BYTES - 1);
    expect(file.totalBytes).toBe(WORKSPACE_FILE_READ_LIMIT_BYTES - 1 + 128);
    expect(file.prefix.endsWith("a")).toBe(true);
    const euro = new TextEncoder().encode("ab€");
    expect([1, 2, 3, 4, 5].map((limit) => utf8PrefixLength(euro, limit))).toEqual([1, 2, 2, 2, 5]);
    writeFileSync(join(root, "binary.bin"), Buffer.from([0xff, 0xfe, 0x00]));
    expect(refusal(files.read({ actor, commandId: command(), target, path: "binary.bin" }))).toBe(
      "notText",
    );
  }),
);

test("a stale generation refuses the read, the write and the editor", { timeout: 30000 }, () =>
  fixture(async ({ root, target, actor, files, events, save }) => {
    writeFileSync(join(root, "kept.txt"), "sentinel");
    const stale = v.parse(WorkspaceTargetSchema, {
      ...target,
      generation: String(BigInt(target.generation) + 1n),
    });
    expect(
      refusal(files.read({ actor, commandId: command(), target: stale, path: "kept.txt" })),
    ).toBe("bindingUnavailable");
    expect(
      refusal(
        await save(
          "kept.txt",
          "changed",
          { kind: "complete", digest: sha256(Buffer.from("sentinel")) },
          stale,
        ),
      ),
    ).toBe("bindingUnavailable");
    expect(
      refusal(
        await files.openEditor({
          actor,
          commandId: command(),
          launcher: null,
          target: stale,
          path: "kept.txt",
          line: 1,
          column: 1,
        }),
      ),
    ).toBe("bindingUnavailable");
    expect(readFileSync(join(root, "kept.txt"), "utf8")).toBe("sentinel");
    expect(events).toEqual([]);
  }),
);

test("traversal and links that leave the root are refused", { timeout: 30000 }, () =>
  fixture(async ({ dir, root, target, actor, files, events, save }) => {
    const outside = join(dir, "outside");
    mkdirSync(outside);
    writeFileSync(join(outside, "sentinel.txt"), "outside sentinel");
    mkdirSync(join(root, "inner"));
    writeFileSync(join(root, "inner", "ok.txt"), "inside");
    // A directory junction needs no privilege on Windows and is an ordinary link elsewhere.
    symlinkSync(outside, join(root, "escape"), "junction");
    symlinkSync(join(dir, "gone"), join(root, "dangling"), "junction");
    symlinkSync(join(root, "inner"), join(root, "alias"), "junction");
    expect(locateInRoot(root, "../outside/sentinel.txt")).toEqual({
      kind: "refused",
      reason: "outsideRoot",
    });
    expect(locateInRoot(root, "inner/../../outside")).toMatchObject({ reason: "outsideRoot" });
    expect(locateInRoot(root, join(outside, "sentinel.txt"))).toMatchObject({
      reason: "outsideRoot",
    });
    expect(
      refusal(files.read({ actor, commandId: command(), target, path: "escape/sentinel.txt" })),
    ).toBe("outsideRoot");
    const known = { kind: "complete", digest: sha256(Buffer.from("outside sentinel")) } as const;
    expect(refusal(await save("escape/sentinel.txt", "overwritten", known))).toBe("outsideRoot");
    expect(refusal(await save("escape/new.txt", "created", { kind: "absent" }))).toBe(
      "outsideRoot",
    );
    expect(refusal(await save("dangling/new.txt", "created", { kind: "absent" }))).toBe(
      "danglingLink",
    );
    expect(refusal(await save("missing/new.txt", "created", { kind: "absent" }))).toBe("missing");
    expect(readFileSync(join(outside, "sentinel.txt"), "utf8")).toBe("outside sentinel");
    expect(events).toEqual([]);
    // A link that stays inside the root reads the file it names.
    expect(
      accepted(
        files.read({ actor, commandId: command(), target, path: "alias/ok.txt" }),
        "fileRead",
      ).file,
    ).toMatchObject({ kind: "complete", text: "inside" });
    const names = accepted(
      files.list({ actor, commandId: command(), target, directory: null, after: null }),
      "directoryListed",
    ).directory.entries.map((entry) => entry.name);
    expect(names).toEqual(["alias", "inner"]);
  }),
);

test("a stale digest preserves the current file", { timeout: 30000 }, () =>
  fixture(async ({ root, target, actor, files, events, save }) => {
    const first = "héllo wörld\n";
    const created = accepted(
      await save("draft.txt", first, { kind: "absent" }),
      "fileWritten",
    ).write;
    expect(created).toMatchObject({
      kind: "verified",
      bytes: Buffer.byteLength(first),
      digest: sha256(Buffer.from(first)),
    });
    expect(readFileSync(join(root, "draft.txt")).equals(Buffer.from(first))).toBe(true);
    const read = accepted(
      files.read({ actor, commandId: command(), target, path: "draft.txt" }),
      "fileRead",
    ).file;
    if (read.kind !== "complete") throw Error("Expected the complete file");
    expect(read).toMatchObject({ text: first, bytes: Buffer.byteLength(first) });
    const second = "second ✓\r\n";
    const overwritten = accepted(
      await save("draft.txt", second, { kind: "complete", digest: read.digest }),
      "fileWritten",
    ).write;
    expect(overwritten).toMatchObject({ kind: "verified", bytes: Buffer.byteLength(second) });
    const stale = accepted(
      await save("draft.txt", "third", { kind: "complete", digest: read.digest }),
      "fileWritten",
    ).write;
    expect(stale).toMatchObject({ kind: "conflict", reason: "digestMismatch" });
    expect(
      accepted(await save("draft.txt", "fourth", { kind: "absent" }), "fileWritten").write,
    ).toMatchObject({ kind: "conflict", reason: "exists" });
    expect(readFileSync(join(root, "draft.txt")).equals(Buffer.from(second))).toBe(true);
    // Only the two saves that reached the filesystem crossed the write boundary.
    expect(events.map((event) => (event.kind === "write" ? event.bytes : null))).toEqual([
      Buffer.byteLength(first),
      Buffer.byteLength(second),
    ]);
    const bytes = new TextEncoder().encode("declared");
    expect(
      refusal(
        await files.write({
          actor,
          commandId: command(),
          target,
          path: "other.txt",
          text: "declared",
          bytes: bytes.length + 1,
          digest: sha256(bytes),
          expected: { kind: "absent" },
        }),
      ),
    ).toBe("contentMismatch");
    // The same command ID returns the first outcome and does not write twice.
    const id = command();
    const request = {
      actor,
      commandId: id,
      target,
      path: "once.txt",
      text: "once",
      bytes: 4,
      digest: sha256(Buffer.from("once")),
      expected: { kind: "absent" as const },
    };
    const once = await files.write(request);
    expect(await files.write(request)).toEqual(once);
    expect(await files.write({ ...request, path: "twice.txt" })).toMatchObject({
      kind: "rejected",
      failure: { kind: "idConflict" },
    });
    expect(events.filter((event) => event.kind === "write")).toHaveLength(3);
    expect(
      await files.write({
        ...request,
        commandId: command(),
        actor: { ...actor, allows: (right) => right !== "workspace.change" },
      }),
    ).toMatchObject({ kind: "rejected", failure: { kind: "missingPermission" } });
  }),
);

test("the editor receives the verified path and one-based location", { timeout: 30000 }, () =>
  fixture(async ({ root, target, actor, files, events }) => {
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src", "notes.txt"), "one\ntwo\nthr needle\n");
    const spawned: { command: EditorCommand; cwd: string }[] = [];
    let outcome: EditorOutcome = { kind: "launched" };
    const launcher: HostEditorLauncher = {
      command: ({ path, line, column }) => ({
        executable: "fixture-editor",
        argv: ["--wait", path, String(line), String(column)],
      }),
      async spawn(command, cwd) {
        spawned.push({ command, cwd });
        return outcome;
      },
    };
    const open = (path: string, commandId = command()) =>
      files.openEditor({ actor, commandId, launcher, target, path, line: 3, column: 5 });
    const id = command();
    const launch = accepted(await open("src/notes.txt", id), "editorLaunch").launch;
    expect(launch).toEqual({
      target,
      path: "src/notes.txt",
      line: 3,
      column: 5,
      outcome: { kind: "launched" },
    });
    const real = join(root, "src", "notes.txt");
    expect(spawned).toEqual([
      { command: { executable: "fixture-editor", argv: ["--wait", real, "3", "5"] }, cwd: root },
    ]);
    expect(events).toEqual([
      {
        kind: "editorSpawn",
        commandId: id,
        executable: "fixture-editor",
        argv: ["--wait", real, "3", "5"],
        cwd: root,
      },
    ]);
    // A retry of the same command reads the first result back and opens nothing.
    expect(accepted(await open("src/notes.txt", id), "editorLaunch").launch).toEqual(launch);
    expect(refusal(await open("src/missing.txt"))).toBe("missing");
    expect(refusal(await open("src"))).toBe("notFile");
    expect(spawned).toHaveLength(1);
    outcome = { kind: "unknown", reason: "processUnconfirmed" };
    expect(accepted(await open("src/notes.txt"), "editorLaunch").launch.outcome).toEqual({
      kind: "unknown",
      reason: "processUnconfirmed",
    });
    expect(
      refusal(
        await files.openEditor({
          actor,
          commandId: command(),
          launcher: null,
          target,
          path: "src/notes.txt",
          line: 1,
          column: 1,
        }),
      ),
    ).toBe("editorUnavailable");
    expect(spawned).toHaveLength(2);
  }),
);

test("search reports one-based positions and says when it stopped early", { timeout: 30000 }, () =>
  fixture(async ({ root, target, actor, files }) => {
    mkdirSync(join(root, "docs"));
    writeFileSync(join(root, "docs", "guide.md"), "one\ntwo\nžžžžneedle and needle\n");
    writeFileSync(join(root, "zeta.txt"), "needle\n");
    const byName = accepted(
      files.search({
        actor,
        commandId: command(),
        target,
        mode: "name",
        query: "GUIDE",
        after: null,
      }),
      "workspaceMatches",
    ).search;
    expect(byName).toEqual({
      coverage: "complete",
      hits: [{ kind: "name", path: "docs/guide.md", entryKind: "file" }],
    });
    const byText = accepted(
      files.search({
        actor,
        commandId: command(),
        target,
        mode: "content",
        query: "needle",
        after: null,
      }),
      "workspaceMatches",
    ).search;
    expect(byText.coverage).toBe("complete");
    expect(byText.hits).toEqual([
      {
        kind: "content",
        path: "docs/guide.md",
        line: 3,
        column: 5,
        preview: "žžžžneedle and needle",
      },
      {
        kind: "content",
        path: "docs/guide.md",
        line: 3,
        column: 16,
        preview: "žžžžneedle and needle",
      },
      { kind: "content", path: "zeta.txt", line: 1, column: 1, preview: "needle" },
    ]);
    // An exhausted budget returns what was scanned with a cursor for the rest.
    const first = searchWorkspace(
      root,
      { mode: "content", query: "needle", after: null },
      { budgetMs: 0 },
    );
    if (!("coverage" in first) || first.coverage !== "partial")
      throw Error("Expected a partial scan");
    expect(first).toMatchObject({ reason: "timeBudget", hits: [{ path: "docs/guide.md" }, {}] });
    const rest = searchWorkspace(
      root,
      { mode: "content", query: "needle", after: first.next },
      { budgetMs: 0 },
    );
    expect(rest).toEqual({
      coverage: "complete",
      hits: [{ kind: "content", path: "zeta.txt", line: 1, column: 1, preview: "needle" }],
    });
    expect(
      refusal(
        files.search({
          actor,
          commandId: command(),
          target,
          mode: "name",
          query: "x",
          after: "not a cursor",
        }),
      ),
    ).toBe("cursorInvalid");
    expect(dirname(join(root, "docs", "guide.md"))).toBe(join(root, "docs"));
  }),
);

test("a project that contains the state directory never exposes it", { timeout: 30000 }, () =>
  fixture(async ({ dir, root, target, actor, files }) => {
    writeFileSync(join(dir, "state", "probe.txt"), "private");
    symlinkSync(join(dir, "state"), join(root, "state-link"), "junction");
    expect(
      refusal(files.read({ actor, commandId: command(), target, path: "state-link/probe.txt" })),
    ).toBe("outsideRoot");
    expect(locateInRoot(dir, "state/probe.txt", [join(dir, "state")])).toEqual({
      kind: "refused",
      reason: "privatePath",
    });
    expect(locateInRoot(dir, "project", [join(dir, "state")])).toEqual({
      kind: "present",
      real: root,
    });
    expect(refusal(files.read({ actor, commandId: command(), target, path: "." }))).toBe("notFile");
  }),
);

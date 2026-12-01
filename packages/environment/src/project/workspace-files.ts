import { createHash } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  ftruncateSync,
  lstatSync,
  openSync,
  readdirSync,
  readSync,
  realpathSync,
  statSync,
  writeSync,
} from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import * as v from "valibot";
import {
  CommandReceiptSchema,
  REQUEST_METHODS,
  WORKSPACE_FILE_READ_LIMIT_BYTES,
  canonicalJson,
  workspaceAuthorizationTarget,
  type AuthorizationTarget,
  type CommandId,
  type CommandReceipt,
  type PermissionItem,
  type RequestMethodDefinition,
  type RequestResult,
  type SignedRequest,
  type WorkspaceDirectory,
  type WorkspaceEditorLaunch,
  type WorkspaceFileRead,
  type WorkspaceRefusal,
  type WorkspaceSearchResult,
  type WorkspaceTarget,
  type WorkspaceWriteResult,
} from "@kraka/protocol";
import { checkCommand, recordCommand, type LocalActor } from "../store/command-receipts";
import type { FirstSendStore } from "../store/first-send-store";
import { resolveWorkspaceTarget } from "../git/git-workspace";

type Payload<M extends SignedRequest["method"]> = Extract<SignedRequest, { method: M }>["payload"];
type Operation = WorkspaceRefusal["operation"];
type Reason = WorkspaceRefusal["reason"];
type Refused = { kind: "refused"; reason: Reason };
type Entry = WorkspaceDirectory["entries"][number];
type Hit = WorkspaceSearchResult["hits"][number];

export const workspaceFileTables =
  "CREATE TABLE IF NOT EXISTS workspace_writes(actor TEXT NOT NULL, command TEXT NOT NULL, intent TEXT NOT NULL, PRIMARY KEY(actor,command));";

/** One listing or search page. A longer result continues from its cursor. */
export const WORKSPACE_PAGE_ENTRIES = 1_000;
export const WORKSPACE_SEARCH_PAGE_HITS = 500;
export const WORKSPACE_SEARCH_BUDGET_MS = 250;
export const WORKSPACE_SEARCH_FILE_HITS = 100;
const SEARCH_PREVIEW_CODE_POINTS = 200;
const WALK_ENTRY_BUDGET = 50_000;

export type EditorCommand = { executable: string; argv: string[] };
export type EditorOutcome =
  | { kind: "launched" }
  | { kind: "unknown"; reason: string }
  | { kind: "failed" };
/** The daemon owns the configured editor. The environment hands it one verified location. */
export interface HostEditorLauncher {
  /** Path, line and column stay separate arguments. A host without an editor returns null. */
  command(location: { path: string; line: number; column: number }): EditorCommand | null;
  spawn(command: EditorCommand, cwd: string): Promise<EditorOutcome>;
}
/** Emitted at the filesystem write boundary and at editor spawn, scoped to the command. */
export type WorkspaceFileEvent =
  | { kind: "write"; commandId: CommandId; path: string; bytes: number }
  | { kind: "editorSpawn"; commandId: CommandId; executable: string; argv: string[]; cwd: string };

const refused = (reason: Reason): Refused => ({ kind: "refused", reason });
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const ordinal = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const errorCode = (error: unknown) =>
  error && typeof error === "object" && "code" in error ? String(error.code) : "";

function within(root: string, real: string) {
  const rel = relative(root, real);
  return rel === "" || (rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel));
}

type Located =
  | { kind: "present"; real: string }
  | { kind: "absent"; parent: string; name: string }
  | Refused;

/**
 * Resolve one relative path under a real root. Every existing component is checked by its real
 * location, so a link or junction is followed only while its target stays inside the root.
 */
export function locateInRoot(
  root: string,
  path: string | null,
  excluded: readonly string[] = [],
): Located {
  const parts = (path ?? "").split(/[/\\]/).filter((part) => part !== "" && part !== ".");
  if (path !== null && (isAbsolute(path) || /^[A-Za-z]:/.test(path) || parts.includes("..")))
    return refused("outsideRoot");
  let current = root;
  for (const [index, name] of parts.entries()) {
    const candidate = join(current, name);
    let real: string;
    try {
      real = realpathSync.native(candidate);
    } catch (error) {
      // Hosts report an unresolvable link with different codes. The entry itself decides:
      // one that exists without a real location is a dangling link.
      try {
        lstatSync(candidate);
      } catch (absent) {
        if (errorCode(absent) !== "ENOENT" && errorCode(absent) !== "ENOTDIR")
          return refused("unreadable");
        return index === parts.length - 1
          ? { kind: "absent", parent: current, name }
          : refused("missing");
      }
      const denied = errorCode(error) === "EACCES" || errorCode(error) === "EPERM";
      return refused(denied ? "unreadable" : "danglingLink");
    }
    if (!within(root, real)) return refused("outsideRoot");
    if (excluded.some((hidden) => within(hidden, real))) return refused("privatePath");
    current = real;
  }
  return { kind: "present", real: current };
}

/** Largest prefix of at most `limit` bytes that does not end inside a UTF-8 sequence. */
export function utf8PrefixLength(bytes: Uint8Array, limit: number) {
  const end = Math.min(bytes.length, limit);
  if (end === bytes.length || end === 0) return end;
  let start = end - 1;
  while (start > 0 && end - start < 4 && ((bytes[start] ?? 0) & 0xc0) === 0x80) start--;
  const lead = bytes[start] ?? 0;
  const length =
    lead < 0x80
      ? 1
      : (lead & 0xe0) === 0xc0
        ? 2
        : (lead & 0xf0) === 0xe0
          ? 3
          : (lead & 0xf8) === 0xf0
            ? 4
            : 1;
  return start + length > end ? start : end;
}

function decodeText(bytes: Uint8Array) {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}

const readFlags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0);

/** Read up to `limit` bytes through one handle. The reported total is that handle's size. */
function readBytes(real: string, limit: number) {
  const fd = openSync(real, readFlags);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) return null;
    const bytes = new Uint8Array(Math.min(stat.size, limit));
    let read = 0;
    while (read < bytes.length) {
      const count = readSync(fd, bytes, read, bytes.length - read, read);
      if (count === 0) break;
      read += count;
    }
    return { bytes: bytes.subarray(0, read), total: Math.max(stat.size, read) };
  } finally {
    closeSync(fd);
  }
}

function cursorAfter(after: string | null) {
  if (after === null) return null;
  try {
    const parsed = v.safeParse(
      v.strictObject({ kind: v.picklist(["directory", "file"]), name: v.string() }),
      JSON.parse(Buffer.from(after, "base64url").toString("utf8")),
    );
    return parsed.success ? parsed.output : undefined;
  } catch {
    return undefined;
  }
}
const cursorFor = (entry: { kind: "directory" | "file"; name: string }) =>
  Buffer.from(JSON.stringify({ kind: entry.kind, name: entry.name })).toString("base64url");
const entryOrder = (a: Entry, b: Entry) =>
  a.kind === b.kind ? ordinal(a.name, b.name) : a.kind === "directory" ? -1 : 1;

/** One directory level. A link is classified by its target only when that target stays in bounds. */
function listLevel(
  real: string,
  after: string | null,
  bounds: string | null,
  excluded: readonly string[],
): WorkspaceDirectory | Refused {
  const from = cursorAfter(after);
  if (from === undefined) return refused("cursorInvalid");
  let names: import("node:fs").Dirent[];
  try {
    if (!statSync(real).isDirectory()) return refused("notDirectory");
    names = readdirSync(real, { withFileTypes: true });
  } catch (error) {
    return refused(errorCode(error) === "ENOENT" ? "missing" : "unreadable");
  }
  const entries: Entry[] = [];
  for (const item of names) {
    const candidate = join(real, item.name);
    let kind: Entry["kind"] | null = item.isFile() ? "file" : null;
    if (!kind) {
      try {
        const target = realpathSync.native(candidate);
        if (bounds !== null && !within(bounds, target)) continue;
        if (excluded.some((hidden) => within(hidden, target))) continue;
        const stat = statSync(target);
        kind = stat.isDirectory() ? "directory" : stat.isFile() ? "file" : null;
      } catch {
        kind = null;
      }
    } else if (excluded.some((hidden) => within(hidden, candidate))) continue;
    if (kind) entries.push({ name: item.name, kind });
  }
  entries.sort(entryOrder);
  const rest = from ? entries.filter((entry) => entryOrder(entry, from) > 0) : entries;
  const page = rest.slice(0, WORKSPACE_PAGE_ENTRIES);
  const last = page.at(-1);
  return { entries: page, next: last && rest.length > page.length ? cursorFor(last) : null };
}

export function listWorkspaceDirectory(
  root: string,
  directory: string | null,
  after: string | null,
  excluded: readonly string[] = [],
): WorkspaceDirectory | Refused {
  const located = locateInRoot(root, directory, excluded);
  if (located.kind === "refused") return located;
  if (located.kind === "absent") return refused("missing");
  return listLevel(located.real, after, root, excluded);
}

/** Host browsing reports names and kinds only. It never opens a file. */
export function listHostDirectory(
  directory: string,
  after: string | null,
  excluded: readonly string[] = [],
): WorkspaceDirectory | Refused {
  if (!isAbsolute(directory)) return refused("notDirectory");
  let real: string;
  try {
    real = realpathSync.native(directory);
  } catch (error) {
    return refused(errorCode(error) === "ENOENT" ? "missing" : "unreadable");
  }
  if (excluded.some((hidden) => within(hidden, real))) return refused("privatePath");
  return listLevel(real, after, null, excluded);
}

export function readWorkspaceFile(
  root: string,
  address: Payload<"workspace.readFile">,
  options: { excluded?: readonly string[]; recheck?: () => boolean } = {},
): WorkspaceFileRead | Refused {
  const located = locateInRoot(root, address.path, options.excluded);
  if (located.kind === "refused") return located;
  if (located.kind === "absent") return refused("missing");
  if (options.recheck && !options.recheck()) return refused("bindingUnavailable");
  let content: ReturnType<typeof readBytes>;
  try {
    if (!statSync(located.real).isFile()) return refused("notFile");
    // Bytes past the limit let the prefix end on a complete character.
    content = readBytes(located.real, WORKSPACE_FILE_READ_LIMIT_BYTES + 4);
  } catch (error) {
    return refused(errorCode(error) === "ENOENT" ? "missing" : "unreadable");
  }
  if (!content) return refused("notFile");
  if (content.total <= WORKSPACE_FILE_READ_LIMIT_BYTES) {
    const text = decodeText(content.bytes);
    return text === null
      ? refused("notText")
      : {
          kind: "complete",
          ...address,
          text,
          bytes: content.bytes.length,
          digest: sha256(content.bytes),
        };
  }
  const length = utf8PrefixLength(content.bytes, WORKSPACE_FILE_READ_LIMIT_BYTES);
  const prefix = decodeText(content.bytes.subarray(0, length));
  return prefix === null
    ? refused("notText")
    : { kind: "truncated", ...address, prefix, readBytes: length, totalBytes: content.total };
}

type Candidates = { files: string[]; walked: "git" | "complete" | "budget" };

function gitFiles(root: string): string[] | null {
  const result = Bun.spawnSync(
    ["git", "-C", root, "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    {
      stdout: "pipe",
      stderr: "ignore",
      timeout: 10_000,
      env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0" },
    },
  );
  if (result.exitCode !== 0) return null;
  return result.stdout.toString().split("\0").filter(Boolean);
}

function walkFiles(root: string): Candidates {
  const files: string[] = [];
  const pending = [""];
  let seen = 0;
  for (let directory = pending.pop(); directory !== undefined; directory = pending.pop()) {
    let names: import("node:fs").Dirent[];
    try {
      names = readdirSync(join(root, directory), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const item of names) {
      if (++seen > WALK_ENTRY_BUDGET) return { files: files.sort(ordinal), walked: "budget" };
      const path = directory ? directory + "/" + item.name : item.name;
      // A checkout's Git directory, or the file that points to it, is never a search candidate.
      if (item.name === ".git") continue;
      if (item.isDirectory()) pending.push(path);
      else if (item.isFile() || item.isSymbolicLink()) files.push(path);
    }
  }
  return { files: files.sort(ordinal), walked: "complete" };
}

/** Tracked files and new files Git does not ignore. A directory outside Git is walked instead. */
function candidates(root: string): Candidates {
  const listed = gitFiles(root);
  return listed ? { files: [...new Set(listed)].sort(ordinal), walked: "git" } : walkFiles(root);
}

function searchCursor(after: string | null) {
  if (after === null) return null;
  try {
    const parsed = v.safeParse(
      v.strictObject({ path: v.string() }),
      JSON.parse(Buffer.from(after, "base64url").toString("utf8")),
    );
    return parsed.success ? parsed.output.path : undefined;
  } catch {
    return undefined;
  }
}
const searchNext = (path: string) => Buffer.from(JSON.stringify({ path })).toString("base64url");

function contentHits(path: string, text: string, query: string) {
  const hits: Hit[] = [];
  let limited = false;
  let lineStart = 0;
  let line = 1;
  let from = 0;
  for (let at = text.indexOf(query, from); at !== -1; at = text.indexOf(query, from)) {
    for (let next = text.indexOf("\n", lineStart); next !== -1 && next < at; ) {
      lineStart = next + 1;
      line++;
      next = text.indexOf("\n", lineStart);
    }
    if (hits.length === WORKSPACE_SEARCH_FILE_HITS) {
      limited = true;
      break;
    }
    const end = text.indexOf("\n", at);
    const whole = text.slice(lineStart, end === -1 ? text.length : end).replace(/\r$/, "");
    hits.push({
      kind: "content",
      path,
      line,
      column: Array.from(text.slice(lineStart, at)).length + 1,
      preview: Array.from(whole).slice(0, SEARCH_PREVIEW_CODE_POINTS).join(""),
    });
    from = at + Math.max(query.length, 1);
  }
  return { hits, limited };
}

export function searchWorkspace(
  root: string,
  request: Pick<Payload<"workspace.search">, "mode" | "query" | "after">,
  options: { excluded?: readonly string[]; budgetMs?: number; now?: () => number } = {},
): WorkspaceSearchResult | Refused {
  const after = searchCursor(request.after);
  if (after === undefined) return refused("cursorInvalid");
  const now = options.now ?? (() => performance.now());
  const deadline = now() + (options.budgetMs ?? WORKSPACE_SEARCH_BUDGET_MS);
  const found = candidates(root);
  const reasons = new Set<string>();
  if (found.walked === "budget") reasons.add("scanBudget");
  const hits: Hit[] = [];
  let next: string | null = null;
  if (request.mode === "name") {
    const needle = request.query.toLowerCase();
    const directories = new Set<string>();
    for (const file of found.files)
      for (let cut = file.lastIndexOf("/"); cut > 0; cut = file.lastIndexOf("/", cut - 1))
        directories.add(file.slice(0, cut));
    const names = [
      ...[...directories].map((path) => ({ path, entryKind: "directory" as const })),
      ...found.files.map((path) => ({ path, entryKind: "file" as const })),
    ].sort((a, b) => ordinal(a.path, b.path) || ordinal(a.entryKind, b.entryKind));
    for (const name of names) {
      if (after !== null && ordinal(name.path, after) <= 0) continue;
      if (!name.path.toLowerCase().includes(needle)) continue;
      if (hits.length === WORKSPACE_SEARCH_PAGE_HITS) {
        next = searchNext(hits.at(-1)?.path ?? name.path);
        reasons.add("pageLimit");
        break;
      }
      hits.push({ kind: "name", ...name });
    }
  } else {
    let scanned: string | null = null;
    for (const file of found.files) {
      if (after !== null && ordinal(file, after) <= 0) continue;
      // Every call scans at least one file, so following the cursor always finishes.
      if (scanned !== null && (now() >= deadline || hits.length >= WORKSPACE_SEARCH_PAGE_HITS)) {
        next = searchNext(scanned);
        reasons.add(now() >= deadline ? "timeBudget" : "pageLimit");
        break;
      }
      scanned = file;
      const located = locateInRoot(root, file, options.excluded);
      if (located.kind !== "present") continue;
      let content: ReturnType<typeof readBytes>;
      try {
        content = readBytes(located.real, WORKSPACE_FILE_READ_LIMIT_BYTES + 4);
      } catch {
        reasons.add("unreadableFile");
        continue;
      }
      if (!content || content.bytes.subarray(0, 8_000).includes(0)) continue;
      const text = decodeText(
        content.bytes.subarray(0, utf8PrefixLength(content.bytes, WORKSPACE_FILE_READ_LIMIT_BYTES)),
      );
      if (text === null) continue;
      if (content.total > WORKSPACE_FILE_READ_LIMIT_BYTES) reasons.add("fileTruncated");
      const matched = contentHits(file, text, request.query);
      if (matched.limited) reasons.add("fileMatchLimit");
      hits.push(...matched.hits);
    }
  }
  return reasons.size
    ? { coverage: "partial", hits, next, reason: [...reasons].sort().join(",") }
    : { coverage: "complete", hits };
}

type WriteOutcome = WorkspaceWriteResult | Refused;

function readWhole(real: string) {
  const content = readBytes(real, Number.MAX_SAFE_INTEGER);
  return content && content.bytes.length === content.total ? content.bytes : null;
}

function verifySaved(
  real: string,
  address: { target: WorkspaceTarget; path: string },
  want: Uint8Array,
  digest: string,
): WorkspaceWriteResult {
  let saved: Uint8Array | null;
  try {
    saved = readWhole(real);
  } catch {
    return { kind: "unknown", ...address, reason: "readBackFailed" };
  }
  return saved && saved.length === want.length && sha256(saved) === digest
    ? { kind: "verified", ...address, digest, bytes: saved.length }
    : { kind: "unknown", ...address, reason: "readBackMismatch" };
}

function writeAll(fd: number, bytes: Uint8Array) {
  let written = 0;
  while (written < bytes.length) written += writeSync(fd, bytes, written, bytes.length - written);
  fsyncSync(fd);
}

/**
 * Create only an absent file and overwrite only the file whose complete digest was read.
 * The result is `verified` only after the saved bytes are read back.
 */
export function writeWorkspaceFile(
  root: string,
  request: Payload<"workspace.writeFile">,
  options: {
    excluded?: readonly string[];
    recheck?: () => boolean;
    beforeWrite?: (real: string, bytes: number) => void;
  } = {},
): WriteOutcome {
  const address = { target: request.target, path: request.path };
  const bytes = new TextEncoder().encode(request.text);
  if (bytes.length !== request.bytes || sha256(bytes) !== request.digest)
    return refused("contentMismatch");
  const located = locateInRoot(root, request.path, options.excluded);
  if (located.kind === "refused") return located;
  const conflict = (reason: string): WorkspaceWriteResult => ({
    kind: "conflict",
    ...address,
    reason,
  });
  if (located.kind === "absent") {
    if (request.expected.kind !== "absent") return conflict("missing");
    if (options.recheck && !options.recheck()) return refused("bindingUnavailable");
    const real = join(located.parent, located.name);
    options.beforeWrite?.(real, bytes.length);
    let fd: number;
    try {
      fd = openSync(real, "wx", 0o644);
    } catch (error) {
      return errorCode(error) === "EEXIST" ? conflict("exists") : refused("unreadable");
    }
    try {
      writeAll(fd, bytes);
    } catch {
      return { kind: "unknown", ...address, reason: "writeFailed" };
    } finally {
      closeSync(fd);
    }
    return verifySaved(real, address, bytes, request.digest);
  }
  if (request.expected.kind === "absent") return conflict("exists");
  let before: import("node:fs").Stats;
  let current: Uint8Array | null;
  try {
    before = statSync(located.real);
    if (!before.isFile()) return refused("notFile");
    current = readWhole(located.real);
  } catch {
    return refused("unreadable");
  }
  if (!current || sha256(current) !== request.expected.digest) return conflict("digestMismatch");
  if (options.recheck && !options.recheck()) return refused("bindingUnavailable");
  options.beforeWrite?.(located.real, bytes.length);
  let fd: number;
  try {
    fd = openSync(located.real, constants.O_WRONLY | (constants.O_NOFOLLOW ?? 0));
  } catch {
    return refused("unreadable");
  }
  try {
    const opened = fstatSync(fd);
    // Windows reports no stable file identity through this call, so the type check stands alone there.
    const same =
      process.platform === "win32" || (opened.ino === before.ino && opened.dev === before.dev);
    if (!opened.isFile() || !same) return conflict("replaced");
    try {
      ftruncateSync(fd, 0);
      let written = 0;
      while (written < bytes.length)
        written += writeSync(fd, bytes, written, bytes.length - written, written);
      fsyncSync(fd);
    } catch {
      return { kind: "unknown", ...address, reason: "writeFailed" };
    }
  } finally {
    closeSync(fd);
  }
  return verifySaved(located.real, address, bytes, request.digest);
}

function rejected(commandId: CommandId, failure: unknown): CommandReceipt {
  return v.parse(CommandReceiptSchema, { kind: "rejected", commandId, failure });
}
function accepted(commandId: CommandId, result: RequestResult): CommandReceipt {
  return v.parse(CommandReceiptSchema, { kind: "accepted", commandId, result });
}

type Call<M extends SignedRequest["method"]> = {
  actor: LocalActor;
  commandId: CommandId;
} & Payload<M>;

export class WorkspaceFiles {
  /** A fixture or host log observes the write boundary and editor spawn. */
  observe?: (event: WorkspaceFileEvent) => void;
  private readonly turns = new Map<string, Promise<unknown>>();
  constructor(private readonly store: FirstSendStore) {}

  /**
   * Environment databases, device credentials and secrets never appear in a listing or a read.
   * A managed checkout lives under the state directory and is itself the authorized root.
   */
  private excluded(root?: string) {
    let state = this.store.writer.stateDirectory;
    try {
      state = realpathSync.native(state);
    } catch {}
    return root !== undefined && within(state, root) ? [] : [state];
  }
  private allowed(actor: LocalActor, target: AuthorizationTarget, rights: PermissionItem[]) {
    return rights.find(
      (right) =>
        actor.environmentId !== this.store.writer.environmentId || !actor.allows(right, target),
    );
  }
  private refusal(commandId: CommandId, operation: Operation, reason: Reason) {
    return rejected(commandId, { kind: "workspaceRefused", operation, reason });
  }
  private view(
    call: { actor: LocalActor; commandId: CommandId; target: WorkspaceTarget },
    operation: Operation,
    run: (root: string, recheck: () => boolean) => RequestResult | Refused,
  ): CommandReceipt {
    const { actor, commandId, target } = call;
    const authorization = workspaceAuthorizationTarget(target);
    const missing = this.allowed(actor, authorization, ["thread.view"]);
    if (missing)
      return rejected(commandId, {
        kind: "missingPermission",
        permission: missing,
        target: authorization,
      });
    const resolved = resolveWorkspaceTarget(this.store, target);
    if (!resolved) return this.refusal(commandId, operation, "bindingUnavailable");
    const recheck = () =>
      !this.allowed(actor, authorization, ["thread.view"]) &&
      resolveWorkspaceTarget(this.store, target)?.directory === resolved.directory;
    const result = run(resolved.directory, recheck);
    return result.kind === "refused"
      ? this.refusal(commandId, operation, result.reason)
      : accepted(commandId, result);
  }

  listHost({ actor, commandId, directory, after }: Call<"host.listDirectory">): CommandReceipt {
    const target = { kind: "environment", environmentId: this.store.writer.environmentId } as const;
    // An executor's grant covers its own thread. It never browses the host.
    const missing = actor.executor ? "thread.view" : this.allowed(actor, target, ["thread.view"]);
    if (missing)
      return rejected(commandId, { kind: "missingPermission", permission: missing, target });
    const listed = listHostDirectory(directory, after, this.excluded());
    return "entries" in listed
      ? accepted(commandId, { kind: "directoryListed", directory: listed })
      : this.refusal(commandId, "hostList", listed.reason);
  }

  list({ actor, commandId, target, directory, after }: Call<"workspace.list">): CommandReceipt {
    return this.view({ actor, commandId, target }, "list", (root) => {
      const listed = listWorkspaceDirectory(root, directory, after, this.excluded(root));
      return "entries" in listed ? { kind: "directoryListed", directory: listed } : listed;
    });
  }

  read({ actor, commandId, target, path }: Call<"workspace.readFile">): CommandReceipt {
    return this.view({ actor, commandId, target }, "read", (root, recheck) => {
      const file = readWorkspaceFile(
        root,
        { target, path },
        { excluded: this.excluded(root), recheck },
      );
      return file.kind === "refused" ? file : { kind: "fileRead", file };
    });
  }

  search({
    actor,
    commandId,
    target,
    mode,
    query,
    after,
  }: Call<"workspace.search">): CommandReceipt {
    return this.view({ actor, commandId, target }, "search", (root) => {
      const search = searchWorkspace(
        root,
        { mode, query, after },
        { excluded: this.excluded(root) },
      );
      return "coverage" in search ? { kind: "workspaceMatches", search } : search;
    });
  }

  /** Writes to one file in one directory run in order inside this environment. */
  private inTurn<T>(key: string, run: () => Promise<T>): Promise<T> {
    const turn = (this.turns.get(key) ?? Promise.resolve()).then(run, run);
    const settled = turn.then(
      () => {},
      () => {},
    );
    this.turns.set(key, settled);
    void settled.then(() => {
      if (this.turns.get(key) === settled) this.turns.delete(key);
    });
    return turn;
  }

  private command(
    call: { actor: LocalActor; commandId: CommandId; target: WorkspaceTarget },
    method: RequestMethodDefinition,
    operation: Operation,
    intent: unknown,
    run: (
      root: string,
      recheck: () => boolean,
    ) => Promise<RequestResult | Refused> | RequestResult | Refused,
    key: (root: string) => string,
  ): Promise<CommandReceipt> | CommandReceipt {
    const { actor, commandId, target } = call;
    const authorization = workspaceAuthorizationTarget(target);
    const context = { actor, transaction: this.store, commandId };
    const rights: PermissionItem[] = ["thread.view"];
    const checked = checkCommand(context, method, intent, authorization, rights);
    if (checked.receipt) return checked.receipt;
    const settle = (result: RequestResult | Refused) =>
      recordCommand(
        context,
        method,
        intent,
        authorization,
        () => {
          this.store.db
            .query("DELETE FROM workspace_writes WHERE actor=? AND command=?")
            .run(actor.id, commandId);
          return result.kind === "refused"
            ? this.refusal(commandId, operation, result.reason)
            : result;
        },
        rights,
      );
    const resolved = resolveWorkspaceTarget(this.store, target);
    if (!resolved) return settle(refused("bindingUnavailable"));
    const recheck = () =>
      !this.allowed(actor, authorization, [method.permission, ...rights]) &&
      resolveWorkspaceTarget(this.store, target)?.directory === resolved.directory;
    return this.inTurn(key(resolved.directory), async () => {
      const again = checkCommand(context, method, intent, authorization, rights);
      if (again.receipt) return again.receipt;
      if (!recheck()) return settle(refused("bindingUnavailable"));
      return settle(await run(resolved.directory, recheck));
    });
  }

  write({ actor, commandId, ...request }: Call<"workspace.writeFile">) {
    const { target, path, bytes, digest, expected } = request;
    // The digest stands for the text, so a receipt never stores a second copy of the file.
    const intent = { target, path, bytes, digest, expected };
    const address = { target, path };
    return this.command(
      { actor, commandId, target },
      REQUEST_METHODS.writeWorkspaceFile,
      "write",
      intent,
      (root, recheck) => {
        const saved = canonicalJson(intent);
        const interrupted = this.store.db
          .query<{ intent: string }, [string, string]>(
            "SELECT intent FROM workspace_writes WHERE actor=? AND command=?",
          )
          .get(actor.id, commandId);
        if (interrupted) {
          // An earlier attempt reached the write boundary. Verify its bytes and never write again.
          const located = locateInRoot(root, path, this.excluded(root));
          const write: WorkspaceWriteResult =
            interrupted.intent === saved && located.kind === "present"
              ? verifySaved(located.real, address, new TextEncoder().encode(request.text), digest)
              : { kind: "unknown", ...address, reason: "interrupted" };
          return { kind: "fileWritten", write };
        }
        const outcome = writeWorkspaceFile(root, request, {
          excluded: this.excluded(root),
          recheck,
          beforeWrite: (real, size) => {
            this.store.db
              .query("INSERT INTO workspace_writes(actor,command,intent) VALUES(?,?,?)")
              .run(actor.id, commandId, saved);
            this.observe?.({ kind: "write", commandId, path: real, bytes: size });
          },
        });
        return outcome.kind === "refused" ? outcome : { kind: "fileWritten", write: outcome };
      },
      (root) => canonicalJson([root, path]),
    );
  }

  openEditor({
    actor,
    commandId,
    launcher,
    ...location
  }: Call<"workspace.openEditor"> & { launcher: HostEditorLauncher | null }) {
    const { target, path, line, column } = location;
    return this.command(
      { actor, commandId, target },
      REQUEST_METHODS.openWorkspaceEditor,
      "openEditor",
      location,
      async (root, recheck) => {
        const located = locateInRoot(root, path, this.excluded(root));
        if (located.kind === "refused") return located;
        if (located.kind === "absent") return refused("missing");
        try {
          if (!statSync(located.real).isFile()) return refused("notFile");
        } catch {
          return refused("missing");
        }
        const command = launcher?.command({ path: located.real, line, column });
        if (!launcher || !command) return refused("editorUnavailable");
        if (!recheck()) return refused("bindingUnavailable");
        this.observe?.({ kind: "editorSpawn", commandId, ...command, cwd: root });
        const outcome = await launcher
          .spawn(command, root)
          .catch((): EditorOutcome => ({ kind: "unknown", reason: "launcherFailed" }));
        if (outcome.kind === "failed") return refused("editorUnavailable");
        const launch: WorkspaceEditorLaunch = { target, path, line, column, outcome };
        return { kind: "editorLaunch", launch };
      },
      (root) => canonicalJson([root, "editor"]),
    );
  }
}

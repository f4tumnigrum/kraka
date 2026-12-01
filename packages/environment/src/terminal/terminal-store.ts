import {
  constants,
  closeSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dlopen, ptr } from "bun:ffi";
import { dirname, join } from "node:path";
import type { Database } from "bun:sqlite";
import * as v from "valibot";
import {
  ProcessIdentitySchema,
  TerminalGenerationSchema,
  TerminalGridSchema,
  TerminalSessionSchema,
  type ProcessIdentity,
  type TerminalAddress,
  type TerminalGrid,
  type TerminalOffset,
  type TerminalSession,
  type ThreadId,
} from "@kraka/protocol";
import {
  startTerminal,
  TERMINAL_HISTORY_LIMITS,
  transitionTerminal,
  type TerminalEvent,
} from "./terminal";
import {
  initialScan,
  indexBytes,
  offset,
  pageSchema,
  rootSchema,
  scanByte,
  stride,
  type Segment,
} from "./terminal-index";

type Root = v.InferOutput<typeof rootSchema>;
const zero = offset(0n);
const empty = (): Root => ({
  format: 1,
  head: zero,
  retainedFrom: zero,
  scan: initialScan(),
  pages: [],
});
function syncDirectory(dir: string) {
  if (process.platform === "win32") return;
  const fd = openSync(dir, "r");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}
function directory(parent: string, name: string) {
  const dir = join(parent, name);
  try {
    mkdirSync(dir, { mode: 0o700 });
    syncDirectory(parent);
  } catch (e) {
    if (!(e instanceof Error && "code" in e && e.code === "EEXIST")) throw e;
  }
  if (!lstatSync(dir).isDirectory() || realpathSync(dir) !== dir)
    throw Error("Invalid terminal directory");
  return dir;
}
const moveFile =
  process.platform === "win32"
    ? dlopen("kernel32.dll", {
        MoveFileExW: { args: ["ptr", "ptr", "u32"], returns: "i32" },
      }).symbols.MoveFileExW
    : null;
function publish(dir: string, name: string, bytes: string | Uint8Array) {
  if (realpathSync(dir) !== dir) throw Error("Redirected terminal directory");
  const tmp = join(dir, crypto.randomUUID() + ".tmp");
  const fd = openSync(tmp, "wx", 0o600);
  try {
    writeFileSync(fd, bytes);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  const dest = join(dir, name);
  if (moveFile) {
    const from = Buffer.from(tmp + "\0", "utf16le"),
      to = Buffer.from(dest + "\0", "utf16le");
    if (!moveFile(ptr(from), ptr(to), 9)) throw Error("Could not commit terminal file");
  } else renameSync(tmp, dest);
  syncDirectory(dir);
}
function read(file: string) {
  const stat = lstatSync(file);
  if (realpathSync(dirname(file)) !== dirname(file) || !stat.isFile() || stat.nlink !== 1)
    throw Error("Invalid terminal file");
  const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}
const digest = (b: Uint8Array) => new Bun.CryptoHasher("sha256").update(b).digest("hex");
const filename = (s: Segment) => s.from + "-" + s.to + ".bin";
class Journal {
  readonly dir: string;
  readonly pages: string;
  readonly segments: string;
  root: Root;
  private setRoot(root: Root) {
    const checksum = digest(Buffer.from(JSON.stringify(root)));
    publish(this.dir, "root.json", JSON.stringify({ ...root, checksum }));
  }
  private readRoot() {
    const { checksum, ...root } = v.parse(
      v.strictObject({ ...rootSchema.entries, checksum: v.string() }),
      JSON.parse(read(join(this.dir, "root.json")).toString()),
    );
    if (digest(Buffer.from(JSON.stringify(root))) !== checksum)
      throw Error("Damaged terminal index root");
    return root;
  }
  constructor(state: string, address: TerminalAddress, fresh: boolean) {
    const id = v.parse(v.pipe(v.string(), v.uuid()), address.terminalId);
    const base = directory(realpathSync(state), "terminals");
    this.dir = directory(
      directory(base, id),
      v.parse(TerminalGenerationSchema, address.generation),
    );
    this.pages = directory(this.dir, "pages");
    this.segments = directory(this.dir, "segments");
    this.root = fresh ? empty() : this.readRoot();
    if (fresh) this.setRoot(this.root);
    this.collect();
  }
  page(id: string) {
    const bytes = read(join(this.pages, id + ".json"));
    if (digest(bytes) !== id) throw Error("Damaged terminal index page");
    return v.parse(pageSchema, JSON.parse(bytes.toString()));
  }
  savePage(page: Segment[]) {
    const bytes = Buffer.from(JSON.stringify(page)),
      id = digest(bytes);
    publish(this.pages, id + ".json", bytes);
    return id;
  }
  bytes(s: Segment) {
    const b = read(join(this.segments, filename(s)));
    if (BigInt(b.length) !== BigInt(s.to) - BigInt(s.from) || digest(b) !== s.digest)
      throw Error("Damaged terminal history");
    return b;
  }
  collect() {
    const pages = new Set(this.root.pages.map((p) => p.id + ".json"));
    const segments = new Set(this.root.pages.flatMap((p) => this.page(p.id).map(filename)));
    for (const [dir, keep] of [
      [this.pages, pages],
      [this.segments, segments],
    ] as const)
      for (const f of readdirSync(dir)) if (!keep.has(f)) unlinkSync(join(dir, f));
    for (const f of readdirSync(this.dir)) if (f.endsWith(".tmp")) unlinkSync(join(this.dir, f));
  }
  safe(root: Root, minimum: bigint, lines: number) {
    for (const p of root.pages) {
      if (BigInt(p.to) <= minimum || p.lines < lines) continue;
      for (const s of this.page(p.id)) {
        const start = BigInt(s.from);
        if (BigInt(s.to) <= minimum) continue;
        const first = Math.max(0, Number(minimum - start));
        let index = Math.floor(first / stride);
        while (index + 1 < s.checkpoints.length && s.checkpoints[index + 1]!.lines < lines) index++;
        const checkpoint = s.checkpoints[index];
        if (!checkpoint) throw Error("Missing terminal index entry");
        const scan = { ...checkpoint };
        const b = this.bytes(s);
        for (let i = index * stride; i < b.length; i++) {
          if (i >= first && scan.lines >= lines && scan.mode === "text" && scan.utf === 0)
            return offset(start + BigInt(i));
          scanByte(scan, b[i]!);
        }
      }
    }
    return root.head;
  }
  append(from: TerminalOffset, data: Uint8Array) {
    if (!data.byteLength || from !== this.root.head) throw Error("Noncontiguous terminal append");
    const root: Root = { ...this.root, pages: [...this.root.pages], scan: { ...this.root.scan } };
    const obsoletePages = new Set<string>(),
      obsoleteSegments = new Set<string>();
    for (let position = 0; position < data.length; ) {
      const last = root.pages.at(-1);
      let page = last ? this.page(last.id) : [];
      const tail = page.at(-1);
      const prefix =
        tail && BigInt(tail.to) - BigInt(tail.from) < 1_000_000n ? this.bytes(tail) : null;
      let start = root.head;
      if (prefix && tail) {
        page.pop();
        start = tail.from;
        const scan = tail.checkpoints[0];
        if (!scan) throw Error("Missing terminal segment boundary");
        root.scan = { ...scan };
        obsoleteSegments.add(filename(tail));
      }
      const part = data.subarray(position, position + 1_000_000 - (prefix?.length ?? 0));
      position += part.length;
      const b = prefix ? Buffer.concat([prefix, part]) : part;
      const s: Segment = {
        from: start,
        to: offset(BigInt(start) + BigInt(b.length)),
        checkpoints: indexBytes(b, root.scan),
        digest: digest(b),
      };
      publish(this.segments, filename(s), b);
      if (page.length === 64) page = [];
      else if (last) {
        root.pages.pop();
        obsoletePages.add(last.id);
      }
      page.push(s);
      const id = this.savePage(page);
      root.pages.push({ id, from: page[0]!.from, to: s.to, lines: root.scan.lines });
      root.head = s.to;
    }
    const lower = BigInt(root.head) - BigInt(TERMINAL_HISTORY_LIMITS.bytes);
    root.retainedFrom = this.safe(
      root,
      lower > BigInt(root.retainedFrom) ? lower : BigInt(root.retainedFrom),
      root.scan.lines - TERMINAL_HISTORY_LIMITS.lines,
    );
    while (root.pages.length && BigInt(root.pages[0]!.to) <= BigInt(root.retainedFrom)) {
      const p = root.pages.shift()!;
      obsoletePages.add(p.id);
      for (const s of this.page(p.id)) obsoleteSegments.add(filename(s));
    }
    if (root.pages[0] && BigInt(root.pages[0].from) < BigInt(root.retainedFrom)) {
      const p = root.pages[0],
        prev = this.page(p.id);
      const retained = prev.filter((s) => BigInt(s.to) > BigInt(root.retainedFrom));
      if (retained.length !== prev.length) {
        const id = this.savePage(retained);
        root.pages[0] = { ...p, id, from: retained[0]!.from };
        obsoletePages.add(p.id);
        for (const s of prev.slice(0, prev.length - retained.length))
          obsoleteSegments.add(filename(s));
      }
    }
    this.setRoot(root);
    this.root = root;
    for (const id of obsoletePages) unlinkSync(join(this.pages, id + ".json"));
    for (const f of obsoleteSegments) unlinkSync(join(this.segments, f));
    return root.head;
  }
  range(from: TerminalOffset, to: TerminalOffset) {
    const a = BigInt(from),
      b = BigInt(to);
    if (a < BigInt(this.root.retainedFrom) || b > BigInt(this.root.head) || b < a)
      throw Error("Unavailable terminal range");
    const parts: Buffer[] = [];
    for (const p of this.root.pages) {
      if (BigInt(p.to) <= a || BigInt(p.from) >= b) continue;
      for (const s of this.page(p.id)) {
        if (BigInt(s.to) <= a || BigInt(s.from) >= b) continue;
        parts.push(
          this.bytes(s).subarray(
            Math.max(0, Number(a - BigInt(s.from))),
            Number(b - BigInt(s.from)),
          ),
        );
      }
    }
    const result = Buffer.concat(parts);
    if (BigInt(result.length) !== b - a) throw Error("Incomplete terminal history");
    return result;
  }
}
export function terminalSchema(db: Database) {
  db.run(
    "CREATE TABLE IF NOT EXISTS terminal_generations(id TEXT NOT NULL, generation TEXT NOT NULL, thread TEXT NOT NULL, session TEXT NOT NULL, grid TEXT NOT NULL, current INTEGER NOT NULL, launch TEXT NOT NULL, user_closed INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(id,generation))",
  );
  db.run(
    "CREATE UNIQUE INDEX IF NOT EXISTS terminal_current ON terminal_generations(id) WHERE current=1",
  );
}
export class TerminalLogStore {
  private readonly active = new Map<string, Journal>();
  constructor(
    private readonly db: Database,
    private readonly state: string,
  ) {}
  private journal(a: TerminalAddress, fresh = false) {
    const key = a.terminalId + "/" + a.generation;
    let j = this.active.get(key);
    if (fresh || !j) {
      j = new Journal(this.state, a, fresh);
      this.active.set(key, j);
    }
    return j;
  }
  readIndex(a: TerminalAddress) {
    const { head, retainedFrom, pages } = this.journal(a).root;
    return {
      address: { threadId: a.threadId, terminalId: a.terminalId, generation: a.generation },
      head,
      retainedFrom,
      tailPage: pages.at(-1)?.id ?? null,
    };
  }
  safeHead(a: TerminalAddress) {
    const s = this.journal(a).root.scan;
    return s.mode === "text" && s.utf === 0;
  }
  snapshotFrom(a: TerminalAddress, after: TerminalOffset) {
    const j = this.journal(a),
      min = BigInt(j.root.head) - 524288n;
    const floor = [min, BigInt(after), BigInt(j.root.retainedFrom)].reduce((x, y) =>
      x > y ? x : y,
    );
    return j.safe(j.root, floor, 0);
  }
  readRange(a: TerminalAddress, from: TerminalOffset, to: TerminalOffset) {
    return this.journal(a).range(from, to);
  }
  append(a: TerminalAddress, from: TerminalOffset, bytes: Uint8Array) {
    const session = this.get(a);
    if (session?.kind !== "running") throw Error("Terminal generation is sealed");
    if (BigInt(from) < BigInt(session.head)) {
      const to = offset(BigInt(from) + BigInt(bytes.length));
      if (!bytes.length || !this.readRange(a, from, to).equals(bytes))
        throw Error("Conflicting terminal segment");
      return session.head;
    }
    return this.journal(a).append(from, bytes);
  }
  create(a: TerminalAddress, grid: TerminalGrid) {
    return this.insert(startTerminal(a, grid), grid);
  }
  private insert(s: TerminalSession, grid: TerminalGrid) {
    return this.db.transaction(() => {
      this.db.run(
        "INSERT INTO terminal_generations(id,generation,thread,session,grid,current,launch) VALUES(?,?,?,?,?,1,'planned')",
        [s.terminalId, s.generation, s.threadId, JSON.stringify(s), JSON.stringify(grid)],
      );
      this.journal(s, true);
      return s;
    })();
  }
  private session(row: { session: string }) {
    const s = v.parse(TerminalSessionSchema, JSON.parse(row.session));
    s.head = this.readIndex(s).head;
    return s;
  }
  get(a: TerminalAddress) {
    const row = this.db
      .query<{ session: string }, [string, string, string]>(
        "SELECT session FROM terminal_generations WHERE id=? AND generation=? AND thread=?",
      )
      .get(a.terminalId, a.generation, a.threadId);
    return row ? this.session(row) : null;
  }
  list(thread: ThreadId) {
    return this.db
      .query<{ session: string }, [string]>(
        "SELECT session FROM terminal_generations WHERE thread=? ORDER BY id,current DESC,length(generation) DESC,generation DESC",
      )
      .all(thread)
      .map((r) => this.session(r));
  }
  claimLaunch(a: TerminalAddress) {
    return (
      this.db.run(
        "UPDATE terminal_generations SET launch='spawning' WHERE id=? AND generation=? AND current=1 AND launch='planned'",
        [a.terminalId, a.generation],
      ).changes === 1
    );
  }
  identify(a: TerminalAddress, process: ProcessIdentity) {
    this.db.run("UPDATE terminal_generations SET launch=? WHERE id=? AND generation=?", [
      JSON.stringify(process),
      a.terminalId,
      a.generation,
    ]);
  }
  userClose(a: TerminalAddress) {
    this.db.run("UPDATE terminal_generations SET user_closed=1 WHERE id=? AND generation=?", [
      a.terminalId,
      a.generation,
    ]);
  }
  current() {
    return this.db
      .query<{ session: string; grid: string; launch: string; user_closed: number }, []>(
        "SELECT session,grid,launch,user_closed FROM terminal_generations WHERE current=1",
      )
      .all()
      .map((r) => ({
        session: this.session(r),
        grid: v.parse(TerminalGridSchema, JSON.parse(r.grid)),
        userClosed: r.user_closed === 1,
        launch:
          r.launch === "planned" || r.launch === "spawning"
            ? r.launch
            : v.parse(ProcessIdentitySchema, JSON.parse(r.launch)),
      }));
  }
  transition(a: TerminalAddress, e: TerminalEvent) {
    const prev = this.get(a);
    if (!prev) throw Error("Unknown terminal");
    const next = transitionTerminal(prev, e);
    if (next.kind !== "ok") throw Error("Invalid terminal transition");
    this.db.run("UPDATE terminal_generations SET session=? WHERE id=? AND generation=?", [
      JSON.stringify(next.value),
      a.terminalId,
      a.generation,
    ]);
    return next.value;
  }
  replaceGeneration(a: TerminalAddress, grid: TerminalGrid) {
    return this.db.transaction(() => {
      const old = this.get(a);
      if (!old) return null;
      const next = transitionTerminal(old, {
        kind: "replace",
        generation: a.generation,
        nextGeneration: v.parse(TerminalGenerationSchema, String(BigInt(a.generation) + 1n)),
        grid,
      });
      if (
        next.kind !== "ok" ||
        !this.db.run(
          "UPDATE terminal_generations SET current=0 WHERE id=? AND generation=? AND current=1",
          [a.terminalId, a.generation],
        ).changes
      )
        return null;
      return this.insert(next.value, grid);
    })();
  }
}

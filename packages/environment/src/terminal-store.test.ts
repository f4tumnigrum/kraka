import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import { TerminalAddressSchema } from "@kraka/protocol";
import { TerminalLogStore, terminalSchema } from "./terminal-store";
import { offset } from "./terminal-index";
const grid = { cols: 120, rows: 40 },
  processIdentity = { pid: 123, startedAt: 1234 };
function fixture(
  run: (f: {
    log: TerminalLogStore;
    a: v.InferOutput<typeof TerminalAddressSchema>;
    state: string;
    reopen: () => TerminalLogStore;
  }) => void,
) {
  const state = mkdtempSync(join(tmpdir(), "kraka-terminal-"));
  const file = join(state, "environment.sqlite");
  let db = new Database(file, { create: true });
  const a = v.parse(TerminalAddressSchema, {
    threadId: "T",
    terminalId: crypto.randomUUID(),
    generation: "1",
  });
  try {
    terminalSchema(db);
    const log = new TerminalLogStore(db, state);
    log.create(a, grid);
    log.transition(a, { kind: "started", process: processIdentity, generation: a.generation });
    run({
      log,
      a,
      state,
      reopen() {
        db.close(true);
        db = new Database(file);
        return new TerminalLogStore(db, state);
      },
    });
  } finally {
    db.close(true);
    rmSync(state, { recursive: true });
  }
}
test("a restarted daemon retains the old generation bytes", () =>
  fixture(({ log, a, reopen }) => {
    const data = Buffer.from("first €\n");
    const head = log.append(a, offset(0n), data);
    expect(() => log.create(a, grid)).toThrow();
    const restored = reopen();
    restored.transition(a, { kind: "processGone", generation: a.generation });
    const next = restored.replaceGeneration(a, grid);
    expect(next).toMatchObject({
      generation: "2",
      head: "0",
      previous: { process: processIdentity, head },
    });
    expect(restored.replaceGeneration(a, grid)).toBeNull();
    expect(restored.list(a.threadId)).toMatchObject([
      { generation: "2", kind: "starting" },
      { generation: "1", kind: "lost", head, process: processIdentity },
    ]);
    expect(restored.readRange(a, offset(0n), head)).toEqual(data);
  }));
test("a partial segment never advances the committed head", () =>
  fixture(({ log, a, state, reopen }) => {
    const head = log.append(a, offset(0n), Buffer.from("ok"));
    const base = join(state, "terminals", a.terminalId, "1");
    for (const f of ["segments/2-12.bin", "pages/orphan.json", "aborted.tmp"])
      writeFileSync(join(base, f), "bad");
    const restored = reopen();
    expect(restored.readIndex(a).head).toBe(head);
    expect(restored.readRange(a, offset(0n), head).toString()).toBe("ok");
    expect(existsSync(join(base, "segments/2-12.bin"))).toBe(false);
    expect(readFileSync(join(base, "root.json"), "utf8")).toContain('"head":"2"');
  }));
test("a stale generation cannot receive output", () =>
  fixture(({ a, log }) => {
    log.transition(a, {
      kind: "exit",
      generation: a.generation,
      code: 0,
      signal: null,
      reason: "shellExit",
    });
    expect(() => log.append(a, offset(0n), Buffer.of(1))).toThrow();
    expect(log.replaceGeneration(a, grid)).toBeNull();
  }));
test("history resumes at a complete UTF-8 and terminal control boundary", () =>
  fixture(({ a, log }) => {
    let head = log.append(
      a,
      offset(0n),
      Buffer.from("\x1b]" + "a".repeat(1000) + "\n".repeat(5010)),
    );
    expect(log.readIndex(a).retainedFrom).toBe(head);
    head = log.append(a, head, Buffer.from("title\x1b"));
    head = log.append(a, head, Buffer.from("\\€\n"));
    const start = log.snapshotFrom(a, offset(0n));
    expect(log.readRange(a, start, head).toString()).toBe("€\n");
    expect(log.snapshotFrom(a, offset(BigInt(start) + 1n))).toBe(offset(BigInt(start) + 3n));
  }));

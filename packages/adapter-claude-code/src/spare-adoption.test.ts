import { test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import { AttemptIdSchema } from "@kraka/protocol";
import {
  buildClaudeAdapterPeer,
  claudeAdapterSite,
  instance,
  savedClaudeText,
} from "../testing/claude-adapter-site";
import { removeFixtureState } from "../../../tools/fixtures/shared/replay-process";
import type { ClaudeCodeSessionHandle } from "./session";
import { SparePool } from "./spare-pool";

let dir: string, executable: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "kraka-claude-spares-"));
  executable = await buildClaudeAdapterPeer(dir);
}, 60000);
afterAll(async () => {
  if (dir) await removeFixtureState(dir);
}, 60000);

async function spareSite() {
  const s = await claudeAdapterSite(executable, dir, "history");
  const memory = { reads: 0 };
  const pool = new SparePool<ClaudeCodeSessionHandle>({
    memory: async () => {
      memory.reads++;
      return 64 * 1024 ** 3;
    },
  });
  const using = s.adapter({}, ["compact", "clear"], pool);
  const boots = (session: string) => s.control.countFor("boot", session);
  async function finish(q: Awaited<ReturnType<typeof s.open>>) {
    const mark = s.control.length;
    await q.close("finished");
    const boot = await s.control.until("boot", q.native, mark);
    expect(boot.detail).toMatchObject({ resume: q.native });
  }
  return {
    s,
    pool,
    using,
    memory,
    boots,
    finish,
    async close() {
      await pool.closeAll();
      await s.close();
    },
  };
}

test("A fresh spare becomes the new conversation and a finished round leaves a resumed one for the next", async () => {
  const t = await spareSite();
  try {
    await t.using.warm(instance, t.s.setup());
    const [fresh] = t.pool.list();
    if (!fresh) throw Error("No fresh spare");
    const id = fresh.spare.nativeSessionId;
    await t.s.control.waitFor("boot", id, id);
    const first = await t.s.open(null, t.using);
    expect(first.native).toBe(id);
    expect(first.session.epoch).toBe(1);
    expect(first.handle.attemptId).toBe(first.attemptId);
    expect(t.pool.list()).toEqual([]);
    await first.send("Draft the notes");
    const ended = await first.wait("roundEnded");
    expect(ended.attemptId).toBe(first.attemptId);
    expect(first.handle.records.every((r) => r.epoch === 1 && r.sessionId === id)).toBe(true);
    expect(first.handle.adopt(first.handle.binding, first.attemptId)).toBe(false);
    await t.finish(first);
    expect(t.pool.list().map((entry) => [entry.kind, entry.nativeSessionId])).toEqual([
      ["resumed", id],
    ]);
    const second = await t.s.open(id, t.using);
    expect(second.native).toBe(id);
    expect(second.session.epoch).toBe(2);
    expect(second.handle.attemptId).toBe(second.attemptId);
    await second.send("Shorten them");
    expect((await second.wait("roundEnded")).attemptId).toBe(second.attemptId);
    expect(second.handle.records.every((r) => r.epoch === 2)).toBe(true);
    expect(t.boots(id)).toBe(2);
    await second.close("shutdown");
    expect(await savedClaudeText(t.s, id)).toEqual([
      "Draft the notes",
      "Reply to: Draft the notes",
      "Shorten them",
      "Reply to: Shorten them",
    ]);
    expect(t.pool.list()).toEqual([]);
  } finally {
    await t.close();
  }
}, 90000);

test("A spare with another setup is not used: a fresh one waits, a resumed one is closed before the cold start", async () => {
  const t = await spareSite();
  try {
    await t.using.warm(instance, t.s.setup());
    const [fresh] = t.pool.list();
    const edits = { selected: "edits", ceiling: "edits" } as const;
    const cold = await t.s.open(null, t.using, edits);
    expect(cold.native).not.toBe(fresh?.nativeSessionId);
    expect(t.pool.list().map((entry) => entry.nativeSessionId)).toEqual([
      fresh?.nativeSessionId ?? null,
    ]);
    await cold.send("Draft the notes");
    await cold.wait("roundEnded");
    await t.finish(cold);
    expect(t.boots(cold.native)).toBe(2);
    let mark = t.s.control.length;
    const changed = await t.s.open(cold.native, t.using);
    expect(t.pool.list().map((entry) => entry.kind)).toEqual(["fresh"]);
    await t.s.control.until("boot", cold.native, mark);
    expect(t.boots(cold.native)).toBe(3);
    await changed.send("Shorten them");
    expect((await changed.wait("roundEnded")).attemptId).toBe(changed.attemptId);
    await t.finish(changed);
    expect(t.boots(cold.native)).toBe(4);
    mark = t.s.control.length;
    const clearing = await t.s.open(changed.native, t.using, undefined, "clear");
    expect(t.pool.list().map((entry) => entry.kind)).toEqual(["fresh"]);
    await t.s.control.until("boot", cold.native, mark);
    expect(t.boots(cold.native)).toBe(5);
    await clearing.close("finished");
  } finally {
    await t.close();
  }
}, 90000);

test("Only a round that ended normally and closed as finished leaves a spare, and a purpose never warms one", async () => {
  const t = await spareSite();
  try {
    const q = await t.s.open(null, t.using);
    await q.send("Draft the notes");
    await q.wait("roundEnded");
    const reads = t.memory.reads;
    await q.close("shutdown");
    expect(t.memory.reads).toBe(reads);
    const restarted = await t.s.open(q.native, t.using);
    await restarted.close("finished");
    expect(t.memory.reads).toBe(reads);
    const again = await t.s.open(q.native, t.using);
    await again.send("Shorten them");
    await again.wait("roundEnded");
    await again.close("restart");
    expect(t.memory.reads).toBe(reads);
    await t.using.warm(instance, { ...t.s.setup(), purpose: "clear" });
    expect(t.memory.reads).toBe(reads);
    expect(t.pool.list()).toEqual([]);
    const attemptId = v.parse(AttemptIdSchema, crypto.randomUUID());
    const plain = t.s.adapter();
    await plain.warm(instance, t.s.setup());
    const opened = await plain.open({ instance, resume: null, attemptId, setup: t.s.setup() });
    if (opened.kind !== "ok") throw Error(JSON.stringify(opened));
    await plain.close(opened.value, "finished");
    expect(t.memory.reads).toBe(reads);
  } finally {
    await t.close();
  }
}, 90000);

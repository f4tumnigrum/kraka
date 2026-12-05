import { expect, test } from "bun:test";
import { SparePool, sparePolicy, type SpareClock, type SpareProcess } from "./spare-pool";

const TIMEOUT = 5000;
const GiB = 1024 ** 3;

class FakeSpare implements SpareProcess {
  closes = 0;
  killed = false;
  private readonly end = Promise.withResolvers<void>();
  constructor(readonly nativeSessionId: string) {}
  get ended() {
    return this.end.promise;
  }
  get open() {
    return this.closes === 0;
  }
  exit() {
    this.end.resolve();
  }
  async close() {
    this.closes++;
    this.end.resolve();
  }
  kill() {
    this.killed = true;
  }
}

async function settle() {
  for (let i = 0; i < 5; i++) await new Promise<void>((resolve) => setImmediate(resolve));
}

function poolSite(free = 8 * GiB) {
  let now = 0;
  const timers = new Set<{ at: number; run: () => void }>();
  const clock: SpareClock = {
    now: () => now,
    after(ms, run) {
      const timer = { at: now + ms, run };
      timers.add(timer);
      return () => timers.delete(timer);
    },
  };
  const memory = { free, reads: 0 };
  const pool = new SparePool<FakeSpare>({
    clock,
    memory: async () => {
      memory.reads++;
      return memory.free;
    },
  });
  const started: FakeSpare[] = [];
  let next = 0;
  const spawn = (id?: string) => () => {
    const spare = new FakeSpare(id ?? "fresh-" + ++next);
    started.push(spare);
    return spare;
  };
  async function advance(ms: number) {
    const until = now + ms;
    for (;;) {
      const due = [...timers].filter((t) => t.at <= until).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      timers.delete(due);
      now = due.at;
      due.run();
      await settle();
    }
    now = until;
    await settle();
  }
  const held = () => pool.list().map((entry) => [entry.kind, entry.nativeSessionId]);
  return { pool, memory, started, spawn, advance, held };
}

test(
  "one fresh spare at most: a new one replaces the old, the same one is renewed",
  async () => {
    const s = poolSite();
    await s.pool.warmFresh("a", s.spawn());
    await s.pool.warmFresh("a", s.spawn());
    expect(s.started).toHaveLength(1);
    await s.pool.warmFresh("b", s.spawn());
    expect(s.started).toHaveLength(2);
    expect(s.started[0]?.open).toBe(false);
    expect(s.held()).toEqual([["fresh", "fresh-2"]]);
    expect(s.pool.take("a", null)).toBeNull();
    expect(s.pool.take("b", null)).toBe(s.started[1] ?? null);
    expect(s.held()).toEqual([]);
    expect(s.started[1]?.open).toBe(true);
  },
  TIMEOUT,
);

test(
  "a fresh spare closes two minutes after the last warm request for it",
  async () => {
    const s = poolSite();
    await s.pool.warmFresh("a", s.spawn());
    await s.advance(sparePolicy.freshIdleMs - 1000);
    await s.pool.warmFresh("a", s.spawn());
    await s.advance(sparePolicy.freshIdleMs - 1000);
    expect(s.started[0]?.open).toBe(true);
    await s.advance(1000);
    expect(s.started[0]?.open).toBe(false);
    expect(s.held()).toEqual([]);
  },
  TIMEOUT,
);

test(
  "two resumed spares at most, the least recently used leaves first, each lives five minutes",
  async () => {
    const s = poolSite();
    await s.pool.warmResumed("k1", "one", s.spawn("one"));
    await s.advance(1000);
    await s.pool.warmResumed("k2", "two", s.spawn("two"));
    await s.advance(1000);
    await s.pool.warmResumed("k1", "one", s.spawn("one"));
    expect(s.started).toHaveLength(2);
    await s.pool.warmResumed("k3", "three", s.spawn("three"));
    expect(s.started.map((spare) => [spare.nativeSessionId, spare.open])).toEqual([
      ["one", true],
      ["two", false],
      ["three", true],
    ]);
    await s.advance(sparePolicy.resumedLifeMs - 2000);
    expect(s.started[0]?.open).toBe(false);
    expect(s.started[2]?.open).toBe(true);
    await s.advance(2000);
    expect(s.started[2]?.open).toBe(false);
    expect(s.held()).toEqual([]);
  },
  TIMEOUT,
);

test(
  "a resumed spare is taken only by an open with its own setup; any other open drops it first",
  async () => {
    const s = poolSite();
    await s.pool.warmResumed("same", "conversation", s.spawn("conversation"));
    expect(s.pool.take("changed", "conversation")).toBeNull();
    expect(s.started[0]?.open).toBe(true);
    await s.pool.drop("conversation");
    expect(s.started[0]?.open).toBe(false);
    expect(s.held()).toEqual([]);
    await s.pool.warmResumed("same", "conversation", s.spawn("conversation"));
    expect(s.pool.take("same", "conversation")).toBe(s.started[1] ?? null);
    expect(s.started[1]?.open).toBe(true);
    await s.pool.warmResumed("old", "other", s.spawn("other"));
    await s.pool.warmResumed("new", "other", s.spawn("other"));
    expect(s.started[2]?.open).toBe(false);
    expect(s.held()).toEqual([["resumed", "other"]]);
  },
  TIMEOUT,
);

test(
  "an open while the spare is still being prepared cancels it",
  async () => {
    const s = poolSite();
    const warming = s.pool.warmResumed("same", "conversation", s.spawn("conversation"));
    await s.pool.drop("conversation");
    await warming;
    expect(s.started).toHaveLength(0);
    const again = s.pool.warmResumed("same", "conversation", s.spawn("conversation"));
    expect(s.pool.take("same", "conversation")).toBeNull();
    await again;
    expect(s.started).toHaveLength(0);
  },
  TIMEOUT,
);

test(
  "below two GiB of available memory nothing starts and idle spares close, checked every 30 s",
  async () => {
    const s = poolSite(2 * GiB - 1);
    await s.pool.warmFresh("a", s.spawn());
    await s.pool.warmResumed("k", "one", s.spawn("one"));
    expect(s.started).toHaveLength(0);
    s.memory.free = 4 * GiB;
    await s.pool.warmFresh("a", s.spawn());
    await s.pool.warmResumed("k", "one", s.spawn("one"));
    expect(s.held()).toEqual([
      ["fresh", "fresh-1"],
      ["resumed", "one"],
    ]);
    const reads = s.memory.reads;
    await s.advance(sparePolicy.memoryEveryMs);
    expect(s.memory.reads).toBe(reads + 1);
    expect(s.held()).toHaveLength(2);
    s.memory.free = GiB;
    await s.advance(sparePolicy.memoryEveryMs);
    expect(s.held()).toEqual([]);
    expect(s.started.every((spare) => !spare.open)).toBe(true);
    await s.advance(sparePolicy.memoryEveryMs * 3);
    expect(s.memory.reads).toBe(reads + 2);
  },
  TIMEOUT,
);

test(
  "a spare whose process ends is discarded, and a taken one is no longer the pool's",
  async () => {
    const s = poolSite();
    await s.pool.warmFresh("a", s.spawn());
    await s.pool.warmResumed("k", "one", s.spawn("one"));
    s.started[1]?.exit();
    await settle();
    expect(s.held()).toEqual([["fresh", "fresh-1"]]);
    const taken = s.pool.take("a", null);
    taken?.exit();
    await settle();
    expect(taken?.closes).toBe(0);
    await s.advance(sparePolicy.freshIdleMs);
    expect(taken?.closes).toBe(0);
  },
  TIMEOUT,
);

test(
  "closeAll closes every spare, cancels what is being prepared and stops the timers",
  async () => {
    const s = poolSite();
    await s.pool.warmFresh("a", s.spawn());
    await s.pool.warmResumed("k", "one", s.spawn("one"));
    const late = s.pool.warmResumed("k", "two", s.spawn("two"));
    await s.pool.closeAll();
    await late;
    expect(s.started.map((spare) => spare.closes)).toEqual([1, 1]);
    expect(s.held()).toEqual([]);
    const reads = s.memory.reads;
    await s.advance(sparePolicy.resumedLifeMs * 2);
    expect(s.memory.reads).toBe(reads);
    expect(s.started.map((spare) => spare.closes)).toEqual([1, 1]);
  },
  TIMEOUT,
);

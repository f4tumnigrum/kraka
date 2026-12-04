import { availableMemory } from "./spare-memory";

export interface SpareProcess {
  readonly nativeSessionId: string | null;
  readonly ended: Promise<unknown>;
  close(): Promise<unknown>;
  kill(): void;
}
export type SpareClock = {
  now(): number;
  after(ms: number, run: () => void): () => void;
};
export type SparePolicy = {
  freshIdleMs: number;
  resumedLifeMs: number;
  resumedLimit: number;
  memoryFloor: number;
  memoryEveryMs: number;
};
export const sparePolicy: SparePolicy = {
  freshIdleMs: 2 * 60_000,
  resumedLifeMs: 5 * 60_000,
  resumedLimit: 2,
  memoryFloor: 2 * 1024 ** 3,
  memoryEveryMs: 30_000,
};
const systemClock: SpareClock = {
  now: () => Date.now(),
  after(ms, run) {
    const timer = setTimeout(run, ms);
    timer.unref();
    return () => clearTimeout(timer);
  },
};
type Kind = "fresh" | "resumed";
type Entry<S> = { kind: Kind; key: string; spare: S; usedAt: number; cancel: () => void };
type Claim = { key: string; token: symbol };
const freshSlot = "fresh";
const resumedSlot = (nativeSessionId: string) => "resumed:" + nativeSessionId;

export class SparePool<S extends SpareProcess> {
  private fresh: Entry<S> | null = null;
  private readonly resumed = new Map<string, Entry<S>>();
  private readonly claims = new Map<string, Claim>();
  private monitor: (() => void) | null = null;
  private guarded = false;
  private readonly clock: SpareClock;
  private readonly memory: () => Promise<number>;
  private readonly policy: SparePolicy;

  constructor(
    options: {
      clock?: SpareClock;
      memory?: () => Promise<number>;
      policy?: Partial<SparePolicy>;
      guardExit?: boolean;
    } = {},
  ) {
    this.clock = options.clock ?? systemClock;
    this.memory = options.memory ?? availableMemory;
    this.policy = { ...sparePolicy, ...options.policy };
    this.guarded = !options.guardExit;
  }

  private get entries() {
    return [...(this.fresh ? [this.fresh] : []), ...this.resumed.values()];
  }
  list() {
    return this.entries.map((entry) => ({
      kind: entry.kind,
      key: entry.key,
      nativeSessionId: entry.spare.nativeSessionId,
      spare: entry.spare,
    }));
  }
  async warmFresh(key: string, start: () => S) {
    const held = this.fresh;
    if (held?.key === key) {
      this.renew(held);
      return;
    }
    if (this.claims.get(freshSlot)?.key === key) return;
    await this.admit("fresh", key, freshSlot, start);
  }
  async warmResumed(key: string, nativeSessionId: string, start: () => S) {
    const slot = resumedSlot(nativeSessionId),
      held = this.resumed.get(nativeSessionId);
    if (held?.key === key) {
      held.usedAt = this.clock.now();
      return;
    }
    if (this.claims.get(slot)?.key === key) return;
    const token = this.claim(slot, key);
    if (held) await this.discard(held);
    await this.admit("resumed", key, slot, start, token);
  }
  take(key: string, nativeSessionId: string | null) {
    if (nativeSessionId !== null) this.claims.delete(resumedSlot(nativeSessionId));
    const held = nativeSessionId === null ? this.fresh : this.resumed.get(nativeSessionId);
    if (!held || held.key !== key) return null;
    this.release(held);
    return held.spare;
  }
  async drop(nativeSessionId: string) {
    this.claims.delete(resumedSlot(nativeSessionId));
    const held = this.resumed.get(nativeSessionId);
    if (held) await this.discard(held);
  }
  async closeAll() {
    this.claims.clear();
    this.monitor?.();
    this.monitor = null;
    await Promise.all(this.entries.map((entry) => this.discard(entry)));
  }
  private claim(slot: string, key: string) {
    const token = Symbol(slot);
    this.claims.set(slot, { key, token });
    return token;
  }
  private async admit(kind: Kind, key: string, slot: string, start: () => S, token?: symbol) {
    const own = token ?? this.claim(slot, key);
    const claimed = () => this.claims.get(slot)?.token === own;
    const roomy = await this.roomy();
    if (!claimed()) return;
    this.claims.delete(slot);
    if (!roomy) return;
    if (kind === "fresh" && this.fresh) void this.discard(this.fresh);
    if (kind === "resumed")
      while (this.resumed.size >= this.policy.resumedLimit) {
        const oldest = [...this.resumed.values()].sort((a, b) => a.usedAt - b.usedAt)[0];
        if (!oldest) break;
        void this.discard(oldest);
      }
    let spare: S;
    try {
      spare = start();
    } catch {
      return;
    }
    const entry: Entry<S> = { kind, key, spare, usedAt: this.clock.now(), cancel: () => {} };
    if (kind === "fresh") {
      this.fresh = entry;
      this.renew(entry);
    } else if (spare.nativeSessionId !== null) {
      this.resumed.set(spare.nativeSessionId, entry);
      entry.cancel = this.clock.after(this.policy.resumedLifeMs, () => void this.discard(entry));
    }
    void spare.ended.then(() => {
      if (this.entries.includes(entry)) void this.discard(entry);
    });
    this.watch();
    this.guard();
  }
  private renew(entry: Entry<S>) {
    entry.usedAt = this.clock.now();
    entry.cancel();
    entry.cancel = this.clock.after(this.policy.freshIdleMs, () => void this.discard(entry));
  }
  private release(entry: Entry<S>) {
    if (this.fresh === entry) this.fresh = null;
    const id = entry.spare.nativeSessionId;
    if (id !== null && this.resumed.get(id) === entry) this.resumed.delete(id);
    entry.cancel();
  }
  private async discard(entry: Entry<S>) {
    this.release(entry);
    await entry.spare.close().catch(() => {});
  }
  private async roomy() {
    const free = await this.memory().catch(() => 0);
    if (free >= this.policy.memoryFloor) return true;
    await Promise.all(this.entries.map((entry) => this.discard(entry)));
    return false;
  }
  private watch() {
    if (this.monitor || !this.entries.length) return;
    this.monitor = this.clock.after(this.policy.memoryEveryMs, () => {
      this.monitor = null;
      if (this.entries.length) void this.roomy().then(() => this.watch());
    });
  }
  private guard() {
    if (this.guarded) return;
    this.guarded = true;
    process.once("exit", () => {
      for (const entry of this.entries) entry.spare.kill();
    });
  }
}

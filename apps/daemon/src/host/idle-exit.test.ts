import { expect, test } from "bun:test";
import { holdsOpen, watchIdle, type IdleFacts } from "./idle-exit";

const idle: IdleFacts = {
  minutes: 15,
  rounds: 0,
  busy: false,
  connections: 0,
  tailscaleReach: false,
  scheduled: false,
};

test("any running round, connection, published reach or scheduled task keeps the environment up", () => {
  expect(holdsOpen(idle)).toBe(false);
  expect(holdsOpen({ ...idle, minutes: null })).toBe(true);
  expect(holdsOpen({ ...idle, rounds: 1 })).toBe(true);
  expect(holdsOpen({ ...idle, busy: true })).toBe(true);
  expect(holdsOpen({ ...idle, connections: 1 })).toBe(true);
  expect(holdsOpen({ ...idle, tailscaleReach: true })).toBe(true);
  expect(holdsOpen({ ...idle, scheduled: true })).toBe(true);
});

test("the environment exits once after the idle minutes pass without activity, and activity restarts the clock", () => {
  let clock = 0;
  let facts = idle;
  let exits = 0;
  const watch = watchIdle({
    facts: () => facts,
    exit: () => exits++,
    now: () => clock,
    everyMs: 3_600_000,
  });
  clock = 14 * 60_000;
  watch.tick();
  facts = { ...idle, connections: 1 };
  clock = 20 * 60_000;
  watch.tick();
  facts = idle;
  clock = 34 * 60_000;
  watch.tick();
  expect(exits).toBe(0);
  clock = 35 * 60_000;
  watch.tick();
  watch.tick();
  expect(exits).toBe(1);
  watch.stop();
});

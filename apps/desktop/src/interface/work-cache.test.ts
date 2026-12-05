import { expect, test } from "bun:test";
import { cacheChanges, persistDelay } from "./work-cache";

test("an unchanged cache yields no changes", () => {
  const rows = { a: { row: 1 } };
  const before = { format: 1, rows, scopes: {} };
  expect(cacheChanges(before, { ...before })).toEqual([]);
});

test("changes name only the keys whose values were replaced", () => {
  const kept = { row: { id: "kept", text: "x".repeat(10_000) } };
  const before = {
    format: 1,
    rows: { kept, edited: { row: { id: "edited", text: "old" } }, gone: { row: 1 } },
    scopes: { s: { cursor: "c1", members: { kept: 1 } } },
  };
  const after = {
    format: 1,
    rows: { kept, edited: { row: { id: "edited", text: "new" } }, added: { row: 2 } },
    scopes: { s: { cursor: "c2", members: before.scopes.s.members } },
  };
  expect(cacheChanges(before, after)).toEqual([
    { op: "set", path: ["rows", "edited", "row", "text"], value: "new" },
    { op: "set", path: ["rows", "added"], value: { row: 2 } },
    { op: "unset", path: ["rows", "gone"] },
    { op: "set", path: ["scopes", "s", "cursor"], value: "c2" },
  ]);
});

test("changes stop at the path depth and replace arrays whole", () => {
  const before = { rows: { a: { b: { c: { d: 1 } } } }, list: [1, 2] };
  const after = { rows: { a: { b: { c: { d: 2 } } } }, list: [1, 3] };
  expect(cacheChanges(before, after)).toEqual([
    { op: "set", path: ["rows", "a", "b", "c"], value: { d: 2 } },
    { op: "set", path: ["list"], value: [1, 3] },
  ]);
});

test("objects with prototype-shaped keys are replaced at their parent", () => {
  const before = { rows: { a: { value: 1 } } };
  const after = { rows: { a: JSON.parse('{"__proto__":{"polluted":true},"value":2}') } };
  const changes = cacheChanges(before, after);
  expect(changes).toHaveLength(1);
  expect(changes[0]?.path).toEqual(["rows", "a"]);
});

test("cache saves wait for a quiet period but never longer than the cap since the first change", () => {
  expect(persistDelay(0, 0, 1000, 5000)).toBe(1000);
  expect(persistDelay(4500, 0, 1000, 5000)).toBe(500);
  expect(persistDelay(7000, 0, 1000, 5000)).toBe(0);
  const saves: number[] = [];
  let since: number | null = null;
  let due = Number.POSITIVE_INFINITY;
  for (let now = 0; now <= 20_000; now += 16) {
    if (now >= due) {
      saves.push(now);
      since = null;
      due = Number.POSITIVE_INFINITY;
    }
    since ??= now;
    due = now + persistDelay(now, since, 1000, 5000);
  }
  expect(saves.length).toBeLessThanOrEqual(5);
  expect(saves.length).toBeGreaterThanOrEqual(3);
});

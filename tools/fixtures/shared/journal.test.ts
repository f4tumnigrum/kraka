import { expect, test } from "bun:test";
import { Journal, pulse } from "./journal";
import { rejection, settled } from "./settled";

type Note = { kind: string; n: number };

test("a journal wait returns the first matching item from its starting position", async () => {
  const notes = new Journal<Note>();
  notes.push({ kind: "a", n: 1 });
  notes.push({ kind: "b", n: 2 });
  notes.push({ kind: "a", n: 3 });
  notes.push({ kind: "a", n: 4 });
  expect(await notes.until((note) => note.kind === "a")).toEqual({ kind: "a", n: 1 });
  expect(await notes.until((note) => note.kind === "a", 1)).toEqual({ kind: "a", n: 3 });
}, 30000);
test("a journal wait is answered by an item pushed while it waits", async () => {
  const notes = new Journal<Note>();
  notes.push({ kind: "a", n: 1 });
  const waiting = notes.until((note) => note.kind === "b", 0, 2000);
  notes.push({ kind: "a", n: 2 });
  await Promise.resolve();
  notes.push({ kind: "b", n: 3 });
  expect(await waiting).toEqual({ kind: "b", n: 3 });
}, 30000);
test("a journal wait passes on what its predicate throws, not a deadline", async () => {
  const notes = new Journal<Note>();
  const failure = Error("the predicate failed");
  const waiting = notes.until((note) => {
    if (note.n === 2) throw failure;
    return false;
  });
  notes.push({ kind: "a", n: 1 });
  notes.push({ kind: "a", n: 2 });
  expect(await rejection(waiting)).toBe(failure);
}, 30000);
test("a route observation that runs out names what it awaited and what arrived", async () => {
  const events = new Journal<object>();
  events.push({ kind: "route", status: { kind: "reachable" } });
  events.push({ kind: "sender" });
  const start = events.items.length;
  events.push({ kind: "receipt", receipt: { kind: "accepted", commandId: "other" } });
  expect(
    await settled(events.until(() => false, start, 30, "the receipt for forge.account")),
  ).toThrow(
    'Route observation deadline exceeded after 30 ms waiting for the receipt for forge.account. Observed 1 items since the wait began; the last ones: ["receipt:accepted"]',
  );
  expect(await events.until((e) => "kind" in e && e.kind === "sender")).toEqual({ kind: "sender" });
}, 30000);
test("a pulse wait ends at the next firing, and with a named deadline when nothing fires", async () => {
  const signal = pulse();
  signal.fire();
  const waiting = signal.next(performance.now() + 2000, "The next firing");
  signal.fire();
  await waiting;
  const failure = await rejection(signal.next(performance.now() + 20, "The next firing"));
  expect((failure as Error).message).toBe("The next firing deadline exceeded");
  const late = await rejection(signal.next(performance.now() - 1, "A past deadline"));
  expect((late as Error).message).toBe("A past deadline deadline exceeded");
}, 30000);

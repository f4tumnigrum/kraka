import { expect, test } from "bun:test";
import {
  dueAfter,
  firstDue,
  lateness,
  localInstants,
  nextCalendarSlot,
  resolveRule,
} from "./schedule-rule";

const zone = "America/New_York";
const utc = (...parts: [number, number, number, number, number]) => Date.UTC(...parts);
const daily = (hour: number, minute: number, weekdays?: number[]) =>
  ({ kind: "calendar", zone, hour, minute, ...(weekdays ? { weekdays } : {}) }) as const;

test("an interval starts one interval after it is enabled and advances from the settling instant", () => {
  const rule = { kind: "interval", everyMs: 60_000 } as const;
  expect(firstDue(rule, 1_000)).toBe(61_000);
  // A long stop is answered by one slot. The next one counts from the dispatch, not from the old slot.
  expect(dueAfter(rule, 61_000 + 3_600_000)).toBe(61_000 + 3_600_000 + 60_000);
  expect(resolveRule({ kind: "interval", everyMs: 59_999 }, 0, zone)).toEqual({
    kind: "refused",
    reason: "intervalTooShort",
  });
  expect(resolveRule({ kind: "interval", everyMs: 60_000 }, 0, zone).kind).toBe("ok");
});

test("a local rule picks the next strictly future slot on an allowed weekday", () => {
  // 2026-01-05 is a Monday. 09:15 in New York is 14:15 UTC in winter.
  const monday = utc(2026, 0, 5, 14, 15);
  expect(nextCalendarSlot(daily(9, 15), monday - 1)).toBe(monday);
  expect(nextCalendarSlot(daily(9, 15), monday)).toBe(monday + 86_400_000);
  // Sunday is 0. Wednesday and Sunday follow that Monday.
  expect(nextCalendarSlot(daily(9, 15, [0, 3]), monday)).toBe(utc(2026, 0, 7, 14, 15));
  expect(nextCalendarSlot(daily(9, 15, [0]), monday)).toBe(utc(2026, 0, 11, 14, 15));
});

test("a skipped hour has no slot that day and a repeated hour uses only its earlier instant", () => {
  // Clocks go from 02:00 to 03:00 on 2026-03-08, so 02:30 does not exist that day.
  expect(localInstants(zone, utc(2026, 2, 8, 2, 30))).toEqual([]);
  expect(nextCalendarSlot(daily(2, 30), utc(2026, 2, 7, 12, 0))).toBe(utc(2026, 2, 9, 6, 30));
  // Clocks go from 02:00 back to 01:00 on 2026-11-01, so 01:30 happens twice.
  const first = utc(2026, 10, 1, 5, 30);
  expect(localInstants(zone, utc(2026, 10, 1, 1, 30))).toEqual([first, first + 3_600_000]);
  expect(nextCalendarSlot(daily(1, 30), utc(2026, 9, 31, 12, 0))).toBe(first);
  // After the earlier instant the second one is not a slot. The next slot is the following day.
  expect(nextCalendarSlot(daily(1, 30), first)).toBe(utc(2026, 10, 2, 6, 30));
  expect(nextCalendarSlot(daily(1, 30), first + 1_800_000)).toBe(utc(2026, 10, 2, 6, 30));
});

test("only a local rule has a grace period, and it ends after 600,000 ms", () => {
  const due = utc(2026, 0, 5, 14, 15);
  expect(lateness(daily(9, 15), due, due + 600_000)).toEqual({ kind: "dispatch" });
  expect(lateness(daily(9, 15), due, due + 600_001)).toEqual({
    kind: "missed",
    lateByMs: 600_001,
  });
  expect(lateness({ kind: "interval", everyMs: 60_000 }, due, due + 86_400_000).kind).toBe(
    "dispatch",
  );
  expect(lateness({ kind: "once", at: due }, due, due + 86_400_000).kind).toBe("dispatch");
});

test("a one-time rule needs a future instant with an offset and books nothing after it", () => {
  const now = utc(2026, 0, 5, 14, 0);
  expect(resolveRule({ kind: "once", at: "2026-01-05T09:30:00-05:00" }, now, zone)).toEqual({
    kind: "ok",
    rule: { kind: "once", at: now + 1_800_000 },
  });
  expect(resolveRule({ kind: "once", at: "2026-01-05T09:00:00-05:00" }, now, zone)).toEqual({
    kind: "refused",
    reason: "instantNotFuture",
  });
  expect(dueAfter({ kind: "once", at: now + 1 }, now + 1)).toBeNull();
  expect(firstDue({ kind: "once", at: now }, now)).toBeNull();
});

test("a saved local rule freezes the host zone and keeps its weekdays distinct and in order", () => {
  expect(
    resolveRule({ kind: "calendar", hour: 9, minute: 15, weekdays: [3, 0, 3] }, 0, zone),
  ).toEqual({
    kind: "ok",
    rule: { kind: "calendar", zone, hour: 9, minute: 15, weekdays: [0, 3] },
  });
});

test("an unresolvable zone refuses a new local rule and gives a stored one no slot", () => {
  expect(resolveRule({ kind: "calendar", hour: 1, minute: 0 }, 0, "Nowhere/Missing")).toEqual({
    kind: "refused",
    reason: "zoneUnresolved",
  });
  expect(
    nextCalendarSlot({ kind: "calendar", zone: "Nowhere/Missing", hour: 1, minute: 0 }, 0),
  ).toBeNull();
});

test("after the wall clock goes back the next local slot is the same instant, not an earlier one", () => {
  const due = utc(2026, 0, 5, 14, 15);
  // Dispatched at the slot, then the clock returns to an hour before it.
  expect(dueAfter(daily(9, 15), due)).toBe(due + 86_400_000);
  expect(nextCalendarSlot(daily(9, 15), due - 3_600_000)).toBe(due);
});

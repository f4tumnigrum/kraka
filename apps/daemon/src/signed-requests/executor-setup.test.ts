import { expect, test } from "bun:test";
import { RECHECK_GAP_MS, recheckWait } from "./executor-setup";

test("each connection may ask for a re-check once per gap, and other connections are not slowed", () => {
  const one = {},
    two = {};
  expect(recheckWait(one, 1000)).toBe(0);
  expect(recheckWait(one, 2000)).toBe(RECHECK_GAP_MS - 1000);
  expect(recheckWait(two, 2000)).toBe(0);
  expect(recheckWait(one, 3000)).toBe(RECHECK_GAP_MS - 2000);
  expect(recheckWait(one, 1000 + RECHECK_GAP_MS)).toBe(0);
  expect(recheckWait(one, 1001 + RECHECK_GAP_MS)).toBe(RECHECK_GAP_MS - 1);
}, 5000);

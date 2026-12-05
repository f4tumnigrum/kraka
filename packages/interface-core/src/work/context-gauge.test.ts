import { expect, test } from "bun:test";
import { contextGauge } from "./context-gauge";

const use = (usedTokens: number | null, windowTokens: number | null, estimated = false) => ({
  usedTokens,
  windowTokens,
  estimated,
  autoCompactAt: null,
});

test("the context word stays hidden below seventy percent", () => {
  expect(contextGauge(null)).toBeNull();
  expect(contextGauge(use(69_999, 100_000))).toBeNull();
  expect(contextGauge(use(null, 100_000))).toBeNull();
  expect(contextGauge(use(10, null))).toBeNull();
  expect(contextGauge(use(10, 0))).toBeNull();
});

test("from seventy percent it shows, and turns to caution from ninety", () => {
  expect(contextGauge(use(82_400, 100_000))).toMatchObject({ percent: 82, tone: "plain" });
  expect(contextGauge(use(90_000, 100_000))).toMatchObject({ percent: 90, tone: "caution" });
  expect(contextGauge(use(130_000, 100_000))).toMatchObject({ percent: 100, tone: "caution" });
  expect(contextGauge(use(100_000, 128_000, true))?.estimated).toBe(true);
});

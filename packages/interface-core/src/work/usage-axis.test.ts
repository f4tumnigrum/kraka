import { expect, test } from "bun:test";
import { moneyDecimals, valueAxis } from "./usage-axis";

function labels(peak: number): string[] {
  const axis = valueAxis(peak);
  const decimals = moneyDecimals(axis);
  return axis.ticks.map((tick) => `$${tick.toFixed(decimals)}`);
}

test("tiny amounts get distinct, meaningful labels", () => {
  expect(labels(0.013)).toEqual(["$0.005", "$0.010", "$0.015"]);
  expect(labels(0.004)).toEqual(["$0.001", "$0.002", "$0.003", "$0.004"]);
  expect(labels(0.00042)).toEqual(["$0.0002", "$0.0004", "$0.0006"]);
});

test("ordinary amounts keep whole or cent labels", () => {
  expect(labels(1.2)).toEqual(["$0.50", "$1.00", "$1.50"]);
  expect(labels(250)).toEqual(["$100", "$200", "$300"]);
  expect(labels(9)).toEqual(["$2.50", "$5.00", "$7.50", "$10.00"]);
});

test("labels never repeat at any magnitude", () => {
  for (let exponent = -6; exponent <= 7; exponent += 1) {
    for (const lead of [1, 1.3, 2.2, 3.7, 4.9, 6.1, 8.8]) {
      const shown = labels(lead * 10 ** exponent);
      expect(new Set(shown).size).toBe(shown.length);
    }
  }
});

test("the top covers the peak and an empty chart has no ticks", () => {
  expect(valueAxis(0)).toEqual({ top: 1, ticks: [], decimals: 0 });
  expect(valueAxis(7).top).toBeGreaterThanOrEqual(7);
  expect(valueAxis(0.013).top).toBe(0.015);
});

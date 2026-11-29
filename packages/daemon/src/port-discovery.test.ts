import { expect, test } from "bun:test";
import { isProcessInTree } from "./port-discovery";

test("executor listener ownership follows only current verified descendants", () => {
  const parents = new Map([
    [20, 10],
    [21, 20],
    [30, 1],
  ]);
  expect(isProcessInTree(10, 10, parents)).toBe(true);
  expect(isProcessInTree(20, 10, parents)).toBe(true);
  expect(isProcessInTree(21, 10, parents)).toBe(true);
  expect(isProcessInTree(30, 10, parents)).toBe(false);
  expect(isProcessInTree(99, 10, parents)).toBe(false);
});

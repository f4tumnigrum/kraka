import { expect, test } from "bun:test";
import { parseRoute, pathOf } from "../src/navigation/route-path";

test("an executor's own page keeps its id through the address", () => {
  const route = parseRoute("/settings/executors/exe%2Fone");
  expect(route).toEqual({ kind: "settings", page: "executors", item: "exe/one" });
  expect(pathOf(route)).toBe("/settings/executors/exe%2Fone");
});

test("a settings address without an item is the page itself", () => {
  expect(parseRoute("/settings/executors")).toEqual({ kind: "settings", page: "executors" });
  expect(parseRoute("/settings/usage/extra")).toEqual({ kind: "settings", page: "usage" });
  expect(pathOf({ kind: "settings", page: "executors" })).toBe("/settings/executors");
});

import { expect, test } from "bun:test";
import { parseLayout } from "@kraka/interface-core";
import { parseRoute, pathOf } from "../src/navigation/route-path";
import { WindowNavigation, visibleRoute } from "../src/navigation/window-state";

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

const remote = "6f1d2a40-0b7e-4c3a-9c55-0d5c2b7e9a11";
const thread = "cnv_01KA0000000000000000000001";
const project = "prj_01KA0000000000000000000001";

test("old conversation and draft addresses belong to the local machine", () => {
  expect(parseRoute(`/c/${thread}`)).toEqual({
    kind: "conversation",
    machine: "local",
    id: thread,
  });
  expect(parseRoute(`/new/${project}`)).toEqual({ kind: "draft", machine: "local", project });
  expect(parseRoute("/new")).toEqual({ kind: "draft", machine: "local", project: null });
  expect(pathOf({ kind: "conversation", machine: "local", id: thread })).toBe(`/c/${thread}`);
  expect(pathOf({ kind: "draft", machine: "local", project })).toBe(`/new/${project}`);
});

test("another machine's addresses carry the machine", () => {
  const conversation = parseRoute(`/c/${remote}/${thread}`);
  expect(conversation).toEqual({ kind: "conversation", machine: remote, id: thread });
  expect(pathOf(conversation)).toBe(`/c/${remote}/${thread}`);
  const draft = parseRoute(`/new/${remote}/${project}`);
  expect(draft).toEqual({ kind: "draft", machine: remote, project });
  expect(pathOf(draft)).toBe(`/new/${remote}/${project}`);
  expect(parseRoute(`/c/settings/${thread}`)).toEqual({ kind: "home" });
  expect(parseRoute(`/c/a%2Fb/${thread}`)).toEqual({ kind: "home" });
});

test("machine settings take the machine only when it is not the local one", () => {
  const item = parseRoute(`/settings/${remote}/executors/exe%2Fone`);
  expect(item).toEqual({ kind: "settings", page: "executors", machine: remote, item: "exe/one" });
  expect(pathOf(item)).toBe(`/settings/${remote}/executors/exe%2Fone`);
  expect(parseRoute(`/settings/${remote}/devices`)).toEqual({
    kind: "settings",
    page: "machines",
    item: remote,
  });
  expect(parseRoute("/settings/devices")).toEqual({
    kind: "settings",
    page: "machines",
    item: "local",
  });
  expect(parseRoute(`/settings/machines/${remote}`)).toEqual({
    kind: "settings",
    page: "machines",
    item: remote,
  });
  expect(pathOf({ kind: "settings", page: "machines", item: remote })).toBe(
    `/settings/machines/${remote}`,
  );
  expect(parseRoute(`/settings/${remote}/appearance`)).toEqual({
    kind: "settings",
    page: "general",
  });
  expect(pathOf({ kind: "settings", page: "usage", machine: "local" })).toBe("/settings/usage");
  expect(pathOf({ kind: "settings", page: "machines" })).toBe("/settings/machines");
  expect(pathOf({ kind: "settings", page: "appearance", machine: remote })).toBe(
    "/settings/appearance",
  );
});

test("the window keeps the machine of a settings page", () => {
  const window = new WindowNavigation(parseLayout(null), { kind: "home" }, () => undefined);
  window.arrive({ kind: "settings", page: "executors", machine: remote });
  expect(visibleRoute(window.state.get())).toEqual({
    kind: "settings",
    page: "executors",
    machine: remote,
  });
  window.arrive({ kind: "settings", page: "executors" });
  expect(visibleRoute(window.state.get())).toEqual({ kind: "settings", page: "executors" });
});

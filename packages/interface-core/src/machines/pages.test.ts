import { expect, test } from "bun:test";
import { parsePath, pathOf } from "./pages";

const thread = "2e3176f6-743d-442d-a8a5-5040e6d835d5";
const project = "8e57d614-7e91-4a76-9316-968e1c4b94bc";
const remote = "6f1d2a40-0b7e-4c3a-9c55-0d5c2b7e9a11";

test("old addresses belong to the local machine and keep their short form", () => {
  expect(parsePath(`/c/${thread}`)).toEqual({ kind: "conversation", machine: "local", id: thread });
  expect(parsePath(`/new/${project}`)).toEqual({ kind: "draft", machine: "local", project });
  expect(parsePath("/new")).toEqual({ kind: "draft", machine: "local", project: null });
  expect(pathOf({ kind: "conversation", machine: "local", id: thread })).toBe(`/c/${thread}`);
  expect(pathOf({ kind: "draft", machine: "local", project })).toBe(`/new/${project}`);
});

test("another machine's addresses name the machine", () => {
  const conversation = parsePath(`/c/${remote}/${thread}`);
  expect(conversation).toEqual({ kind: "conversation", machine: remote, id: thread });
  expect(pathOf(conversation)).toBe(`/c/${remote}/${thread}`);
  const draft = parsePath(`/new/${remote}/${project}`);
  expect(draft).toEqual({ kind: "draft", machine: remote, project });
  expect(pathOf(draft)).toBe(`/new/${remote}/${project}`);
  expect(pathOf({ kind: "draft", machine: remote, project: null })).toBe("/new");
  expect(parsePath(`/c/local/${thread}`)).toEqual({
    kind: "conversation",
    machine: "local",
    id: thread,
  });
});

test("malformed machine addresses never reach a page", () => {
  for (const path of [
    `/c/a%2Fb/${thread}`,
    `/c/settings/${thread}`,
    `/c/${remote}/not-a-thread`,
    `/c/${remote}/${thread}/x`,
    "/c/a/b",
  ])
    expect([path, parsePath(path)]).toEqual([path, { kind: "home" }]);
  expect(parsePath(`/new/bad.id/${project}`)).toEqual({
    kind: "draft",
    machine: "local",
    project: null,
  });
});

test("settings of another machine carry the machine only on machine pages", () => {
  expect(parsePath("/settings/executors")).toEqual({ kind: "settings", page: "executors" });
  expect(parsePath("/settings/machines")).toEqual({ kind: "settings", page: "machines" });
  const usage = parsePath(`/settings/${remote}/usage`);
  expect(usage).toEqual({ kind: "settings", page: "usage", machine: remote });
  expect(pathOf(usage)).toBe(`/settings/${remote}/usage`);
  const item = parsePath(`/settings/${remote}/executors/exe%2Fone`);
  expect(item).toEqual({ kind: "settings", page: "executors", machine: remote, item: "exe/one" });
  expect(pathOf(item)).toBe(`/settings/${remote}/executors/exe%2Fone`);
  expect(parsePath(`/settings/${remote}/appearance`)).toEqual({
    kind: "settings",
    page: "general",
  });
  expect(pathOf({ kind: "settings", page: "appearance", machine: remote })).toBe(
    "/settings/appearance",
  );
  expect(pathOf({ kind: "settings", page: "machines", item: "local" })).toBe(
    "/settings/machines/local",
  );
});

import { expect, test } from "bun:test";
import { classifyInput, repositoryReference } from "./palette-input";
import { type PaletteState, paletteStart, paletteStep, topOf } from "./palette-stack";
import { defaultParent, displayNameProblem, nameProblem } from "./project-name";
import { parseRecentPlaces, rememberPlace } from "./recent-places";

test("the smart input tells paths, repositories and filter text apart", () => {
  expect(classifyInput("  ")).toEqual({ kind: "empty" });
  for (const path of [
    "/srv",
    "~",
    "~/code",
    "./x",
    "..",
    "C:\\Users",
    "d:/",
    "c:",
    "\\\\host\\share",
  ])
    expect([path, classifyInput(path).kind]).toEqual([path, "path"]);
  for (const source of [
    "https://github.com/acme/rocket",
    "ssh://git@example.com/acme/rocket.git",
    "git@github.com:acme/rocket.git",
    "acme/rocket",
  ])
    expect([source, classifyInput(source).kind]).toEqual([source, "repository"]);
  for (const words of ["atlas", "new project", "src/app/x", "c"])
    expect([words, classifyInput(words).kind]).toEqual([words, "filter"]);
});

test("repository references parse into host, owner and name", () => {
  expect(repositoryReference("acme/rocket")).toEqual({
    source: "acme/rocket",
    host: "github.com",
    owner: "acme",
    name: "rocket",
  });
  expect(repositoryReference("https://github.com/acme/rocket/tree/main/src")).toMatchObject({
    host: "github.com",
    owner: "acme",
    name: "rocket",
  });
  expect(repositoryReference("git@gitlab.com:group/sub/tool.git")).toMatchObject({
    host: "gitlab.com",
    owner: "group/sub",
    name: "tool",
  });
  expect(repositoryReference("ssh://git@code.example.com:2222/team/app.git")).toMatchObject({
    host: "code.example.com",
    owner: "team",
    name: "app",
  });
  expect(repositoryReference("github.com/acme/rocket")).toMatchObject({ name: "rocket" });
  expect(repositoryReference("https://user:secret@github.com/acme/rocket")).toBeNull();
  expect(repositoryReference("ftp://github.com/acme/rocket")).toBeNull();
  expect(repositoryReference("file:///srv/git/source.git")).toEqual({
    source: "file:///srv/git/source.git",
    host: "",
    owner: "",
    name: "source",
  });
  expect(repositoryReference("acme")).toBeNull();
  expect(repositoryReference("acme/../x")).toBeNull();
});

function typed(state: PaletteState, input: string): PaletteState {
  const next = paletteStep(state, { kind: "type", input });
  if (next === null) throw Error("typing closed the palette");
  return next;
}

test("typing a path or a repository at the root moves into that view with the text", () => {
  const start = paletteStart();
  const filtered = typed(start, "git");
  expect(filtered.stack).toEqual([{ view: { kind: "sources" }, input: "git" }]);
  const browsing = typed(filtered, "~/code/kraka");
  expect(browsing.stack).toEqual([
    { view: { kind: "sources" }, input: "" },
    { view: { kind: "folder", purpose: "add" }, input: "", location: "~/code/kraka" },
  ]);
  expect(typed(browsing, "sr").stack).toEqual([
    { view: { kind: "sources" }, input: "" },
    { view: { kind: "folder", purpose: "add" }, input: "sr", location: "~/code/kraka" },
  ]);
  expect(topOf(typed(start, "~"))).toEqual({
    view: { kind: "folder", purpose: "add" },
    input: "~",
  });
  const located = paletteStep(browsing, { kind: "locate", location: "/srv", input: "" });
  expect(located === null ? null : topOf(located)).toEqual({
    view: { kind: "folder", purpose: "add" },
    input: "",
    location: "/srv",
  });
  const cloning = typed(start, "acme/rocket");
  expect(topOf(cloning)).toEqual({ view: { kind: "repository" }, input: "acme/rocket" });
});

test("back pops one level, closes at the root, and crumbs jump to their level", () => {
  let state = paletteStart();
  state = paletteStep(state, { kind: "open", view: { kind: "repository" }, input: "" }) ?? state;
  state =
    paletteStep(state, { kind: "clone", clone: { source: "acme/rocket", name: "rocket" } }) ??
    state;
  expect(state.stack.map((level) => level.view.kind)).toEqual(["sources", "repository", "folder"]);
  expect(state.clone).toEqual({ source: "acme/rocket", name: "rocket" });
  const jumped = paletteStep(state, { kind: "jump", depth: 0 });
  expect(jumped?.stack.length).toBe(1);
  expect(paletteStep(state, { kind: "jump", depth: 7 })).toBe(state);
  const popped = paletteStep(state, { kind: "back" });
  expect(popped?.stack.length).toBe(2);
  expect(paletteStep(paletteStart(), { kind: "back" })).toBeNull();
});

test("choosing a location returns to the new project view with the parent kept", () => {
  let state = paletteStart({ kind: "create" }, "demo");
  state =
    paletteStep(state, {
      kind: "open",
      view: { kind: "folder", purpose: "location" },
      input: "~/code",
    }) ?? state;
  state = paletteStep(state, { kind: "parent", parent: "/Users/ada/code" }) ?? state;
  expect(topOf(state)).toEqual({ view: { kind: "create" }, input: "demo" });
  expect(state.parent).toBe("/Users/ada/code");
  expect(paletteStep(state, { kind: "git", git: false })?.git).toBe(false);
  expect(paletteStep(state, { kind: "reset", view: { kind: "sources" }, input: "" })).toEqual(
    paletteStart(),
  );
});

test("folder names follow the host's rules and display names have their own", () => {
  expect(nameProblem("")).toBe("empty");
  expect(nameProblem("..")).toBe("reserved");
  expect(nameProblem(" demo")).toBe("edges");
  expect(nameProblem("demo.")).toBe("edges");
  expect(nameProblem("a/b")).toBe("characters");
  expect(nameProblem("a:b")).toBe("characters");
  expect(nameProblem("x".repeat(256))).toBe("long");
  expect(nameProblem("新项目")).toBeNull();
  expect(displayNameProblem("")).toBeNull();
  expect(displayNameProblem(" Atlas")).toBe("edges");
  expect(displayNameProblem("a\u0007")).toBe("characters");
  expect(displayNameProblem("x".repeat(121))).toBe("long");
});

test("the clone destination defaults to the last parent, a project parent, then home", () => {
  const places = {
    separator: "/" as const,
    home: "/Users/ada",
    places: [
      { kind: "home" as const, path: "/Users/ada" },
      { kind: "projectParent" as const, path: "/Users/ada/code" },
    ],
  };
  expect(defaultParent(["/srv/work"], places)).toBe("/srv/work");
  expect(defaultParent([], places)).toBe("/Users/ada/code");
  expect(defaultParent([], { ...places, places: [] })).toBe("/Users/ada");
  expect(defaultParent([], null)).toBeNull();
});

test("recent places keep five per environment, newest first, without repeats", () => {
  let recent = {};
  for (const path of ["/a", "/b", "/c", "/d", "/e", "/f", "/c"])
    recent = rememberPlace(recent, "env", path);
  expect(recent).toEqual({ env: ["/c", "/f", "/e", "/d", "/b"] });
  expect(rememberPlace(recent, "other", "/x")).toMatchObject({ other: ["/x"] });
  expect(parseRecentPlaces({ env: ["/a", "/a", 3, "", "/b"], bad: "x", list: [] })).toEqual({
    env: ["/a", "/b"],
    list: [],
  });
  expect(parseRecentPlaces(null)).toEqual({});
  expect(parseRecentPlaces([])).toEqual({});
});

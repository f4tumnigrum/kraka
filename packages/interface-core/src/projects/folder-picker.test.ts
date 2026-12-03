import { expect, test } from "bun:test";
import {
  locationShown,
  pastedJump,
  pickerAim,
  pickerBackspace,
  pickerPlaces,
  pickerQuery,
  pickerTarget,
  pickerTyping,
  primaryLabel,
  rebaseMissing,
  rememberedAfter,
  resolveLocation,
} from "./folder-picker";
import { splitTyped } from "./palette-input";
import type { FolderEntry } from "./project-types";

const home = "/Users/ada";
const entry = (name: string, projectId: string | null = null): FolderEntry => ({
  name,
  hidden: false,
  git: false,
  projectId,
});

test("typed text is a path when it starts like one or holds a separator, otherwise a filter", () => {
  for (const text of ["", "kr", ".config", "new idea", "Café"])
    expect([text, pickerTyping(text)]).toEqual([text, "filter"]);
  for (const text of [
    "/",
    "/srv",
    "~",
    "~/code",
    "C:",
    "d:\\",
    "\\\\host\\share",
    "a/b",
    "./x",
    "..\\up",
  ])
    expect([text, pickerTyping(text)]).toEqual([text, "path"]);
});

test("a typed path splits into a location and the remainder", () => {
  expect(splitTyped("~/code/exis")).toEqual({ location: "~/code/", input: "exis" });
  expect(splitTyped("/srv/")).toEqual({ location: "/srv/", input: "" });
  expect(splitTyped("C:\\Users\\ada")).toEqual({ location: "C:\\Users\\", input: "ada" });
  expect(splitTyped("~")).toBeNull();
  expect(pastedJump("", "/srv/example/atlas")).toBe("/srv/example/atlas");
  expect(pastedJump("atlas", "~/code/kraka")).toBe("~/code/kraka");
  expect(pastedJump("", "/")).toBeNull();
  expect(pastedJump("~", "~/")).toBeNull();
  expect(pastedJump("~/code/", "~/code")).toBeNull();
  expect(pastedJump("", "co/de")).toBeNull();
});

test("the picker starts at the most recent parent, then home, and resolves its location", () => {
  expect(resolveLocation(undefined, [], home, "/")).toBe(home);
  expect(resolveLocation(undefined, ["/srv/example"], home, "/")).toBe("/srv/example");
  expect(resolveLocation("~/code/", [], home, "/")).toBe("/Users/ada/code");
  expect(resolveLocation("/srv/./x/..", [], home, "/")).toBe("/srv");
  expect(resolveLocation("not absolute", ["/srv"], home, "/")).toBe("/srv");
});

test("filter text stays in the location, typed paths resolve relative to it unless absolute", () => {
  const at = "/Users/ada/code";
  expect(pickerQuery(at, "", home, "/")).toEqual({ typing: "filter", directory: at, partial: "" });
  expect(pickerQuery(at, "pro", home, "/")).toEqual({
    typing: "filter",
    directory: at,
    partial: "pro",
  });
  expect(pickerQuery(at, "clients/no", home, "/")).toEqual({
    typing: "path",
    directory: "/Users/ada/code/clients",
    partial: "no",
  });
  expect(pickerQuery(at, "../Documents/", home, "/")).toEqual({
    typing: "path",
    directory: "/Users/ada/Documents",
    partial: "",
  });
  expect(pickerQuery(at, "~/Desk", home, "/")).toEqual({
    typing: "path",
    directory: home,
    partial: "Desk",
  });
  expect(pickerQuery(at, "/srv/ex", home, "/")).toEqual({
    typing: "path",
    directory: "/srv",
    partial: "ex",
  });
});

test("a missing location moves to its nearest folder and keeps the rest as a typed path", () => {
  const missing = {
    kind: "missing" as const,
    path: "/Users/ada/code/new-idea",
    nearest: "/Users/ada/code",
    remainder: ["new-idea"],
    creatable: true,
  };
  expect(rebaseMissing(missing, "app", "/")).toEqual({
    location: "/Users/ada/code",
    input: "new-idea/app",
  });
  expect(rebaseMissing(missing, "", "/")).toEqual({
    location: "/Users/ada/code",
    input: "./new-idea",
  });
  expect(rebaseMissing({ ...missing, nearest: null }, "", "/")).toBeNull();
  expect(rebaseMissing({ kind: "listed", path: "/", projectId: null, entries: [] }, "", "/")).toBe(
    null,
  );
});

test("the primary action targets the highlighted row, the typed path, or the location", () => {
  const filter = { typing: "filter" as const, directory: "/Users/ada/code", partial: "pro" };
  const path = { typing: "path" as const, directory: "/Users/ada/code", partial: "fresh" };
  const row = entry("prototypes");
  expect(pickerAim("add", filter, null, null)).toEqual({ pick: null, partial: "" });
  expect(pickerAim("add", filter, row, null)).toEqual({ pick: row, partial: "" });
  expect(pickerAim("add", path, null, null)).toEqual({ pick: null, partial: "fresh" });
  expect(pickerAim("destination", filter, null, "rocket")).toEqual({
    pick: null,
    partial: "rocket",
  });
  expect(pickerTarget(filter, null)).toBe("here");
  expect(pickerTarget(filter, row)).toBe("row");
  expect(pickerTarget(path, null)).toBe("typed");
});

test("the primary label names the folder it acts on", () => {
  expect(primaryLabel("add", { kind: "add", path: "/Users/ada/code" }, home, "/")).toEqual({
    kind: "add",
    name: "code",
  });
  expect(
    primaryLabel("add", { kind: "open", path: "/srv/atlas", projectId: "p1" }, home, "/"),
  ).toEqual({ kind: "open", name: "atlas" });
  expect(primaryLabel("add", { kind: "createAdd", path: "/x/y" }, home, "/")).toEqual({
    kind: "createAdd",
  });
  expect(primaryLabel("location", null, "/srv", "/")).toEqual({ kind: "use", name: "srv" });
  expect(primaryLabel("destination", null, "/srv", "/")).toEqual({ kind: "clone", name: "srv" });
  expect(primaryLabel("add", null, "/", "/")).toEqual({ kind: "add", name: "/" });
});

test("places list home, then folders holding projects, then roots, once each", () => {
  expect(
    pickerPlaces({
      separator: "/",
      home,
      places: [
        { kind: "root", path: "/" },
        { kind: "project", path: "/srv/atlas" },
        { kind: "projectParent", path: "/srv" },
        { kind: "home", path: home },
        { kind: "projectParent", path: "/srv" },
      ],
    }).map((place) => place.path),
  ).toEqual([home, "/srv", "/"]);
});

test("the location and the typed text together give the folder to list and the filter", () => {
  const at = "/Users/ada/code";
  const steps: [string, string, string][] = [
    ["", at, ""],
    ["k", at, "k"],
    ["kraka/", "/Users/ada/code/kraka", ""],
    ["kraka/sr", "/Users/ada/code/kraka", "sr"],
    ["../", home, ""],
    ["/srv/", "/srv", ""],
  ];
  for (const [input, directory, partial] of steps)
    expect([input, pickerQuery(at, input, home, "/")]).toMatchObject([
      input,
      { directory, partial },
    ]);
});

test("backspace on an empty field goes up, on a typed folder drops its last part", () => {
  expect(pickerBackspace("", true)).toEqual({ kind: "up" });
  expect(pickerBackspace("", false)).toBeNull();
  expect(pickerBackspace("kr", true)).toBeNull();
  expect(pickerBackspace("kraka/src/", true)).toEqual({ kind: "retype", input: "kraka/" });
  expect(pickerBackspace("kraka/", true)).toBeNull();
  expect(pickerBackspace("kraka/sr", true)).toBeNull();
  expect(pickerBackspace("/srv/example/", true)).toEqual({ kind: "retype", input: "/srv/" });
  expect(pickerBackspace("C:\\Users\\ada\\", true)).toEqual({
    kind: "retype",
    input: "C:\\Users\\",
  });
});

test("an absolute typed path hides the location before the field", () => {
  for (const input of ["", "kr", "kraka/src", "../up"])
    expect([input, locationShown(input)]).toEqual([input, true]);
  for (const input of ["/srv", "~/code", "~", "C:\\x", "\\\\host\\share"])
    expect([input, locationShown(input)]).toEqual([input, false]);
});

test("a pasted absolute path jumps there, typing it key by key does not", () => {
  expect(pastedJump("", "/Users/ada/code/kraka")).toBe("/Users/ada/code/kraka");
  expect(pastedJump("kr", "C:\\Users\\ada")).toBe("C:\\Users\\ada");
  let typed = "";
  for (const key of "/srv/example") {
    const next = typed + key;
    expect([next, pastedJump(typed, next)]).toEqual([next, null]);
    typed = next;
  }
});

test("a confirmed action remembers the folder browsed to and the target's parent", () => {
  expect(rememberedAfter("/Users/ada/code", "/Users/ada/code/kraka", "/")).toEqual([
    "/Users/ada/code",
  ]);
  expect(rememberedAfter("/Users/ada/code", "/Users/ada/code", "/")).toEqual(["/Users/ada"]);
  expect(rememberedAfter("/Users/ada/code", "/srv/example/atlas", "/")).toEqual([
    "/Users/ada/code",
    "/srv/example",
  ]);
  expect(rememberedAfter(null, "/srv/atlas", "/")).toEqual(["/srv"]);
  expect(rememberedAfter(null, "/", "/")).toEqual([]);
});

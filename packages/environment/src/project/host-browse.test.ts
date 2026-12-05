import { expect, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import { ProjectIdSchema } from "@kraka/protocol";
import { browseHostPath, expandTyped, hostPlaces, locateHostPath } from "./host-browse";

function withTree(run: (root: string) => void) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "kraka-host-")));
  try {
    run(root);
  } finally {
    chmodSync(root, 0o700);
    rmSync(root, { recursive: true, force: true });
  }
}

test("a typed path expands the home directory and nothing relative", () => {
  expect(expandTyped("~", "/home/me")).toBe("/home/me");
  expect(expandTyped("~/code/../work", "/home/me")).toBe("/home/me/work");
  expect(expandTyped("/srv//x/", "/home/me")).toBe("/srv/x");
  expect(expandTyped("code", "/home/me")).toBeNull();
  expect(expandTyped("~other/x", "/home/me")).toBeNull();
});

test("a listing filters by prefix and kind and marks hidden, git and project folders", () =>
  withTree((root) => {
    const state = join(root, "state");
    for (const name of ["alpha", "Alpine", "beta", ".hidden", "repo", "state"])
      mkdirSync(join(root, name));
    mkdirSync(join(root, "repo", ".git"));
    writeFileSync(join(root, "almanac.txt"), "x");
    symlinkSync(state, join(root, "al-state"));
    symlinkSync(join(root, "beta"), join(root, "al-beta"));
    const project = v.parse(ProjectIdSchema, "prj-repo");
    const listed = (prefix: string, directoriesOnly: boolean, after: string | null = null) =>
      browseHostPath({
        path: root,
        after,
        directoriesOnly,
        prefix,
        excluded: [state],
        projects: new Map([[join(root, "repo"), project]]),
        home: root,
      });
    expect(listed("al", true)).toEqual({
      kind: "listed",
      path: root,
      parent: join(root, ".."),
      projectId: null,
      entries: [
        { name: "Alpine", kind: "directory" as const, hidden: false, projectId: null, git: false },
        { name: "al-beta", kind: "directory" as const, hidden: false, projectId: null, git: false },
        { name: "alpha", kind: "directory" as const, hidden: false, projectId: null, git: false },
      ].filter((entry) => process.platform !== "linux" || entry.name !== "Alpine"),
      next: null,
    });
    const all = listed("", false);
    if (all.kind !== "listed") throw Error("Expected a listing");
    expect(all.entries.map((e) => e.name)).not.toContain("state");
    expect(all.entries.map((e) => e.name)).not.toContain("al-state");
    expect(all.entries.find((e) => e.name === ".hidden")?.hidden).toBe(true);
    expect(all.entries.find((e) => e.name === "repo")).toMatchObject({
      projectId: project,
      git: true,
    });
    expect(all.entries.at(-1)).toMatchObject({ name: "almanac.txt", kind: "file" });
    expect(listed("", false, "%%%")).toEqual({ kind: "refused", reason: "cursorInvalid" });
    expect(
      browseHostPath({
        path: join(root, "al-state"),
        after: null,
        directoriesOnly: true,
        prefix: "",
        excluded: [state],
        projects: new Map(),
      }),
    ).toEqual({ kind: "refused", reason: "privatePath" });
  }));

test("a missing path names its nearest existing folder and whether it can be created", () =>
  withTree((root) => {
    expect(locateHostPath(join(root, "new", "deeper"), [], root)).toEqual({
      kind: "missing",
      path: join(root, "new", "deeper"),
      nearest: root,
      remainder: ["new", "deeper"],
      creatable: true,
    });
    expect(locateHostPath("~/fresh", [], root)).toMatchObject({
      kind: "missing",
      nearest: root,
      remainder: ["fresh"],
    });
    const locked = join(root, "locked");
    mkdirSync(locked);
    chmodSync(locked, 0o500);
    if (process.getuid?.() !== 0)
      expect(locateHostPath(join(locked, "x"), [], root)).toMatchObject({
        kind: "missing",
        nearest: locked,
        creatable: false,
      });
    chmodSync(locked, 0o700);
    expect(locateHostPath(join(root, "state", "x"), [join(root, "state")], root)).toEqual({
      kind: "refused",
      reason: "privatePath",
    });
    mkdirSync(join(root, "state"));
    expect(locateHostPath(join(root, "state", "x"), [join(root, "state")], root)).toEqual({
      kind: "refused",
      reason: "privatePath",
    });
  }));

test("places hold home, project folders and their parents, and the filesystem roots", () =>
  withTree((root) => {
    const project = join(root, "work", "app");
    mkdirSync(project, { recursive: true });
    expect(
      hostPlaces({
        projectRoots: [project, join(root, "state", "scratch")],
        excluded: [join(root, "state")],
        home: root,
        platform: "linux",
      }),
    ).toEqual({
      platform: "linux",
      separator: "/",
      home: root,
      places: [
        { kind: "home", path: root },
        { kind: "project", path: project },
        { kind: "projectParent", path: join(root, "work") },
        { kind: "root", path: "/" },
      ],
    });
  }));

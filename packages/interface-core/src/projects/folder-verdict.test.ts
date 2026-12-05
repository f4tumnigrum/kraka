import { expect, test } from "bun:test";
import { creationView } from "./creation-view";
import { folderVerdict } from "./folder-verdict";
import type { Creation, FolderListing } from "./project-types";

const listed: FolderListing = {
  kind: "listed",
  path: "/Users/ada/code",
  projectId: null,
  entries: [
    { name: "atlas", hidden: false, git: true, projectId: "prj-atlas" },
    { name: "notes", hidden: false, git: false, projectId: null },
  ],
};

test("adding a folder adds, opens a registered one, or creates a missing one", () => {
  expect(folderVerdict("add", null, "", null, "/")).toEqual({
    target: null,
    action: null,
    problem: null,
  });
  expect(folderVerdict("add", listed, "", null, "/").action).toEqual({
    kind: "add",
    path: "/Users/ada/code",
  });
  expect(folderVerdict("add", listed, "notes", null, "/").action).toEqual({
    kind: "add",
    path: "/Users/ada/code/notes",
  });
  expect(folderVerdict("add", listed, "no", listed.entries[0] ?? null, "/").action).toEqual({
    kind: "open",
    path: "/Users/ada/code/atlas",
    projectId: "prj-atlas",
  });
  const fresh = folderVerdict("add", listed, "rocket", null, "/");
  expect(fresh.action).toEqual({ kind: "createAdd", path: "/Users/ada/code/rocket" });
  expect(fresh.target).toMatchObject({ base: "/Users/ada/code", creates: ["rocket"] });
  expect(folderVerdict("add", listed, "bad:name", null, "/").problem).toBe("invalid");
});

test("a missing directory reports what would be created and whether it can be", () => {
  const missing: FolderListing = {
    kind: "missing",
    path: "/Users/ada/new/deep",
    nearest: "/Users/ada",
    remainder: ["new", "deep"],
    creatable: true,
  };
  const verdict = folderVerdict("add", missing, "app", null, "/");
  expect(verdict.action).toEqual({ kind: "createAdd", path: "/Users/ada/new/deep/app" });
  expect(verdict.target?.creates).toEqual(["new", "deep", "app"]);
  expect(folderVerdict("add", { ...missing, creatable: false }, "", null, "/")).toMatchObject({
    action: null,
    problem: "missing",
  });
  expect(
    folderVerdict("add", { kind: "refused", path: "/etc/x", problem: "unreadable" }, "", null, "/"),
  ).toMatchObject({ action: null, problem: "unreadable" });
});

test("clone destinations clone into a free folder and refuse a registered project", () => {
  expect(folderVerdict("destination", listed, "rocket", null, "/").action).toEqual({
    kind: "createClone",
    path: "/Users/ada/code/rocket",
  });
  expect(folderVerdict("destination", listed, "notes", null, "/").action).toEqual({
    kind: "clone",
    path: "/Users/ada/code/notes",
  });
  expect(folderVerdict("destination", listed, "atlas", null, "/").problem).toBe("taken");
  expect(folderVerdict("location", listed, "", null, "/").action).toEqual({
    kind: "use",
    path: "/Users/ada/code",
  });
  expect(folderVerdict("location", listed, "nope", null, "/").problem).toBe("missing");
});

test("windows names compare without case", () => {
  const windows: FolderListing = { ...listed, path: "C:\\code" };
  expect(folderVerdict("add", windows, "ATLAS", null, "\\").action).toEqual({
    kind: "open",
    path: "C:\\code\\atlas",
    projectId: "prj-atlas",
  });
});

const creation = (state: Creation["state"]): Creation => ({
  id: "op",
  kind: "clone",
  name: "rocket",
  source: "acme/rocket",
  destination: "/Users/ada/code/rocket",
  state,
});

test("a creation's view says what can be done at each step", () => {
  expect(
    creationView(
      creation({ kind: "running", stage: "cloning", phase: "Receiving objects", percent: 41.6 }),
    ),
  ).toMatchObject({
    tone: "running",
    percent: 42,
    cancel: true,
    retry: false,
    blocksSending: true,
  });
  expect(
    creationView(creation({ kind: "running", stage: "registering", phase: null, percent: null }))
      .cancel,
  ).toBe(false);
  expect(
    creationView(creation({ kind: "failed", stage: "cloning", reason: "hostUnreachable" })),
  ).toMatchObject({ tone: "failed", retry: true, dismiss: true, reason: "hostUnreachable" });
  expect(
    creationView(creation({ kind: "failed", stage: "validating", reason: "addingDisabled" })).retry,
  ).toBe(false);
  expect(creationView(creation({ kind: "cancelled" }))).toMatchObject({
    retry: true,
    dismiss: true,
  });
  expect(creationView(creation({ kind: "done", projectId: "p" }))).toMatchObject({
    tone: "done",
    blocksSending: false,
  });
});

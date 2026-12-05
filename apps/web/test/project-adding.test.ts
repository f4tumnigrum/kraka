import { expect, test } from "bun:test";
import { RequestResultSchema } from "@kraka/protocol";
import * as v from "valibot";
import { rejection } from "../../../tools/fixtures/shared/settled";
import { catalogFeed } from "../src/platform/live/catalog-feed";
import {
  type CreationNote,
  type CreationNotes,
  projectAdding,
} from "../src/platform/live/project-adding";
import { LinkDouble } from "./link-double";

const result = (value: unknown) => v.parse(RequestResultSchema, value);
const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value));
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function memoryNotes(seed: Record<string, Record<string, CreationNote>> = {}): CreationNotes {
  const held = new Map(Object.entries(seed));
  return {
    read: (environment) => held.get(environment) ?? {},
    write: (environment, notes) => {
      held.set(environment, { ...notes });
    },
  };
}

function project(id: string, realPath: string, extra: Record<string, unknown> = {}): unknown {
  return {
    id,
    environmentId: "studio",
    version: "3",
    root: {
      directoryId: `dir-${id}`,
      generation: "1",
      realPath,
      repository: null,
      origin: null,
      relativeToCheckout: null,
    },
    ...extra,
  };
}

const facts = {
  scope: "environment",
  pairedDevicesFullAccess: true,
  addProjects: true,
  browseHost: true,
  manageProjects: true,
  refreshQuota: true,
  administerAccess: true,
};

function setup(
  options: {
    readonly notes?: CreationNotes;
    readonly creations?: unknown[];
    readonly projects?: unknown[];
    readonly access?: unknown[];
  } = {},
) {
  const link = new LinkDouble();
  link.answer("project.list", result({ kind: "projectList", projects: options.projects ?? [] }));
  for (const access of options.access ?? [facts])
    link.answer("project.access", result({ kind: "projectAccess", access }));
  link.answer(
    "project.creations",
    result({ kind: "projectCreations", creations: options.creations ?? [] }),
  );
  const feed = catalogFeed(link);
  const projects = projectAdding(link, feed, options.notes ?? memoryNotes());
  return { link, feed, projects };
}

function creation(sequence: number, state: unknown, operation = "clone"): unknown {
  return { operationId: "op-1", operation, sequence, state };
}

test("access follows the link and the host's access facts", async () => {
  const { link, projects } = setup({
    access: [facts, { ...facts, scope: "project", addProjects: false, manageProjects: false }],
  });
  expect(projects.access.get()).toEqual({
    scope: "environment",
    add: "offline",
    manage: false,
    administer: false,
  });
  link.connect({ minor: 12 });
  expect(projects.access.get().add).toBe("outdated");
  link.connect({ minor: 13 });
  await flush();
  expect(projects.access.get()).toEqual({
    scope: "environment",
    add: null,
    manage: true,
    administer: true,
  });
  link.notice({ kind: "project.listChanged" });
  await flush();
  expect(projects.access.get()).toEqual({
    scope: "project",
    add: "limited",
    manage: false,
    administer: true,
  });
  link.disconnect();
  expect(projects.access.get().add).toBe("offline");
});

test("browsing lists folders only, reports missing paths and refused folders", async () => {
  const { link, projects } = setup();
  link.connect({ minor: 13 });
  const listed = (entries: unknown[], next: string | null) =>
    result({
      kind: "hostDirectoryListed",
      directory: {
        kind: "listed",
        path: "/Users/ada",
        parent: "/Users",
        projectId: null,
        entries,
        next,
      },
    });
  link.answer(
    "host.listDirectory",
    listed(
      [
        { name: "code", kind: "directory", hidden: false, projectId: null, git: false },
        { name: "notes.txt", kind: "file", hidden: false, projectId: null, git: false },
      ],
      "page-2",
    ),
  );
  link.answer(
    "host.listDirectory",
    listed([{ name: "atlas", kind: "directory", hidden: false, projectId: "p1", git: true }], null),
  );
  link.answer(
    "host.listDirectory",
    result({
      kind: "hostDirectoryListed",
      directory: {
        kind: "missing",
        path: "/Users/ada/new/app",
        nearest: "/Users/ada",
        remainder: ["new", "app"],
        creatable: true,
      },
    }),
  );
  link.reject("host.listDirectory", {
    kind: "workspaceRefused",
    operation: "hostList",
    reason: "privatePath",
  });
  expect(await projects.browse("~")).toEqual({
    kind: "listed",
    path: "/Users/ada",
    projectId: null,
    entries: [
      { name: "code", hidden: false, git: false, projectId: null },
      { name: "atlas", hidden: false, git: true, projectId: "p1" },
    ],
  });
  expect(plain(link.callsOf("host.listDirectory"))).toEqual([
    { directory: "~", after: null, directoriesOnly: true },
    { directory: "~", after: "page-2", directoriesOnly: true },
  ]);
  expect(await projects.browse("/Users/ada/new/app")).toMatchObject({
    kind: "missing",
    remainder: ["new", "app"],
    creatable: true,
  });
  expect(await projects.browse("/private/kraka")).toEqual({
    kind: "refused",
    path: "/private/kraka",
    problem: "private",
  });
});

test("adding sends the typed path, updates the catalog and explains refusals", async () => {
  const { link, feed, projects } = setup();
  link.connect({ minor: 13 });
  await flush();
  link.answer(
    "project.add",
    result({
      kind: "projectAdded",
      added: {
        project: project("p-new", "/Users/ada/rocket"),
        existing: false,
        createdDirectories: 1,
        relations: [
          { kind: "inside", projectId: "p-home", path: "/Users/ada" },
          { kind: "contains", projectId: "p-docs", path: "/Users/ada/rocket/docs" },
        ],
      },
    }),
  );
  link.reject("project.add", { kind: "projectRefused", operation: "add", reason: "missing" });
  expect(await projects.add("~/rocket", true)).toEqual({
    projectId: "p-new",
    existing: false,
    created: 1,
    relations: [
      { kind: "inside", projectId: "p-home", path: "/Users/ada" },
      { kind: "contains", projectId: "p-docs", path: "/Users/ada/rocket/docs" },
    ],
  });
  expect(plain(link.callsOf("project.add"))).toEqual([{ path: "~/rocket", createMissing: true }]);
  expect(feed.catalog.get().projects.map((held) => held.name)).toEqual(["rocket"]);
  expect(await rejection(projects.add("~/gone", false))).toMatchObject({ key: "why.addp.missing" });
});

test("a clone is followed to completion and lands in the catalog", async () => {
  const notes = memoryNotes();
  const { link, feed, projects } = setup({ notes });
  link.connect({ minor: 13 });
  await flush();
  link.answer(
    "project.clone",
    result({ kind: "projectCreation", creation: creation(1, { kind: "queued" }) }),
  );
  link.answer(
    "project.creation",
    result({
      kind: "projectCreation",
      creation: creation(2, {
        kind: "started",
        stage: "cloning",
        progress: { phase: "Receiving objects", percent: 42, completed: 42, total: 100 },
      }),
    }),
  );
  link.answer(
    "project.creation",
    result({
      kind: "projectCreation",
      creation: creation(3, {
        kind: "completed",
        project: project("p-rocket", "/Users/ada/rocket"),
      }),
    }),
  );
  const id = await projects.clone("acme/rocket", "/Users/ada/rocket", "rocket");
  expect(id).toBe("op-1");
  expect(projects.creations.get()[0]).toMatchObject({
    id: "op-1",
    kind: "clone",
    name: "rocket",
    source: "acme/rocket",
  });
  expect(notes.read("studio")["op-1"]).toMatchObject({ name: "rocket" });
  for (let turn = 0; turn < 6; turn++) await flush();
  expect(projects.creations.get()[0]?.state).toEqual({ kind: "done", projectId: "p-rocket" });
  expect(feed.catalog.get().projects.map((held) => held.id)).toEqual(["p-rocket"]);
  expect(notes.read("studio")["op-1"]).toBeUndefined();
  expect(
    (plain(link.callsOf("project.creation")) as { after: number }[]).map((call) => call.after),
  ).toEqual([1, 2]);
});

test("failed and cancelled clones keep their reason, can be retried and dismissed", async () => {
  const { link, projects } = setup();
  link.connect({ minor: 13 });
  await flush();
  const second = (sequence: number, state: unknown) =>
    result({
      kind: "projectCreation",
      creation: { operationId: "op-2", operation: "clone", sequence, state },
    });
  link.answer(
    "project.clone",
    result({
      kind: "projectCreation",
      creation: creation(1, { kind: "failed", stage: "cloning", reason: "authenticationRequired" }),
    }),
  );
  link.answer("project.clone", second(1, { kind: "queued" }));
  link.answer("project.creation", second(2, { kind: "started", stage: "cloning", progress: null }));
  link.answer("project.creation", second(3, { kind: "cancelled", stage: "cloning" }));
  link.answer("project.cancelCreation", second(3, { kind: "cancelled", stage: "cloning" }));
  await projects.clone("acme/secret", "/Users/ada/secret", "secret");
  expect(projects.creations.get()[0]?.state).toEqual({
    kind: "failed",
    stage: "cloning",
    reason: "authenticationRequired",
  });
  expect(await projects.retry("op-1")).toBe("op-2");
  expect(plain(link.callsOf("project.clone"))).toEqual([
    { source: "acme/secret", destination: "/Users/ada/secret" },
    { source: "acme/secret", destination: "/Users/ada/secret" },
  ]);
  await projects.cancel("op-2");
  expect(projects.creations.get().map((held) => [held.id, held.state.kind])).toEqual([
    ["op-2", "cancelled"],
  ]);
  projects.dismiss("op-2");
  expect(projects.creations.get()).toEqual([]);
});

test("unfinished creations come back after a reload with their remembered names", async () => {
  const notes = memoryNotes({
    studio: {
      "op-1": { kind: "clone", name: "rocket", source: "acme/rocket", destination: "/x/rocket" },
    },
  });
  const { link, projects } = setup({
    notes,
    creations: [creation(4, { kind: "failed", stage: "cloning", reason: "hostUnreachable" })],
  });
  link.connect({ minor: 13 });
  await flush();
  expect(projects.creations.get()).toEqual([
    {
      id: "op-1",
      kind: "clone",
      name: "rocket",
      source: "acme/rocket",
      destination: "/x/rocket",
      state: { kind: "failed", stage: "cloning", reason: "hostUnreachable" },
    },
  ]);
});

test("a new project waits for its creation and reports a failure as a refusal", async () => {
  const { link, projects } = setup();
  link.connect({ minor: 13 });
  await flush();
  link.answer(
    "project.create",
    result({ kind: "projectCreation", creation: creation(1, { kind: "queued" }, "create") }),
  );
  link.answer(
    "project.create",
    result({
      kind: "projectCreation",
      creation: creation(
        1,
        { kind: "failed", stage: "validating", reason: "existingFile" },
        "create",
      ),
    }),
  );
  link.answer(
    "project.creation",
    result({
      kind: "projectCreation",
      creation: creation(
        2,
        { kind: "completed", project: project("p-demo", "/Users/ada/demo") },
        "create",
      ),
    }),
  );
  expect(await projects.create("/Users/ada", "demo", true)).toBe("p-demo");
  expect(projects.creations.get()).toEqual([]);
  expect(await rejection(projects.create("/Users/ada", "demo", false))).toMatchObject({
    key: "why.creation.existingFile",
  });
  expect(plain(link.callsOf("project.create"))).toEqual([
    { parentPath: "/Users/ada", name: "demo", files: [], git: { commit: false } },
    { parentPath: "/Users/ada", name: "demo", files: [] },
  ]);
});

test("rename sends the base version, removal counts conversations first", async () => {
  const { link, feed, projects } = setup({ projects: [project("p1", "/srv/atlas")] });
  link.connect({ minor: 13 });
  await flush();
  await flush();
  link.answer("project.rename", (payload) =>
    result({
      kind: "projectRenamed",
      project: project("p1", "/srv/atlas", payload.name === null ? {} : { name: payload.name }),
    }),
  );
  link.reject("project.remove", {
    kind: "projectRefused",
    operation: "remove",
    reason: "threadCountChanged",
    threadCount: 4,
  });
  link.answer(
    "project.remove",
    result({ kind: "projectRemoved", removed: { projectId: "p1", threadIds: [] } }),
  );
  await projects.rename("p1", "Atlas");
  expect(plain(link.callsOf("project.rename"))).toEqual([
    { projectId: "p1", baseVersion: "3", name: "Atlas" },
  ]);
  expect(feed.catalog.get().projects[0]?.name).toBe("Atlas");
  expect(await projects.conversations("p1")).toBe(4);
  await projects.remove("p1", 4);
  expect((plain(link.callsOf("project.remove")) as unknown[])[1]).toEqual({
    projectId: "p1",
    expectedThreadCount: 4,
  });
  expect(feed.catalog.get().projects).toEqual([]);
});

test("lookups send names for owner/repo and urls otherwise, and map forge problems", async () => {
  const { link, projects } = setup();
  link.connect({ minor: 13 });
  await flush();
  link.answer(
    "project.lookupRepository",
    result({
      kind: "repositoryLookup",
      lookup: { kind: "unavailable", reason: "notVisible", message: "nope" },
    }),
  );
  link.answer(
    "project.lookupRepository",
    result({
      kind: "repositoryLookup",
      lookup: {
        kind: "found",
        repository: {
          host: "github.com",
          owner: "acme",
          name: "rocket",
          httpsUrl: "https://github.com/acme/rocket.git",
          sshUrl: "git@github.com:acme/rocket.git",
          defaultBranch: "main",
          description: null,
          visibility: "public",
          fork: false,
          archived: false,
          sizeKb: 10,
          pushedAt: "2026-11-30T00:00:00Z",
        },
      },
    }),
  );
  expect(await projects.lookup("acme/secret")).toEqual({
    kind: "unavailable",
    problem: "notVisible",
  });
  expect(await projects.lookup("https://github.com/acme/rocket")).toMatchObject({
    kind: "found",
    repository: { owner: "acme", name: "rocket", source: "https://github.com/acme/rocket.git" },
  });
  expect(plain(link.callsOf("project.lookupRepository"))).toEqual([
    { reference: { kind: "name", owner: "acme", name: "secret" } },
    { reference: { kind: "url", url: "https://github.com/acme/rocket" } },
  ]);
  link.answer(
    "forge.account",
    result({
      kind: "forgeAccount",
      account: {
        host: "github.com",
        tools: { git: "2.47.0", gh: null },
        status: { kind: "unavailable", reason: "toolMissing", message: "no gh" },
      },
    }),
  );
  expect(await projects.forge()).toEqual({ kind: "unavailable", problem: "toolMissing" });
});

test("recent folders asked for while the link is still opening wait for it instead of answering none", async () => {
  const { link, projects } = setup();
  link.setSession({ generation: 1, phase: "opening" });
  link.answer(
    "host.places",
    result({
      kind: "hostPlaces",
      places: { platform: "darwin", separator: "/", home: "/Users/me", places: [] },
    }),
  );
  link.answer(
    "host.recentFolders",
    result({
      kind: "recentFolders",
      complete: true,
      folders: [
        {
          path: "/Users/me/harbor",
          lastUsedAt: 1_000,
          conversations: 1,
          families: ["replay"],
          projectId: null,
          exists: true,
          git: false,
        },
      ],
    }),
  );
  const asked = projects.recentFolders();
  await flush();
  expect(link.callsOf("host.recentFolders")).toEqual([]);
  link.connect({ minor: 15 });
  const found = await asked;
  expect(found.folders.map((folder) => folder.path)).toEqual(["/Users/me/harbor"]);
});

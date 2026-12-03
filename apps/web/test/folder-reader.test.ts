import { expect, test } from "bun:test";
import type { FolderListing } from "@kraka/interface-core";
import { RequestResultSchema } from "@kraka/protocol";
import * as v from "valibot";
import { catalogFeed } from "../src/platform/live/catalog-feed";
import { folderReader, type HeldRead } from "../src/features/projects/folder-reader";
import { projectAdding } from "../src/platform/live/project-adding";
import { LinkDouble } from "./link-double";

const result = (value: unknown) => v.parse(RequestResultSchema, value);
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function listed(path: string, names: readonly string[]) {
  return result({
    kind: "hostDirectoryListed",
    directory: {
      kind: "listed",
      path,
      parent: null,
      projectId: null,
      entries: names.map((name) => ({
        name,
        kind: "directory",
        hidden: false,
        projectId: null,
        git: false,
      })),
      next: null,
    },
  });
}

function setup() {
  const link = new LinkDouble();
  link.answer("project.list", result({ kind: "projectList", projects: [] }));
  link.answer(
    "project.access",
    result({
      kind: "projectAccess",
      access: {
        scope: "environment",
        pairedDevicesFullAccess: true,
        addProjects: true,
        browseHost: true,
        manageProjects: true,
        refreshQuota: true,
        administerAccess: true,
      },
    }),
  );
  link.answer("project.creations", result({ kind: "projectCreations", creations: [] }));
  link.answer("host.listDirectory", (payload) =>
    listed(payload.directory, [`${payload.directory.split("/").at(-1) ?? ""}-child`]),
  );
  link.connect({ minor: 13 });
  const projects = projectAdding(link, catalogFeed(link), {
    read: () => ({}),
    write: () => undefined,
  });
  return { link, projects };
}

function gated(browse: (path: string) => Promise<FolderListing>) {
  const gates = new Map<string, () => void>();
  return {
    browse: (path: string) =>
      new Promise<void>((resolve) => {
        gates.set(path, resolve);
      }).then(() => browse(path)),
    open: (path: string) => {
      gates.get(path)?.();
    },
  };
}

test("rapid typing lists only the folder typed last, even when an earlier reply comes later", async () => {
  const { link, projects } = setup();
  await flush();
  const slow = gated(projects.browse);
  let held: HeldRead | null = null;
  const shown: string[] = [];
  const reader = folderReader({ browse: slow.browse }, 0, (update) => {
    held = update(held);
    shown.push(held.directory);
  });
  reader.read("/Users/ada/a");
  await Bun.sleep(5);
  reader.read("/Users/ada/ab");
  await Bun.sleep(5);
  slow.open("/Users/ada/ab");
  await Bun.sleep(5);
  slow.open("/Users/ada/a");
  await Bun.sleep(5);
  expect(shown).toEqual(["/Users/ada/ab"]);
  expect(held).toMatchObject({
    directory: "/Users/ada/ab",
    listing: { kind: "listed", entries: [{ name: "ab-child" }] },
    failure: null,
  });
  expect(link.callsOf("host.listDirectory").map((call) => call.directory)).toEqual([
    "/Users/ada/ab",
    "/Users/ada/a",
  ]);
});

test("keystrokes inside the settle time send one listing request, and a stopped reader applies nothing", async () => {
  const { link, projects } = setup();
  await flush();
  let held: HeldRead | null = null;
  const reader = folderReader(projects, 30, (update) => {
    held = update(held);
  });
  for (const directory of ["/s", "/sr", "/srv"]) reader.read(directory);
  await Bun.sleep(60);
  expect(link.callsOf("host.listDirectory").map((call) => call.directory)).toEqual(["/srv"]);
  expect(held).toMatchObject({ directory: "/srv" });
  reader.read("/tmp");
  reader.stop();
  await Bun.sleep(60);
  expect(held).toMatchObject({ directory: "/srv" });
});

test("a dropped link keeps the last listing with the failure, and the next read after reconnecting replaces it", async () => {
  const { link, projects } = setup();
  await flush();
  let held: HeldRead | null = null;
  const reader = folderReader(projects, 0, (update) => {
    held = update(held);
  });
  reader.read("/srv");
  await Bun.sleep(10);
  link.disconnect();
  reader.read("/srv/example");
  await Bun.sleep(10);
  expect(held).toMatchObject({
    directory: "/srv/example",
    listed: "/srv",
    listing: { path: "/srv" },
  });
  expect((held as HeldRead | null)?.failure).not.toBeNull();
  link.connect({ minor: 13 });
  reader.read("/srv/example");
  await Bun.sleep(10);
  expect(held).toMatchObject({
    directory: "/srv/example",
    listed: "/srv/example",
    listing: { path: "/srv/example" },
    failure: null,
  });
});

import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
  checkDirectories,
  checkLayouts,
  type DirectoryLayout,
  directoryLayouts,
  findDirectoryViolations,
  type PackageLayout,
  packageLayouts,
} from "./check-layout";
import { repositoryRoot } from "../fixtures/shared/repository";

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

/** A repository with one package, `packages/sample`, holding the given files. */
async function sample(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "kraka-layout-"));
  roots.push(root);
  const all = { "package.json": '{ "name": "@kraka/sample" }', ...files };
  for (const [path, text] of Object.entries(all)) {
    const full = join(root, "packages/sample", path);
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, text);
  }
  return root;
}

const layout: PackageLayout = {
  package: "sample",
  rootFiles: ["index.ts", "testing.ts"],
  domains: ["store", "thread"],
  barrels: "perDomain",
};

// A package that follows every rule. Each failing case below changes one thing in it.
const sound: Record<string, string> = {
  "src/index.ts": 'export * from "./store";\nexport * from "./thread";\n',
  "src/testing.ts": 'export { openStore } from "./store/store";\n',
  "src/store/index.ts": 'export { openStore } from "./store";\n',
  "src/store/store.ts": "export const openStore = 1;\n",
  "src/thread/index.ts": 'export { queue } from "./queue";\n',
  "src/thread/queue.ts":
    'import { openStore } from "../store/store";\nexport const queue = openStore;\n',
  "src/thread/queue.test.ts": 'import { queue } from "./queue";\nexport const seen = queue;\n',
  "src/commands/registry.ts":
    'import { queue } from "../thread/queue";\nexport const run = queue;\n',
  "test/outside.test.ts":
    'import { queue } from "../src/thread/queue";\nexport const seen = queue;\n',
};

test("every listed package of this repository passes", async () => {
  expect(packageLayouts.map((entry) => entry.package)).toEqual([
    "daemon",
    "environment",
    "protocol",
  ]);
  expect(await checkLayouts(repositoryRoot)).toEqual([]);
});

test("a package that follows every rule passes", async () => {
  expect(await checkLayouts(await sample(sound), [layout])).toEqual([]);
});

test("a listed package that does not exist is reported", async () => {
  expect(await checkLayouts(await sample(sound), [{ ...layout, package: "absent" }])).toEqual([
    "packages/absent is listed in packageLayouts but is not a package.",
  ]);
});

test("src/ holds only the listed root files", async () => {
  const root = await sample({ ...sound, "src/stray.ts": "export const stray = 1;\n" });
  expect(await checkLayouts(root, [layout])).toEqual([
    "packages/sample/src/stray.ts is not a listed root file. Move it into a domain directory, or list it in rootFiles.",
  ]);
  expect(
    await checkLayouts(root, [{ ...layout, rootFiles: [...layout.rootFiles, "stray.ts"] }]),
  ).toEqual([]);
});

test("a directory under src/ is a listed domain or a registry directory", async () => {
  const root = await sample({ ...sound, "src/misc/helper.ts": "export const helper = 1;\n" });
  expect(await checkLayouts(root, [{ ...layout, barrels: "none" }])).toEqual([
    "packages/sample/src/misc/ is neither a listed domain nor a registry directory.",
  ]);
  // The same directory passes once it is a domain; commands/ passes without being listed.
  expect(
    await checkLayouts(root, [
      { ...layout, barrels: "none", domains: [...layout.domains, "misc"] },
    ]),
  ).toEqual([]);
});

test("with barrels per domain, each domain directory has an index.ts", async () => {
  const { "src/thread/index.ts": _dropped, ...withoutIndex } = sound;
  const root = await sample({
    ...withoutIndex,
    "src/index.ts": 'export * from "./store";\nexport { queue } from "./thread/queue";\n',
  });
  expect(await checkLayouts(root, [layout])).toEqual([
    "packages/sample/src/thread/ has no index.ts.",
  ]);
  expect(await checkLayouts(root, [{ ...layout, barrels: "none" }])).toEqual([]);
});

test("a file inside the package does not import one of its index files", async () => {
  const root = await sample({
    ...sound,
    // Another domain's index, by directory.
    "src/thread/queue.ts":
      'import { openStore } from "../store";\nexport const queue = openStore;\n',
    // Its own domain's index, and the package root index.
    "src/store/reader.ts":
      'import { openStore } from "./index";\nimport type { Root } from "../index";\nexport const reader: Root = openStore;\n',
    // The package by its own name.
    "test/outside.test.ts": 'import { queue } from "@kraka/sample";\nexport const seen = queue;\n',
    // An entry file other than the root index gets no exemption.
    "src/testing.ts": 'export { openStore } from "./store";\n',
  });
  expect(await checkLayouts(root, [layout])).toEqual([
    "packages/sample/src/store/reader.ts:1 imports ./index, which is packages/sample/src/store/index.ts. Import the module file itself; an index file is for other packages.",
    "packages/sample/src/store/reader.ts:2 imports ../index, which is packages/sample/src/index.ts. Import the module file itself; an index file is for other packages.",
    "packages/sample/src/testing.ts:1 imports ./store, which is packages/sample/src/store/index.ts. Import the module file itself; an index file is for other packages.",
    "packages/sample/src/thread/queue.ts:1 imports ../store, which is packages/sample/src/store/index.ts. Import the module file itself; an index file is for other packages.",
    "packages/sample/test/outside.test.ts:1 imports @kraka/sample, its own package. Import the module file itself.",
  ]);
});

test("a file under testing/ may load the root index, and no other index", async () => {
  // Passing: a stand-in main program runs the real one after its own setup.
  const standIn = { ...sound, "testing/entry.ts": 'await import("../src/index");\n' };
  expect(await checkLayouts(await sample(standIn), [layout])).toEqual([]);
  // Failing: a domain index from testing/, and the root index from a file under src/.
  const root = await sample({
    ...standIn,
    "testing/entry.ts":
      'import { openStore } from "../src/store";\nexport const seen = openStore;\n',
    "src/store/reader.ts": 'await import("../index");\n',
  });
  expect(await checkLayouts(root, [layout])).toEqual([
    "packages/sample/src/store/reader.ts:1 imports ../index, which is packages/sample/src/index.ts. Import the module file itself; an index file is for other packages.",
    "packages/sample/testing/entry.ts:1 imports ../src/store, which is packages/sample/src/store/index.ts. Import the module file itself; an index file is for other packages.",
  ]);
});

test("the root index imports domain indexes, and nothing else may", async () => {
  // Passing: `sound` has src/index.ts importing ./store and ./thread.
  expect(await checkLayouts(await sample(sound), [layout])).toEqual([]);
  // Failing: the index of a registry directory is not a domain index.
  const root = await sample({
    ...sound,
    "src/commands/index.ts": 'export { run } from "./registry";\n',
    "src/index.ts":
      'export * from "./store";\nexport * from "./thread";\nexport * from "./commands";\n',
  });
  expect(await checkLayouts(root, [layout])).toEqual([
    "packages/sample/src/index.ts:3 imports ./commands, which is packages/sample/src/commands/index.ts. Import the module file itself; an index file is for other packages.",
  ]);
});

describe("directories outside the packages", () => {
  const tools: DirectoryLayout = { directory: "tools", files: [], directories: ["checks", "live"] };

  test("the listed directories of this repository hold nothing unlisted", async () => {
    expect(directoryLayouts.map((entry) => entry.directory)).toEqual([
      "tools",
      "tools/fixtures",
      "tools/live",
    ]);
    expect(await checkDirectories(repositoryRoot)).toEqual([]);
  });

  test("a directory that holds only directories reports a file dropped into it", () => {
    expect(
      findDirectoryViolations(tools, [
        { name: "checks", directory: true },
        { name: "stray.ts", directory: false },
      ]),
    ).toEqual([
      "tools/stray.ts sits directly in tools/, which holds only directories. Put it in one of: checks, live.",
    ]);
  });

  test("a directory that is not listed is reported with the listed ones", () => {
    expect(findDirectoryViolations(tools, [{ name: "scripts", directory: true }])).toEqual([
      "tools/scripts/ is not a listed directory of tools/. Listed: checks, live.",
    ]);
  });

  test("files are free where the layout says any, and listed where it names them", () => {
    const live: DirectoryLayout = { directory: "tools/live", files: "any", directories: [] };
    expect(findDirectoryViolations(live, [{ name: "a.live.test.ts", directory: false }])).toEqual(
      [],
    );
    const named: DirectoryLayout = {
      directory: "tools/live",
      files: ["run-live.ts"],
      directories: [],
    };
    expect(
      findDirectoryViolations(named, [
        { name: "run-live.ts", directory: false },
        { name: "other.ts", directory: false },
      ]),
    ).toEqual(["tools/live/other.ts is not a listed file of tools/live/."]);
  });

  test("a listed directory that does not exist is reported, and dot files are passed over", async () => {
    const root = await mkdtemp(join(tmpdir(), "kraka-layout-"));
    try {
      await mkdir(join(root, "tools/checks"), { recursive: true });
      await writeFile(join(root, "tools/.DS_Store"), "");
      expect(await checkDirectories(root, [tools, { ...tools, directory: "absent" }])).toEqual([
        "absent is listed in directoryLayouts but is not a directory.",
      ]);
      await writeFile(join(root, "tools/stray.ts"), "");
      expect(await checkDirectories(root, [tools])).toHaveLength(1);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

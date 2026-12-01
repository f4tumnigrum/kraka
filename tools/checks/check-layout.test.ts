import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
  checkDirectories,
  checkLayouts,
  checkNames,
  type DirectoryLayout,
  directoryLayouts,
  entryExports,
  findDirectoryViolations,
  findNameViolations,
  type NameScope,
  nameScopes,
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

// The root entry of a package without domain indexes: every name, from its module file.
const namedRoot =
  'export { openStore } from "./store/store";\nexport { queue } from "./thread/queue";\n';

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
    "adapter-acp",
    "adapter-antigravity",
    "adapter-claude-code",
    "adapter-codex",
    "adapter-opencode",
    "adapter-pi",
    "adapter-replay",
    "browser-host",
    "cli-client",
    "client-runtime",
    "daemon",
    "desktop",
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
  const root = await sample({
    ...sound,
    "src/index.ts": namedRoot,
    "src/misc/helper.ts": "export const helper = 1;\n",
  });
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
  expect(await checkLayouts(await sample(withoutIndex), [layout])).toEqual([
    "packages/sample/src/thread/ has no index.ts.",
  ]);
  const flat = await sample({ ...withoutIndex, "src/index.ts": namedRoot });
  expect(await checkLayouts(flat, [{ ...layout, barrels: "none" }])).toEqual([]);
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
    "packages/sample/src/index.ts:3 uses export * from ./commands, which is not a listed domain.",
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

describe("a file name is used once inside a package", () => {
  const daemon: NameScope = {
    directory: "packages/daemon",
    registries: ["src/signed-requests", "src/writer-features"],
  };

  test("every package of this repository, and tools/, passes", async () => {
    expect(nameScopes.map((scope) => scope.directory)).toEqual([
      ...packageLayouts.map((entry) => `packages/${entry.package}`),
      "tools",
    ]);
    // Each package's registry directories are the ones the layout allows under its src/.
    expect(nameScopes[0]?.registries).toContain("src/store-features");
    expect(nameScopes.at(-1)?.registries).toEqual([]);
    expect(await checkNames(repositoryRoot)).toEqual([]);
  });

  test("two domain files of one name are reported, with both paths and what to do", () => {
    expect(
      findNameViolations(daemon, [
        "src/terminal/input.ts",
        "src/work/input.ts",
        "src/work/pump.ts",
      ]),
    ).toEqual([
      "packages/daemon/src/terminal/input.ts and packages/daemon/src/work/input.ts have the same file name. Inside packages/daemon a file name is used once, outside the registry directories. Give the one that was added later a name with its domain in front: <domain>-input.ts.",
    ]);
  });

  test("src/, testing/ and test/ are one package, and every file of a name is listed", () => {
    expect(
      findNameViolations(daemon, [
        "test/writer.ts",
        "src/work/writer.ts",
        "testing/writer.ts",
        "build.ts",
      ]),
    ).toEqual([
      "packages/daemon/src/work/writer.ts, packages/daemon/test/writer.ts and packages/daemon/testing/writer.ts have the same file name. Inside packages/daemon a file name is used once, outside the registry directories. Give the one that was added later a name with its domain in front: <domain>-writer.ts.",
    ]);
  });

  test("a registry file may have the name of a domain file", () => {
    expect(
      findNameViolations(daemon, [
        "src/signed-requests/terminal-input.ts",
        "src/terminal/terminal-input.ts",
      ]),
    ).toEqual([]);
  });

  // The two are the request side and the writer side of one thing. The daemon has fifteen such
  // names, and two of them are also the name of a domain file.
  test("two registry directories may each have a file of one name", () => {
    expect(
      findNameViolations(daemon, ["src/signed-requests/forge.ts", "src/writer-features/forge.ts"]),
    ).toEqual([]);
    expect(
      findNameViolations(daemon, [
        "src/signed-requests/checkout-moves.ts",
        "src/work/checkout-moves.ts",
        "src/writer-features/checkout-moves.ts",
      ]),
    ).toEqual([]);
  });

  test("a directory is a registry only where the scope says so", () => {
    const paths = ["src/commands/terminal.ts", "src/terminal/terminal.ts"];
    expect(findNameViolations(daemon, paths)).toHaveLength(1);
    expect(
      findNameViolations({ ...daemon, registries: [...daemon.registries, "src/commands"] }, paths),
    ).toEqual([]);
  });

  test("a module and its test, index files and files that are not code are not repeats", () => {
    expect(
      findNameViolations(daemon, [
        "src/work/queue.ts",
        "src/work/queue.test.ts",
        "src/work/index.ts",
        "src/terminal/index.ts",
        "README.md",
        "testing/README.md",
      ]),
    ).toEqual([]);
    // Two tests of one name are a repeat like any other.
    expect(
      findNameViolations(daemon, ["src/work/queue.test.ts", "src/terminal/queue.test.ts"]),
    ).toHaveLength(1);
  });

  test("different packages may use one name, and a missing scope is reported", async () => {
    const root = await sample({ "src/adapter.ts": "", "src/store/adapter.ts": "" });
    const other = join(root, "packages/other/src");
    await mkdir(other, { recursive: true });
    await writeFile(join(other, "adapter.ts"), "");
    await mkdir(join(root, "packages/other/node_modules/dep"), { recursive: true });
    await writeFile(join(root, "packages/other/node_modules/dep/adapter.ts"), "");
    const scope = (directory: string): NameScope => ({ directory, registries: [] });
    expect(await checkNames(root, [scope("packages/other"), scope("packages/absent")])).toEqual([
      "packages/absent is listed in nameScopes but is not a directory.",
    ]);
    expect(await checkNames(root, [scope("packages/sample"), scope("packages/other")])).toEqual([
      "packages/sample/src/adapter.ts and packages/sample/src/store/adapter.ts have the same file name. Inside packages/sample a file name is used once, outside the registry directories. Give the one that was added later a name with its domain in front: <domain>-adapter.ts.",
    ]);
  });
});

describe("entry files list exports and nothing else", () => {
  const flat: PackageLayout = { ...layout, barrels: "none" };
  const flatFiles: Record<string, string> = { ...sound, "src/index.ts": namedRoot };
  const violations = async (files: Record<string, string>, entry: PackageLayout) =>
    (await checkLayouts(await sample(files), [entry])).map((violation) =>
      violation.split(" ").slice(0, 5).join(" "),
    );

  test("entry statements are read with their kind, specifier and line", () => {
    expect(
      entryExports(
        [
          '// export * from "./commented";',
          'export * from "./store";',
          "export type {",
          "  Thread,",
          '} from "./thread/thread";',
          'export * as wire from "./wire";',
          "",
        ].join("\n"),
      ),
    ).toEqual({
      exports: [
        { star: true, specifier: "./store", line: 2 },
        { star: false, specifier: "./thread/thread", line: 3 },
        { star: true, specifier: "./wire", line: 6 },
      ],
      other: null,
    });
    expect(entryExports('export { a } from "./a";\nimport "./setup";\n').other).toBe(2);
    expect(entryExports("export const version = 1;\n").other).toBe(1);
  });

  test("without domain indexes, the root entry names every export", async () => {
    expect(await violations(flatFiles, flat)).toEqual([]);
    expect(
      await violations(
        { ...flatFiles, "src/index.ts": `${namedRoot}export * from "./thread/queue";\n` },
        flat,
      ),
    ).toEqual(["packages/sample/src/index.ts:3 uses export * from"]);
  });

  test("with domain indexes, the root entry has only export * from a listed domain", async () => {
    expect(await violations(sound, layout)).toEqual([]);
    expect(
      await violations(
        {
          ...sound,
          "src/index.ts": 'export * from "./store";\nexport { queue } from "./thread/queue";\n',
        },
        layout,
      ),
    ).toEqual(["packages/sample/src/index.ts:2 names exports from ./thread/queue."]);
    expect(
      await violations(
        { ...sound, "src/index.ts": 'export * from "./store";\nexport * from "./thread/queue";\n' },
        layout,
      ),
    ).toEqual(["packages/sample/src/index.ts:2 uses export * from"]);
  });

  test("a domain index names every export", async () => {
    expect(await violations(sound, layout)).toEqual([]);
    expect(
      await violations({ ...sound, "src/thread/index.ts": 'export * from "./queue";\n' }, layout),
    ).toEqual(["packages/sample/src/thread/index.ts:1 uses export * from"]);
  });

  test("an entry file holds no statement but exports from other files", async () => {
    for (const [files, entry, path] of [
      [flatFiles, flat, "src/index.ts"],
      [sound, layout, "src/index.ts"],
      [sound, layout, "src/store/index.ts"],
    ] as const) {
      const text = files[path] ?? "";
      expect(await violations(files, entry)).toEqual([]);
      for (const extra of ['import "./setup";\n', "export const version = 1;\n", "start();\n"])
        expect(await violations({ ...files, [path]: text + extra }, entry)).toEqual([
          `packages/sample/${path}:${text.split("\n").length} is not an export`,
        ]);
    }
  });

  test("a root entry marked as a program is not judged, and only the mark exempts it", async () => {
    const program = {
      ...flatFiles,
      "src/index.ts": 'import { run } from "./commands/registry";\nawait run;\n',
    };
    expect(await violations(program, { ...flat, entry: "program" })).toEqual([]);
    expect(await violations(program, flat)).toEqual([
      "packages/sample/src/index.ts:1 is not an export",
    ]);
  });

  test("with one file per domain at the top level, the root entry may export a root file or a domain whole", async () => {
    const modules: PackageLayout = {
      ...flat,
      rootFiles: [...flat.rootFiles, "access.ts"],
      entry: "modules",
    };
    const files = {
      ...flatFiles,
      "src/access.ts": "export const access = 1;\n",
      "src/index.ts":
        'export * from "./access";\nexport * from "./store";\nexport { queue } from "./thread/queue";\n',
    };
    expect(await violations(files, modules)).toEqual([]);
    expect(
      await violations(
        { ...files, "src/index.ts": `${files["src/index.ts"]}export * from "./thread/queue";\n` },
        modules,
      ),
    ).toEqual(["packages/sample/src/index.ts:4 uses export * from"]);
  });
});

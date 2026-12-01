import { expect, test } from "bun:test";
import {
  checkImportCycles,
  countCycles,
  cycleGroups,
  fileImports,
  findCycleViolations,
  importEdges,
  knownCycles,
  packageCycles,
  type Cycle,
  type KnownCycle,
} from "./check-import-cycles";
import { repositoryRoot } from "../fixtures/shared/repository";

const at = (files: Record<string, string>) =>
  Object.fromEntries(Object.entries(files).map(([path, text]) => [`packages/p/src/${path}`, text]));
const cycles = (files: Record<string, string>) =>
  packageCycles(at(files), "p").map(({ kind, files }) => ({ kind, files }));

test("every way to write an import is read, with whether it is type-only", () => {
  const read = (source: string) =>
    fileImports(source).map(({ specifier, typeOnly }) => [specifier, typeOnly]);
  expect(
    read(
      [
        'import { a } from "./value";',
        'import b, { type c } from "./mixed";',
        'import * as d from "./namespace";',
        'import "./side-effect";',
        'export { e } from "./passed-on";',
        'export * from "./star";',
        'const late = await import("./awaited");',
        'const pending = import("./called").then((m) => m.f);',
        "function load() {",
        '  return import("./returned");',
        "}",
      ].join("\n"),
    ),
  ).toEqual([
    ["./value", false],
    ["./mixed", false],
    ["./namespace", false],
    ["./side-effect", false],
    ["./passed-on", false],
    ["./star", false],
    ["./awaited", false],
    ["./called", false],
    ["./returned", false],
  ]);
  expect(
    read(
      [
        'import type { A } from "./type-import";',
        'import { type B, type C } from "./every-name-typed";',
        'export type { D } from "./type-export";',
        'export type * from "./type-star";',
        'let module: typeof import("./typeof");',
        'function f(g: import("./member").G, h: import("./generic").H<string>): void {}',
      ].join("\n"),
    ),
  ).toEqual([
    ["./type-import", true],
    ["./every-name-typed", true],
    ["./type-export", true],
    ["./type-star", true],
    ["./typeof", true],
    ["./member", true],
    ["./generic", true],
  ]);
});

test("an import written in a comment or a string is not one", () => {
  expect(
    fileImports(
      [
        '// import { a } from "./comment";',
        '/* await import("./block") */',
        "const text = 'import { b } from \"./string\"';",
        'const template = `${1} from "./template"`;',
        'import { c } from "./real";',
      ].join("\n"),
    ),
  ).toEqual([{ specifier: "./real", line: 5, typeOnly: false }]);
});

test("an edge joins two files of the directory, and is type-only when every import between them is", () => {
  const files = {
    ...at({
      "a.ts": [
        'import { b } from "./b";',
        'import type { B } from "./b";',
        'import type { C } from "./c";',
        'import { type D } from "./nested";',
        'import { e } from "./nested/e";',
        'import { v } from "valibot";',
        'import { outside } from "../testing/outside";',
        'import { missing } from "./missing";',
      ].join("\n"),
      "b.ts": "",
      "c.ts": "",
      "nested/index.ts": "",
      "nested/e.tsx": "",
    }),
    "packages/p/testing/outside.ts": "",
  };
  expect(importEdges(files, "packages/p/src")).toEqual([
    { from: "packages/p/src/a.ts", to: "packages/p/src/b.ts", typeOnly: false },
    { from: "packages/p/src/a.ts", to: "packages/p/src/c.ts", typeOnly: true },
    { from: "packages/p/src/a.ts", to: "packages/p/src/nested/index.ts", typeOnly: true },
    { from: "packages/p/src/a.ts", to: "packages/p/src/nested/e.tsx", typeOnly: false },
  ]);
});

test("files that all reach each other are one group; a chain and a tree are none", () => {
  const edges = (pairs: string[]) =>
    pairs.map((pair) => {
      const [from, to] = pair.split(">") as [string, string];
      return { from, to, typeOnly: false };
    });
  expect(cycleGroups(edges(["a>b", "b>c", "a>c", "d>a"]))).toEqual([]);
  expect(cycleGroups(edges(["a>b", "b>c", "c>a", "c>d", "e>a"]))).toEqual([["a", "b", "c"]]);
  expect(cycleGroups(edges(["a>b", "b>a", "b>c", "c>d", "d>c"]))).toEqual([
    ["a", "b"],
    ["c", "d"],
  ]);
  expect(cycleGroups(edges(["a>a", "a>b"]))).toEqual([["a"]]);
});

test("a cycle at run time is reported once, with the imports that hold it together", () => {
  expect(
    packageCycles(
      at({
        "platform.ts": 'import { open } from "./session";\nexport const name = "db";',
        "session.ts": 'import { create } from "./storage";\nimport type { P } from "./platform";',
        "storage.ts": 'import { name } from "./platform";',
        "leaf.ts": 'import { name } from "./platform";',
      }),
      "p",
    ),
  ).toEqual([
    {
      package: "p",
      kind: "runtime",
      files: ["platform.ts", "session.ts", "storage.ts"],
      imports: {
        "platform.ts": ["session.ts"],
        "session.ts": ["storage.ts"],
        "storage.ts": ["platform.ts"],
      },
    },
  ]);
});

test("a cycle closed by a dynamic import is a cycle at run time", () => {
  expect(
    cycles({
      "worker.ts":
        'export const command = "--worker";\nexport async function run(kind: string) {\n  if (kind === "lease") return (await import("./lease")).runLease();\n}',
      "lease.ts": 'import { command } from "./worker";\nexport function runLease() {}',
    }),
  ).toEqual([{ kind: "runtime", files: ["lease.ts", "worker.ts"] }]);
});

test("a cycle that closes only through a type is type-only, and each kind of type import closes one", () => {
  const closedBy = (back: string) =>
    cycles({ "store.ts": 'import { pair } from "./pairing";', "pairing.ts": back });
  for (const back of [
    'import type { Input } from "./store";',
    'import { type Input } from "./store";',
    'export type { Input } from "./store";',
    'export function grant(input: import("./store").Input) {}',
    'export let store: typeof import("./store");',
  ])
    expect(closedBy(back)).toEqual([{ kind: "typeOnly", files: ["pairing.ts", "store.ts"] }]);
  expect(closedBy('import { open } from "./store";')).toEqual([
    { kind: "runtime", files: ["pairing.ts", "store.ts"] },
  ]);
  expect(closedBy('export const nothing = "./store";')).toEqual([]);
});

test("a run-time cycle inside a larger type-only one is reported as both, each with its own files", () => {
  const found = packageCycles(
    at({
      "context.ts": 'import type { Connection } from "./connection";',
      "connection.ts": 'import { routes } from "./registry";',
      "registry.ts": 'import { preview } from "./preview";',
      "preview.ts": 'import { act } from "./actions";\nimport type { Context } from "./context";',
      "actions.ts":
        'import { preview } from "./preview";\nimport type { Context } from "./context";',
    }),
    "p",
  );
  expect(found.map(({ kind, files }) => ({ kind, files }))).toEqual([
    { kind: "runtime", files: ["actions.ts", "preview.ts"] },
    {
      kind: "typeOnly",
      files: ["actions.ts", "connection.ts", "context.ts", "preview.ts", "registry.ts"],
    },
  ]);
  expect(found[1]?.imports["preview.ts"]).toEqual(["actions.ts", "context.ts (type)"]);
});

const cycle = (kind: Cycle["kind"], ...files: string[]): Cycle => ({
  package: "p",
  kind,
  files,
  imports: Object.fromEntries(files.map((file) => [file, files.filter((other) => other !== file)])),
});
const entry = (kind: Cycle["kind"], ...through: string[]): KnownCycle => ({
  package: "p",
  kind,
  through,
  reason: "waiting",
});

test("a cycle that is not listed fails, and the message shows who imports whom", () => {
  const { violations, listed } = findCycleViolations([cycle("runtime", "a.ts", "b.ts")], []);
  expect(listed).toEqual([]);
  expect(violations).toHaveLength(1);
  expect(violations[0]).toContain("packages/p/src: 2 files import each other at run time.");
  expect(violations[0]).toContain("  a.ts -> b.ts");
  expect(violations[0]).toContain("  b.ts -> a.ts");
  expect(findCycleViolations([cycle("typeOnly", "a.ts", "b.ts")], []).violations[0]).toContain(
    "2 files import each other through type-only imports.",
  );
});

test("a listed cycle passes, also after files joined it, and is told from one of the other kind", () => {
  const known = [entry("typeOnly", "context.ts", "connection.ts")];
  const small = cycle("typeOnly", "connection.ts", "context.ts", "registry.ts");
  const grown = cycle("typeOnly", "connection.ts", "context.ts", "new-request.ts", "registry.ts");
  expect(findCycleViolations([small], known)).toEqual({ violations: [], listed: [small] });
  expect(findCycleViolations([grown], known)).toEqual({ violations: [], listed: [grown] });
  // The same files in a cycle at run time are a different, worse thing than the one listed.
  const atRuntime = findCycleViolations([cycle("runtime", "connection.ts", "context.ts")], known);
  expect(atRuntime.listed).toEqual([]);
  expect(atRuntime.violations).toHaveLength(2);
  // A cycle of another package, or one that does not hold every named file, is not the listed one.
  expect(
    findCycleViolations([{ ...small, package: "q" }], known).violations.some((violation) =>
      violation.startsWith("packages/q/src: 3 files"),
    ),
  ).toBe(true);
  expect(
    findCycleViolations([cycle("typeOnly", "context.ts", "other.ts")], known).violations,
  ).toHaveLength(2);
});

test("a listed cycle that is gone fails until its entry is deleted", () => {
  expect(findCycleViolations([], [entry("runtime", "a.ts", "b.ts")]).violations).toEqual([
    "knownCycles lists a cycle of packages/p/src at run time through a.ts and b.ts. No such cycle is left. Delete the entry.",
  ]);
});

test("the two kinds are counted apart", () => {
  expect(countCycles([])).toBe("0 at run time, 0 through type-only imports");
  expect(
    countCycles([
      cycle("typeOnly", ...Array.from({ length: 39 }, (_, n) => `${n}.ts`)),
      cycle("runtime", "a.ts", "b.ts"),
      cycle("typeOnly", "c.ts", "d.ts"),
      cycle("typeOnly", "e.ts", "f.ts", "g.ts"),
    ]),
  ).toBe("1 at run time (2 files), 3 through type-only imports (2, 3 and 39 files)");
});

test("every entry of the list says why the cycle is still there", () => {
  for (const known of knownCycles) {
    expect(known.through.length).toBeGreaterThan(0);
    expect(known.reason.length).toBeGreaterThan(40);
  }
});

test("the repository has no import cycle outside the list", async () => {
  const { violations, packages, cycles: found, listed } = await checkImportCycles(repositoryRoot);
  expect(violations).toEqual([]);
  expect(packages).toBeGreaterThan(10);
  expect(found).toEqual(listed);
}, 30000);

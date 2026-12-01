import { describe, expect, test } from "bun:test";
import {
  declaredExports,
  entryNames,
  findExportViolations,
  origin,
  packageEntries,
  statements,
  type EntrySetting,
  type KeptExport,
  type Manifest,
} from "./check-export-users";

const manifests: Manifest[] = [
  {
    directory: "packages/store",
    name: "@kraka/store",
    exports: { ".": "./src/index.ts", "./testing": "./testing/index.ts" },
  },
  { directory: "packages/client", name: "@kraka/client", exports: "./src/index.ts" },
  { directory: "packages/page", name: "@kraka/page" },
];
// A package with two domains behind its root entry, a testing entry, and two other packages.
const base = {
  "packages/store/src/index.ts": 'export * from "./rows";\nexport * from "./locks";\n',
  "packages/store/src/rows/index.ts":
    'export { openRows, readRow as readOne } from "./rows";\nexport type { Row } from "./rows";\n',
  "packages/store/src/rows/rows.ts":
    "export type Row = { id: string };\nexport function openRows() {}\nexport function readRow() {}\n",
  "packages/store/src/locks/index.ts": 'export { lock } from "./lock";\n',
  "packages/store/src/locks/lock.ts": "export const lock = 1;\n",
  "packages/store/testing/index.ts": 'export { seed } from "./seed";\n',
  "packages/store/testing/seed.ts": "export const seed = 1;\n",
  "packages/client/src/index.ts": 'export { connect } from "./connect";\n',
  "packages/client/src/connect.ts": "export function connect() {}\n",
  "packages/page/src/index.ts": 'export { startPage } from "./page";\n',
  "packages/page/src/page.ts": "export function startPage() {}\n",
};
// Everything above has a user here, so a case states only what it changes.
const users = {
  "tools/use-store.ts":
    'import { openRows, readOne, lock, type Row } from "@kraka/store";\nimport { seed } from "@kraka/store/testing";\n',
  "tools/use-client.ts": 'import { connect } from "@kraka/client";\n',
  "tools/use-page.ts": 'import { startPage } from "@kraka/page";\n',
};
const check = (
  change: Record<string, string>,
  settings: readonly EntrySetting[] = [],
  kept: readonly KeptExport[] = [],
) => findExportViolations({ ...base, ...users, ...change }, manifests, settings, kept);
/** The start of each violation: the place, or the list, and the name. */
const brief = (violations: string[]) =>
  violations.map((violation) => violation.split(" ").slice(0, 3).join(" "));

describe("the names of an entry", () => {
  test("an entry is every item of exports, one file, or src/index.ts when nothing is declared", () => {
    expect(packageEntries(manifests).map((entry) => [entry.specifier, entry.file])).toEqual([
      ["@kraka/client", "packages/client/src/index.ts"],
      ["@kraka/page", "packages/page/src/index.ts"],
      ["@kraka/store", "packages/store/src/index.ts"],
      ["@kraka/store/testing", "packages/store/testing/index.ts"],
    ]);
  });

  test("names are read through export * and under the name they leave by", () => {
    const { names, chain } = entryNames(base, "packages/store/src/index.ts");
    expect(names.map((item) => [item.name, item.original, item.typeOnly, item.listedIn])).toEqual([
      ["Row", "Row", true, "packages/store/src/rows/index.ts"],
      ["lock", "lock", false, "packages/store/src/locks/index.ts"],
      ["openRows", "openRows", false, "packages/store/src/rows/index.ts"],
      ["readOne", "readRow", false, "packages/store/src/rows/index.ts"],
    ]);
    expect([...chain].sort()).toEqual([
      "packages/store/src/index.ts",
      "packages/store/src/locks/index.ts",
      "packages/store/src/rows/index.ts",
    ]);
  });

  test("a module's own declarations are read, several in one statement included", () => {
    const source =
      'export const first = new Map<string, number>(), second: Array<[string, number]> = [];\nexport async function load() {}\nexport abstract class Base {}\nexport interface Shape {}\nexport enum Kind {}\nconst local = 1;\nexport { local, type Shape as Form };\n// export const commented = 1;\nconst text = "export const quoted = 1";\n';
    expect(declaredExports(source).map((item) => item.name)).toEqual([
      "load",
      "Base",
      "Shape",
      "Kind",
      "first",
      "second",
      "local",
      "Form",
    ]);
  });

  test("an import or export inside a string or a comment is not a statement", () => {
    expect(
      statements(
        '// import { a } from "@kraka/store";\nconst text = \'export { b } from "@kraka/store"\';\nimport { c } from "@kraka/store";\n',
      ).map((statement) => [statement.kind, statement.specifier, statement.line]),
    ).toEqual([["named", "@kraka/store", 3]]);
  });
});

describe("who takes a name", () => {
  test("every name with a user outside the package passes", () => {
    expect(check({})).toEqual([]);
  });

  test("a name nobody outside takes is reported at the line that lists it", () => {
    const violations = check({
      "tools/use-store.ts": 'import { openRows } from "@kraka/store";\n',
    });
    expect(brief(violations)).toEqual([
      "packages/store/src/rows/index.ts:2 exports Row",
      "packages/store/src/locks/index.ts:1 exports lock",
      "packages/store/src/rows/index.ts:1 exports readOne",
      "packages/store/testing/index.ts:1 exports seed",
    ]);
    expect(violations[0]).toContain("no file outside packages/store takes it");
  });

  test("a type import, a re-export and an export * each take the name", () => {
    expect(
      check({
        "tools/use-store.ts":
          'import type { Row } from "@kraka/store";\nimport { seed } from "@kraka/store/testing";\n',
        "packages/client/testing/index.ts": 'export { lock, openRows } from "@kraka/store";\n',
        "tools/all.ts": 'export * from "@kraka/store";\n',
      }),
    ).toEqual([]);
  });

  test("a file that holds the entry whole takes the names it spells", () => {
    const whole = (source: string) =>
      brief(
        check({
          "tools/use-store.ts": `${source}\nimport { seed } from "@kraka/store/testing";\n`,
        }),
      );
    const missing = ["packages/store/src/rows/index.ts:1 exports readOne"];
    expect(
      whole('import * as store from "@kraka/store";\nstore.openRows(store.lock as store.Row);'),
    ).toEqual(missing);
    expect(
      whole(
        'const { openRows, lock } = await import("@kraka/store");\ntype R = import("@kraka/store").Row;',
      ),
    ).toEqual(missing);
    expect(
      whole(
        'type All = typeof import("@kraka/store");\nconst names = ["openRows", "lock", "Row"];',
      ),
    ).toEqual(missing);
  });

  test("a name spelled where the entry is not held is not taken", () => {
    expect(
      brief(
        check({
          "tools/use-client.ts":
            'import { connect } from "@kraka/client";\n// lock\nconst lock = "lock";\n',
          "tools/use-store.ts":
            'import { openRows, readOne, type Row } from "@kraka/store";\nimport { seed } from "@kraka/store/testing";\n',
        }),
      ),
    ).toEqual(["packages/store/src/locks/index.ts:1 exports lock"]);
  });

  test("the imported name counts, not the local one", () => {
    expect(
      brief(
        check({
          "tools/use-store.ts":
            'import { openRows as lock, readOne, type Row } from "@kraka/store";\nimport { seed } from "@kraka/store/testing";\n',
        }),
      ),
    ).toEqual(["packages/store/src/locks/index.ts:1 exports lock"]);
  });

  test("a file of the entry's own package is not a user, even when it loads the entry", () => {
    expect(
      brief(
        check({
          "packages/store/testing/seed.ts":
            'import { lock } from "../src/index";\nexport const seed = lock;\n',
          "packages/store/src/rows/rows.test.ts": 'import { lock } from "@kraka/store";\n',
          "tools/use-store.ts":
            'import { openRows, readOne, type Row } from "@kraka/store";\nimport { seed } from "@kraka/store/testing";\n',
        }),
      ),
    ).toEqual(["packages/store/src/locks/index.ts:1 exports lock"]);
  });
});

describe("the kept list and the entry settings", () => {
  const unusedLock = {
    "tools/use-store.ts":
      'import { openRows, readOne, type Row } from "@kraka/store";\nimport { seed } from "@kraka/store/testing";\n',
  };
  const kept = [{ entry: "@kraka/store", name: "lock", reason: "S99 takes it: plan, Build." }];

  test("a kept name needs no user", () => {
    expect(check(unusedLock, [], kept)).toEqual([]);
  });

  test("a kept name that has a user now is reported with the user", () => {
    expect(check({}, [], kept)).toEqual([
      "keptExports lists lock of @kraka/store, and tools/use-store.ts takes it now. Remove it from the list.",
    ]);
  });

  test("a kept name the entry no longer exports is reported", () => {
    expect(
      check({}, [], [{ entry: "@kraka/store", name: "gone", reason: "S99 takes it." }]),
    ).toEqual([
      "keptExports lists gone of @kraka/store, which that entry does not export. Remove it from the list.",
    ]);
  });

  test("an exempt entry is not checked, and one that does not exist yet is no error", () => {
    expect(
      check({ "tools/use-store.ts": 'import { seed } from "@kraka/store/testing";\n' }, [
        { entry: "@kraka/store", exempt: "public contract" },
        { entry: "@kraka/store/later", exempt: "arrives with another line" },
      ]),
    ).toEqual([]);
  });

  test("an entry taken as text is used by any outside file that spells the name", () => {
    const settings = [{ entry: "@kraka/page", takenAsText: "bundled for the page" }];
    const page = {
      "tools/use-page.ts": "const script = `const m = await import('/page.js'); m.startPage()`;\n",
    };
    expect(check(page)).toHaveLength(1);
    expect(check(page, settings)).toEqual([]);
    expect(
      brief(check({ "tools/use-page.ts": "const script = `restartPage()`;\n" }, settings)),
    ).toEqual(["packages/page/src/index.ts:1 exports startPage"]);
  });
});

describe("one home for every name", () => {
  test("an entry that passes on a name of another workspace package is reported", () => {
    const passed = (change: Record<string, string>) =>
      check({ ...change, "tools/use-passed.ts": 'import { lock } from "@kraka/client";\n' });
    const expected = [
      "packages/client/src/index.ts:2 exports lock from @kraka/client, and the name belongs to @kraka/store. A name has one home: whoever needs it imports lock from @kraka/store.",
    ];
    expect(
      passed({
        "packages/client/src/index.ts":
          'export { connect } from "./connect";\nexport { lock } from "@kraka/store";\n',
      }),
    ).toEqual(expected);
    // Through a module of the package, by re-export or by import and export.
    for (const module of [
      'export { lock } from "@kraka/store";\n',
      'import { lock } from "@kraka/store";\nexport { lock };\n',
    ])
      expect(
        passed({
          "packages/client/src/index.ts":
            'export { connect } from "./connect";\nexport { lock } from "./passed";\n',
          "packages/client/src/passed.ts": module,
        }),
      ).toEqual(expected);
  });

  test("a testing entry may pass names on, and a package outside the workspace is not held", () => {
    expect(
      check({
        "packages/store/testing/index.ts":
          'export { seed } from "./seed";\nexport { connect } from "@kraka/client";\n',
        "packages/client/src/index.ts":
          'export { connect } from "./connect";\nexport { parse } from "valibot";\n',
        "tools/use-more.ts":
          'import { connect } from "@kraka/store/testing";\nimport { parse } from "@kraka/client";\n',
      }),
    ).toEqual([]);
  });

  test("a name is followed to the module that declares it", () => {
    const files = {
      ...base,
      "packages/store/src/locks/lock.ts": 'export { lock } from "./inner";\n',
      "packages/store/src/locks/inner.ts": "const lock = 1;\nexport { lock };\n",
    };
    expect(origin(files, "packages/store/src/locks/lock.ts", "lock")).toEqual({
      file: "packages/store/src/locks/inner.ts",
    });
    expect(origin(files, "packages/store/src/rows/rows.ts", "readRow")).toEqual({
      file: "packages/store/src/rows/rows.ts",
    });
  });
});

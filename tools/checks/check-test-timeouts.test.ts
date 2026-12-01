import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  findCalls,
  findUntimed,
  processTestFiles,
  startsProcess,
  workspaceEntries,
} from "./check-test-timeouts";

const untimed = (source: string) =>
  findCalls(source)
    .filter((call) => !call.timed)
    .map((call) => `${call.name}:${call.line}`);

test("a timeout is read after the body, before it, or from an options object", () => {
  const source = [
    'test("after", async () => {}, 30000);',
    'test("limit", async () => {}, LIMIT);',
    'test("before", 30000, () => run());',
    'test("options first", { timeout: 30000 }, () => run());',
    'test("options last", () => {}, { retry: 2, timeout: 30000 });',
    'test.each([1, 2])("row %d", async (n) => {}, 30000);',
    'test.skipIf(windows)("conditional", async () => {}, 30000);',
    "beforeAll(async () => {}, 120000);",
  ].join("\n");
  expect(findCalls(source)).toHaveLength(8);
  expect(untimed(source)).toEqual([]);
});
test("a test or hook without a timeout is reported with its line", () => {
  const source = [
    'test("plain", async () => {});',
    'it("alias", () => {});',
    'test("retry only", () => {}, { retry: 2 });',
    'test.each([[1, 2]])("row", (a, b) => {',
    "  expect([a, b]).toEqual([1, 2]);",
    "});",
    'test.skipIf(windows)("conditional", async () => {});',
    'test("named body", exactGap);',
    "afterAll(async () => {",
    "  await rm(dir, { recursive: true, force: true });",
    "});",
  ].join("\n");
  expect(untimed(source)).toEqual([
    "test:1",
    "it:2",
    "test:3",
    "test.each:4",
    "test.skipIf:7",
    "test:8",
    "afterAll:9",
  ]);
});
test("text that only looks like a test is ignored", () => {
  const source = [
    '// test("in a comment", () => {});',
    '/* test("in a block comment", () => {}); */',
    "const sample = `test('in a template', () => {}); ${nested(`test('deeper', () => {})`)}`;",
    "const quoted = \"test('in a string', () => {})\";",
    "const matched = /test\\(/.test(sample) || /[/(]test\\(/.test(quoted);",
    "runner.test('a method of something else', () => {});",
    'test.todo("not written yet");',
    'test.skip("never runs", async () => {});',
    'test("real", async () => {}, 30000);',
  ].join("\n");
  expect(findCalls(source).map((call) => call.name)).toEqual(["test"]);
});
test("a file starts a process when it or a relative import spawns one", async () => {
  const dir = await mkdtemp(join(tmpdir(), "kraka-timeout-check-"));
  try {
    await mkdir(join(dir, "fixtures"));
    await writeFile(
      join(dir, "fixtures", "daemon.ts"),
      'import "./helper";\nexport const start = () => Bun.spawn(["kraka", "start"]);\n',
    );
    await writeFile(join(dir, "fixtures", "helper.ts"), 'import { start } from "./daemon";\n');
    await writeFile(join(dir, "pure.ts"), '// Bun.spawn is only named here: "Bun.spawn()"\n');
    await writeFile(
      join(dir, "direct.test.ts"),
      'import { spawnSync } from "node:child_process";\ntest("direct", () => {});\n',
    );
    await writeFile(
      join(dir, "indirect.test.ts"),
      'import "./fixtures/helper";\nimport "@kraka/environment";\ntest("indirect", () => {});\n',
    );
    await writeFile(join(dir, "pure.test.ts"), 'import "./pure";\ntest("pure", () => {});\n');
    expect(await startsProcess(join(dir, "direct.test.ts"))).toBe(join(dir, "direct.test.ts"));
    expect(await startsProcess(join(dir, "indirect.test.ts"))).toBe(
      join(dir, "fixtures", "daemon.ts"),
    );
    expect(await startsProcess(join(dir, "pure.test.ts"))).toBeNull();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
test("a file starts a process when a workspace package it imports does, through the declared entry", async () => {
  const dir = await mkdtemp(join(tmpdir(), "kraka-timeout-check-"));
  try {
    const put = async (path: string, text: string) => {
      await mkdir(join(dir, path, ".."), { recursive: true });
      await writeFile(join(dir, path), text);
    };
    await put(
      "packages/daemon/package.json",
      JSON.stringify({
        name: "@kraka/daemon",
        exports: { ".": "./src/index.ts", "./testing": "./testing/index.ts" },
      }),
    );
    await put("packages/daemon/src/index.ts", "export const version = 1;\n");
    await put("packages/daemon/testing/index.ts", 'export { start } from "../src/writer";\n');
    await put(
      "packages/daemon/src/writer.ts",
      'export const start = () => Bun.spawn(["kraka"]);\n',
    );
    // A package with no exports field has src/index.ts.
    await put("packages/protocol/package.json", JSON.stringify({ name: "@kraka/protocol" }));
    await put("packages/protocol/src/index.ts", 'import { start } from "@kraka/daemon/testing";\n');
    await put("tools/root.test.ts", 'import { version } from "@kraka/daemon";\n');
    await put("tools/testing.test.ts", 'import { start } from "@kraka/daemon/testing";\n');
    await put("tools/through.test.ts", 'import * as protocol from "@kraka/protocol";\n');
    await put(
      "tools/types.test.ts",
      'import type { Start } from "@kraka/daemon/testing";\nimport { type A } from "@kraka/protocol";\n',
    );
    await put("tools/undeclared.test.ts", 'import { start } from "@kraka/daemon/src/writer";\n');
    const workspace = await workspaceEntries(dir);
    expect(workspace("@kraka/daemon/testing")).toBe(join(dir, "packages/daemon/testing/index.ts"));
    expect(workspace("@kraka/protocol")).toBe(join(dir, "packages/protocol/src/index.ts"));
    expect(workspace("valibot")).toBeNull();
    const spawner = (file: string) =>
      startsProcess(join(dir, "tools", file), undefined, undefined, workspace);
    const writer = join(dir, "packages/daemon/src/writer.ts");
    expect(await spawner("root.test.ts")).toBeNull();
    expect(await spawner("testing.test.ts")).toBe(writer);
    expect(await spawner("through.test.ts")).toBe(writer);
    // A type-only import loads nothing, and an undeclared deep path is not an entry.
    expect(await spawner("types.test.ts")).toBeNull();
    expect(await spawner("undeclared.test.ts")).toBeNull();
    // Without a resolver, package names are not followed.
    expect(await startsProcess(join(dir, "tools/testing.test.ts"))).toBeNull();
    // The repository scan uses the resolver.
    const { checked } = await processTestFiles(dir);
    expect(checked.map((item) => item.file)).toEqual([
      "tools/testing.test.ts",
      "tools/through.test.ts",
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
test("only live suites and files that start a process are held to the rule", async () => {
  const dir = await mkdtemp(join(tmpdir(), "kraka-timeout-check-"));
  try {
    await mkdir(join(dir, "tools", "live"), { recursive: true });
    await mkdir(join(dir, "packages", "unit", "src"), { recursive: true });
    await writeFile(
      join(dir, "tools", "live", "sample.live.test.ts"),
      'test("1. timed", async () => {}, 60000);\ntest("2. untimed", async () => {});\n',
    );
    await writeFile(
      join(dir, "tools", "git.test.ts"),
      'beforeAll(() => {\n  Bun.spawnSync(["git", "init"]);\n});\ntest("git", () => {}, 30000);\n',
    );
    await writeFile(
      join(dir, "packages", "unit", "src", "pure.test.ts"),
      'test("pure", () => {});\n',
    );
    const result = await findUntimed(dir);
    expect(result).toMatchObject({ files: 3, checked: 2 });
    expect(result.violations.map((v) => [v.file, v.line, v.name, v.because])).toEqual([
      ["tools/git.test.ts", 1, "beforeAll", "it starts a process"],
      ["tools/live/sample.live.test.ts", 2, "test", "it is a live suite"],
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

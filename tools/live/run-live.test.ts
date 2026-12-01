import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { junitOutcomes } from "./live-cases";

// Each case writes a small suite, runs it through `run-live.ts suite` the way a CI step does,
// and reads the exit code and what was printed. `bun test` itself writes the junit report, so
// these also hold the report's shape to what live-cases.ts reads.

const runner = join(import.meta.dir, "run-live.ts");
const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
}, 30000);

async function runSuite(source: string, env: Record<string, string> = {}, args: string[] = []) {
  const root = await mkdtemp(join(tmpdir(), "kraka-run-live-"));
  roots.push(root);
  await writeFile(join(root, "sample.live.test.ts"), source);
  const child = Bun.spawn([process.execPath, runner, "suite", "sample.live.test.ts", ...args], {
    cwd: root,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, NO_COLOR: "1", ...env },
  });
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  return { root, exitCode, output: stdout + stderr };
}
const suite = (declarations: string[], body: string) =>
  [...declarations, 'import { beforeAll, describe, expect, test } from "bun:test";', body].join(
    "\n",
  );
const twoCases =
  'test("1. first", () => {});\ndescribe("block", () => {\n  test("2. second", () => {});\n});';

test("a suite that meets its declaration is verified and its report is not kept", async () => {
  const ran = await runSuite(suite(['// Live cases 2; required groups ["1.", "2."]'], twoCases));
  expect(ran.output).toContain("(pass) 1. first");
  expect(ran.output).toContain("Verified the declared live cases of sample.live.test.ts");
  expect(ran.exitCode).toBe(0);
  expect(await Bun.file(join(ran.root, "junit.xml")).exists()).toBe(false);
}, 30000);

test("exact names with a describe block are read from the report bun writes", async () => {
  const ran = await runSuite(
    suite(['// Live cases 2; exact names ["block > 2. second", "1. first"]'], twoCases),
  );
  expect(ran.exitCode).toBe(0);
  const renamed = await runSuite(
    suite(['// Live cases 2; exact names ["other > 2. second", "1. first"]'], twoCases),
  );
  expect(renamed.output).toContain('is missing passing cases ["other > 2. second"]');
  expect(renamed.exitCode).toBe(1);
}, 30000);

test("--junit keeps the report where it says", async () => {
  const ran = await runSuite(suite(["// Live cases 2; required groups []"], twoCases), {}, [
    "--junit",
    "kept.xml",
  ]);
  expect(ran.exitCode).toBe(0);
  const outcomes = junitOutcomes(await Bun.file(join(ran.root, "kept.xml")).text());
  expect(outcomes.map(({ path, name, state }) => ({ path, name, state }))).toEqual([
    { path: [], name: "1. first", state: "pass" },
    { path: ["block"], name: "2. second", state: "pass" },
  ]);
}, 30000);

test("one group fewer than declared fails", async () => {
  const ran = await runSuite(
    suite(['// Live cases 3; required groups ["1.", "2.", "3."]'], twoCases),
  );
  expect(ran.output).toContain("expected 3 passing cases, saw 2");
  expect(ran.output).toContain('is missing passing groups ["3."]');
  expect(ran.exitCode).toBe(1);
}, 30000);

test("a skipped case fails unless the declaration allows skips", async () => {
  const body = twoCases + '\ntest.skip("3. third", () => {});';
  const strict = await runSuite(suite(['// Live cases 2; required groups ["1.", "2."]'], body));
  expect(strict.output).toContain('skipped 1 cases ["3. third"]');
  expect(strict.exitCode).toBe(1);
  const allowed = await runSuite(
    suite(['// Live cases 2; skips allowed; required groups ["1.", "2."]'], body),
  );
  expect(allowed.exitCode).toBe(0);
}, 30000);

test("a describe block skipped whole counts as skipped cases, its hooks included", async () => {
  const body =
    twoCases +
    '\ndescribe.skipIf(true)("routed", () => {\n  beforeAll(() => {});\n  test("3. third", () => {});\n});';
  const strict = await runSuite(suite(['// Live cases 2; required groups ["1.", "2."]'], body));
  expect(strict.output).toContain("skipped ");
  expect(strict.output).toContain("routed > 3. third");
  expect(strict.exitCode).toBe(1);
  const allowed = await runSuite(
    suite(['// Live cases 2; skips allowed; required groups ["1.", "2."]'], body),
  );
  expect(allowed.exitCode).toBe(0);
}, 30000);

test("a failed case fails with bun test's exit code", async () => {
  const ran = await runSuite(
    suite(
      ['// Live cases 2; required groups ["1.", "2."]'],
      twoCases + '\ntest("3. third", () => {\n  expect(1).toBe(2);\n});',
    ),
  );
  expect(ran.output).toContain("Live suite failed: sample.live.test.ts exited with 1");
  expect(ran.exitCode).toBe(1);
}, 30000);

test("a suite declared by `when` runs only with the variable set to a declared value", async () => {
  const source = suite(
    [
      '// Live cases 1 when KRAKA_SAMPLE_CASES=native; skips allowed; exact names ["1. first"]',
      '// Live cases 1 when KRAKA_SAMPLE_CASES=routed; skips allowed; exact names ["block > 2. second"]',
    ],
    'const routed = process.env.KRAKA_SAMPLE_CASES === "routed";\ntest.skipIf(routed)("1. first", () => {});\ndescribe.skipIf(!routed)("block", () => {\n  test("2. second", () => {});\n});',
  );
  expect((await runSuite(source, { KRAKA_SAMPLE_CASES: "native" })).exitCode).toBe(0);
  expect((await runSuite(source, { KRAKA_SAMPLE_CASES: "routed" })).exitCode).toBe(0);
  const unset = await runSuite(source);
  expect(unset.output).toContain(
    "declares its cases by KRAKA_SAMPLE_CASES, which must be one of: native, routed. It is not set",
  );
  // The suite did not run at all.
  expect(unset.output).not.toContain("(pass)");
  expect(unset.exitCode).toBe(1);
  const other = await runSuite(source, { KRAKA_SAMPLE_CASES: "loopback" });
  expect(other.output).toContain('It is "loopback"');
  expect(other.exitCode).toBe(1);
}, 60000);

test("a suite without a declaration is refused before it runs", async () => {
  const ran = await runSuite(suite([], twoCases));
  expect(ran.output).toContain(
    "Live suite failed: sample.live.test.ts has no live case declaration",
  );
  expect(ran.output).not.toContain("(pass)");
  expect(ran.exitCode).toBe(1);
}, 30000);

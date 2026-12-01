import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  checkLiveSuites,
  namedPaths,
  namedSuites,
  workspaceRunsWithLiveSuites,
} from "./check-live-suites";
import { repositoryRoot } from "../fixtures/shared/repository";

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

const declared = '// Live cases 1; required groups ["1."]\nimport "bun:test";\n';
const workflow = (...lines: string[]) =>
  ["jobs:", "  checks:", "    steps:", ...lines.map((line) => "      - run: " + line)].join("\n");
/** A repository with a discovered suite, a named one and a workflow that runs both. */
const sound = {
  ".github/workflows/checks.yml": workflow(
    "bun tools/live/run-live.ts default",
    "bun tools/live/run-live.ts suite tools/live/dedicated/routed.live.test.ts",
  ),
  "tools/live/run-live.ts": "",
  "tools/live/ordinary.live.test.ts": declared,
  "tools/live/dedicated/routed.live.test.ts": declared,
};
async function repository(files: Record<string, string | undefined>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "kraka-live-suites-"));
  roots.push(root);
  for (const [path, text] of Object.entries({ ...sound, ...files })) {
    if (text === undefined) continue;
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
  return root;
}

test("repository paths are read out of commands, quotes and action references", () => {
  const text = [
    "uses: ./.github/actions/live-suites",
    "bun -e 'import {x} from \"./tools/release/package-release\"; console.log(x)'",
    "bun tools/fixtures/desktop/ci-electron.ts",
    "docker compose -f tools/fixtures/browser/browser-network.compose.yml -f tools/a.yml",
    'bun test --path-ignore-patterns "**/live/*.live.test.ts" .build/release/*.tar.gz',
    "bun run --filter @kraka/tools/desktop build https://example.test/tools/readme",
    "see tools/live/dedicated/*.live.test.ts, and packages/desktop.",
  ].join("\n");
  expect(namedPaths(text, [".github", "packages", "tools"]).sort()).toEqual([
    ".github/actions/live-suites",
    "packages/desktop",
    "tools/a.yml",
    "tools/fixtures/browser/browser-network.compose.yml",
    "tools/fixtures/desktop/ci-electron.ts",
    "tools/live/dedicated/*.live.test.ts",
    "tools/release/package-release",
  ]);
  expect(namedPaths(text, [])).toEqual([]);
});

test("named suites are read from a command line and from an argument list", () => {
  expect(
    namedSuites(
      [
        "xvfb-run -a bun tools/live/run-live.ts suite tools/live/dedicated/a.live.test.ts --junit x",
        '  ["tools/live/run-live.ts",\n   "suite",\n   "tools/live/dedicated/b.live.test.ts"]',
        "bun tools/live/run-live.ts suite ./tools/live/dedicated/a.live.test.ts",
        // Not handed to `suite`: a plain run and the discovering modes.
        "bun test tools/live/stream-flow.live.test.ts",
        "bun tools/live/run-live.ts bash",
      ].join("\n"),
    ),
  ).toEqual(["tools/live/dedicated/a.live.test.ts", "tools/live/dedicated/b.live.test.ts"]);
});

test("a repository whose workflow runs every suite one way passes", async () => {
  expect(await checkLiveSuites(await repository({}))).toEqual([]);
});

test("a path a workflow or a composite action names must exist", async () => {
  const root = await repository({
    ".github/workflows/checks.yml": workflow(
      "bun tools/live/run-live.ts suite tools/live/dedicated/routed.live.test.ts",
      "bun tools/fixtures/gone.ts",
      "bun -e 'import {x} from \"./tools/live/run-live\"'",
      "ls tools/live/*.live.test.ts tools/perf/*.ts",
    ),
    ".github/actions/live-suites/action.yml":
      "runs:\n  steps:\n    - run: bun tools/live/missing.ts",
  });
  expect(await checkLiveSuites(root)).toEqual([
    ".github/workflows/checks.yml names tools/fixtures/gone.ts, which does not exist.",
    ".github/workflows/checks.yml names tools/perf/*.ts, which matches no file.",
    ".github/actions/live-suites/action.yml names tools/live/missing.ts, which does not exist.",
  ]);
});

test("a live suite must state a declaration that can be read", async () => {
  const root = await repository({
    "tools/live/ordinary.live.test.ts": 'import "bun:test";\n// Live cases 1; required groups []\n',
    "tools/live/dedicated/routed.live.test.ts": '// Live cases 2; exact names ["only one"]\n',
  });
  expect(await checkLiveSuites(root)).toEqual([
    "tools/live/dedicated/routed.live.test.ts line 1: 2 cases are declared with 1 exact names.",
    'tools/live/ordinary.live.test.ts states no live case declaration in its opening comment lines, such as: // Live cases 2; required groups ["1.", "2."]',
  ]);
});

test("a suite outside the discovered directory must be named by a workflow", async () => {
  const root = await repository({ "tools/live/dedicated/forgotten.live.test.ts": declared });
  expect(await checkLiveSuites(root)).toEqual([
    "tools/live/dedicated/forgotten.live.test.ts is not discovered by run-live (tools/live/*.live.test.ts) and no workflow runs it. Add `bun tools/live/run-live.ts suite tools/live/dedicated/forgotten.live.test.ts` to the job that prepares what it needs.",
  ]);
});

test("a workflow that merely runs a suite with bun test does not count as naming it", async () => {
  const root = await repository({
    ".github/workflows/checks.yml": workflow("bun test tools/live/dedicated/routed.live.test.ts"),
  });
  expect(await checkLiveSuites(root)).toEqual([
    "tools/live/dedicated/routed.live.test.ts is not discovered by run-live (tools/live/*.live.test.ts) and no workflow runs it. Add `bun tools/live/run-live.ts suite tools/live/dedicated/routed.live.test.ts` to the job that prepares what it needs.",
  ]);
});

test("a discovered suite must not also be named", async () => {
  const root = await repository({
    ".github/workflows/checks.yml": workflow(
      "bun tools/live/run-live.ts suite tools/live/dedicated/routed.live.test.ts",
      "bun tools/live/run-live.ts suite tools/live/ordinary.live.test.ts",
      // A second, filtered run of a discovered suite is not a `suite` call and is allowed.
      "bun test tools/live/ordinary.live.test.ts --test-name-pattern x",
    ),
  });
  expect(await checkLiveSuites(root)).toEqual([
    "tools/live/ordinary.live.test.ts is discovered by run-live and also named in .github/workflows/checks.yml. Name only suites outside tools/live/*.live.test.ts.",
  ]);
});

test("a suite is named when an entry script the workflow calls hands it to run-live", async () => {
  const fixture =
    'run(["tools/live/run-live.ts", "suite", "tools/live/dedicated/routed.live.test.ts"]);\n';
  const through = await repository({
    ".github/workflows/checks.yml": workflow("bun tools/live/dedicated/fixture.ts run"),
    "tools/live/dedicated/fixture.ts": fixture,
  });
  expect(await checkLiveSuites(through)).toEqual([]);
  // A script no workflow calls names nothing.
  const uncalled = await repository({
    ".github/workflows/checks.yml": workflow("bun tools/live/run-live.ts default"),
    "tools/live/dedicated/fixture.ts": fixture,
  });
  expect(await checkLiveSuites(uncalled)).toHaveLength(1);
  const stale = await repository({
    ".github/workflows/checks.yml": workflow(
      "bun tools/live/dedicated/fixture.ts run",
      "bun tools/live/run-live.ts suite tools/live/dedicated/routed.live.test.ts",
    ),
    "tools/live/dedicated/fixture.ts":
      'run(["tools/live/run-live.ts", "suite", "tools/live/dedicated/renamed.live.test.ts"]);\n',
  });
  expect(await checkLiveSuites(stale)).toEqual([
    "tools/live/dedicated/fixture.ts names tools/live/dedicated/renamed.live.test.ts, which does not exist.",
  ]);
});

test("a whole-workspace run must leave every live suite out", async () => {
  const text = [
    'NO_COLOR=1 bun test --path-ignore-patterns "**/*.live.test.ts" 2>&1 | tee log',
    "bun test",
    'bun test --path-ignore-patterns "**/live/*.live.test.ts" --path-ignore-patterns "**/browser-https.live.test.ts"',
    // Runs that name a test file are not whole-workspace runs.
    "bun test tools/live/stream-flow.live.test.ts --test-name-pattern x",
    "bun test packages/daemon/src/host/upgrade.test.ts",
    "bun tools/live/run-live.ts default",
  ].join("\n");
  expect(workspaceRunsWithLiveSuites(text)).toEqual([
    "bun test",
    'bun test --path-ignore-patterns "**/live/*.live.test.ts" --path-ignore-patterns "**/browser-https.live.test.ts"',
  ]);
  const root = await repository({
    ".github/workflows/checks.yml": workflow(
      "bun tools/live/run-live.ts suite tools/live/dedicated/routed.live.test.ts",
      "bun test --timeout 1000",
    ),
  });
  expect(await checkLiveSuites(root)).toEqual([
    '.github/workflows/checks.yml runs the whole workspace without leaving the live suites out: `- run: bun test --timeout 1000`. Add --path-ignore-patterns "**/*.live.test.ts".',
  ]);
});

test("this repository's workflows and live suites pass", async () => {
  expect(await checkLiveSuites(repositoryRoot)).toEqual([]);
});

import { afterAll, expect, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import { ProjectIdSchema } from "@kraka/protocol";
import { FOLDER_BUDGET, RecentFolders, cwdFrom, type HistorySource } from "./recent-folders";

const root = realpathSync.native(mkdtempSync(join(tmpdir(), "kraka-recent-")));
afterAll(() => rmSync(root, { recursive: true, force: true }), 10_000);
const elsewhere = "/kraka-synthetic-home/work";
const projectA = join(elsewhere, "alpha");
const projectB = join(elsewhere, "beta");
const gone = join(elsewhere, "gone");
const state = join(elsewhere, "state");
const claude = join(root, "claude", "projects");
const codex = join(root, "codex", "sessions");
const sources: HistorySource[] = [
  { family: "claude-code", layout: "folderPerProject", directory: claude },
  { family: "codex", layout: "dated", directory: codex },
];
const line = (fields: object) => `${JSON.stringify(fields)}\n`;
function file(path: string, text: string, at: number) {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
  utimesSync(path, at, at);
  utimesSync(join(path, ".."), at, at);
}
const second = 1_700_000_000;
file(
  join(claude, "-a", "one.jsonl"),
  line({ type: "summary", summary: "SYNTHETIC" }) +
    line({ type: "user", cwd: projectA, message: { content: 'say "cwd":"/nowhere"' } }),
  second + 10,
);
file(join(claude, "-a", "two.jsonl"), line({ type: "user", cwd: projectA }), second + 20);
file(join(claude, "-gone", "one.jsonl"), line({ cwd: gone }), second + 5);
file(join(claude, "-state", "one.jsonl"), line({ cwd: state }), second + 50);
file(join(claude, "-tmp", "one.jsonl"), line({ cwd: join(tmpdir(), "scratch") }), second + 60);
file(join(claude, "-none", "one.jsonl"), line({ type: "summary" }), second + 70);
file(
  join(claude, "-huge", "one.jsonl"),
  `${"x".repeat(FOLDER_BUDGET.headBytes + 10)}${line({ cwd: projectB })}`,
  second + 80,
);
const locked = join(claude, "-locked", "one.jsonl");
file(locked, line({ cwd: projectB }), second + 90);
chmodSync(locked, 0o000);
file(
  join(codex, "2026", "01", "02", "rollout-b.jsonl"),
  line({
    timestamp: "t",
    type: "session_meta",
    payload: { id: "x", cwd: projectA, base_instructions: "y".repeat(30000) },
  }),
  second + 30,
);
file(
  join(codex, "2026", "01", "03", "rollout-c.jsonl"),
  line({ type: "session_meta", payload: { cwd: projectB } }),
  second + 40,
);
file(join(codex, "2025", "12", "31", "rollout-a.jsonl"), line({ payload: {} }), second + 1);
mkdirSync(join(codex, "notes"), { recursive: true });

test("the working directory is read from the recorded field and nothing else", () => {
  expect(cwdFrom(line({ type: "user", cwd: "/a/b", message: "x" }))).toBe("/a/b");
  expect(cwdFrom(line({ message: 'quoted "cwd":"/fake"' }))).toBeNull();
  expect(cwdFrom(line({ cwd: "relative" }))).toBeNull();
  expect(cwdFrom(`{"cwd":"/a/\\u00e9"}`)).toBe("/a/é");
}, 5000);

test("folders merge across executors, most recent first, flagged when gone and without private or temporary ones", async () => {
  mkdirSync(join(root, "real", "alpha", ".git"), { recursive: true });
  const folders = new RecentFolders();
  const id = v.parse(ProjectIdSchema, "project-alpha");
  const read = await folders.read({
    sources,
    limit: 10,
    excluded: [state],
    projects: [{ id, path: projectA }],
  });
  expect(read.complete).toBe(true);
  expect(read.folders.map((f) => [f.path, f.conversations, f.families, f.exists])).toEqual([
    [projectB, 1, ["codex"], false],
    [projectA, 3, ["claude-code", "codex"], false],
    [gone, 1, ["claude-code"], false],
  ]);
  expect(read.folders[1]).toMatchObject({
    lastUsedAt: (second + 30) * 1000,
    projectId: id,
    git: false,
  });
  const limited = await folders.read({ sources, limit: 1, excluded: [], projects: [] });
  expect(limited.folders.map((f) => f.path)).toEqual([state]);
}, 10_000);

test("an existing folder reports its git checkout and the scan stops at its file budget", async () => {
  const real = join(root, "real", "gamma");
  mkdirSync(join(real, ".git"), { recursive: true });
  const local = join(root, "local", "projects");
  file(join(local, "-g", "one.jsonl"), line({ cwd: real }), second + 100);
  for (let n = 0; n < 5; n++)
    file(join(local, `-extra-${n}`, "one.jsonl"), line({ cwd: `/kraka-x/${n}` }), second + n);
  const read = await new RecentFolders({ ...FOLDER_BUDGET, files: 3 }).read({
    sources: [{ family: "claude-code", layout: "folderPerProject", directory: local }],
    limit: 10,
    excluded: [],
    projects: [],
    temporary: [],
  });
  expect(read.complete).toBe(false);
  expect(read.folders[0]).toMatchObject({ path: real, exists: true, git: true });
  expect(read.folders.length).toBe(3);
  const missing = await new RecentFolders().read({
    sources: [{ family: "codex", layout: "dated", directory: join(root, "absent") }],
    limit: 10,
    excluded: [],
    projects: [],
  });
  expect(missing).toEqual({ folders: [], complete: true });
}, 10_000);

test("a cached project folder is read again only when its directory changes", async () => {
  const local = join(root, "cache", "projects");
  const session = join(local, "-c", "one.jsonl");
  file(session, line({ cwd: "/kraka-cache/one" }), second);
  utimesSync(join(local, "-c"), second, second);
  const folders = new RecentFolders();
  const read = () =>
    folders.read({
      sources: [{ family: "claude-code", layout: "folderPerProject", directory: local }],
      limit: 10,
      excluded: [],
      projects: [],
    });
  expect((await read()).folders.map((f) => f.path)).toEqual(["/kraka-cache/one"]);
  writeFileSync(session, line({ cwd: "/kraka-cache/two" }));
  utimesSync(session, second, second);
  utimesSync(join(local, "-c"), second, second);
  expect((await read()).folders.map((f) => f.path)).toEqual(["/kraka-cache/one"]);
  utimesSync(join(local, "-c"), second + 1, second + 1);
  expect((await read()).folders.map((f) => f.path)).toEqual(["/kraka-cache/two"]);
}, 10_000);

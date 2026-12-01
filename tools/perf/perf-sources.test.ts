import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
  MissingPerfSource,
  perfSourcePath,
  perfSourcePresent,
  perfSources,
  perfSourcesAbsentHere,
  type PerfSource,
} from "./perf-sources";
import { rejection } from "../fixtures/shared/settled";
import { repositoryRoot } from "../fixtures/shared/repository";

async function tree(...paths: string[]) {
  const root = await mkdtemp(join(tmpdir(), "kraka-perf-sources-"));
  for (const path of paths) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), "");
  }
  return root;
}

test("a present source resolves to its path", async () => {
  const root = await tree("packages/daemon/src/flow-socket.ts");
  try {
    expect(await perfSourcePath(root, "flowSocket")).toBe("packages/daemon/src/flow-socket.ts");
    const lines: string[] = [];
    expect(await perfSourcePresent(root, "flowSocket", "P11", (line) => lines.push(line))).toBe(
      true,
    );
    expect(lines).toEqual([]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a missing source throws with its name and every path that was tried", async () => {
  const root = await tree();
  try {
    const error = await rejection(perfSourcePath(root, "worktreePrepare"));
    expect(error).toBeInstanceOf(MissingPerfSource);
    expect(error).toMatchObject({
      source: "worktreePrepare",
      root,
      paths: [
        "packages/environment/src/worktree/worktree-prepare.ts",
        "packages/environment/src/worktree-prepare.ts",
      ],
      message: `${root} has no worktreePrepare source (looked for packages/environment/src/worktree/worktree-prepare.ts, packages/environment/src/worktree-prepare.ts)`,
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a probe that does not apply says why, once", async () => {
  const root = await tree();
  try {
    const lines: string[] = [];
    const report = (line: string) => lines.push(line);
    expect(await perfSourcePresent(root, "listPass", "P5 thread list", report)).toBe(false);
    expect(await perfSourcePresent(root, "listPass", "P5 thread list", report)).toBe(false);
    expect(lines).toEqual([
      `P5 thread list: ${root} has no listPass source (looked for packages/environment/src/thread/list-pass.ts, packages/environment/src/list-pass.ts)`,
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("every source has a path in this repository, except the ones recorded as absent", async () => {
  const root = repositoryRoot;
  const absent: PerfSource[] = [];
  for (const source of Object.keys(perfSources) as PerfSource[]) {
    expect(perfSources[source].length).toBeGreaterThan(0);
    if (!(await perfSourcePresent(root, source, "table", () => {}))) absent.push(source);
  }
  expect(absent).toEqual([...perfSourcesAbsentHere]);
});

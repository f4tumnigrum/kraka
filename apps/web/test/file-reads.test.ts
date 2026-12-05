import { expect, test } from "bun:test";
import type { ThreadFacts } from "@kraka/interface-core";
import { type RequestResult, RequestResultSchema, ThreadIdSchema } from "@kraka/protocol";
import * as v from "valibot";
import { rejection } from "../../../tools/fixtures/shared/settled";
import { Store } from "../src/lib/store";
import { fileReads } from "../src/platform/live/file-reads";
import { repoSession } from "../src/platform/live/repo-feed";
import { LinkDouble } from "./link-double";

const projectId = "project";
const rootTarget = { kind: "project", projectId, directoryId: "dir-root", generation: "3" };
const tip = "a".repeat(40);

const result = (value: unknown): RequestResult => v.parse(RequestResultSchema, value);

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function projects(generation: string): RequestResult {
  return result({
    kind: "projectList",
    projects: [
      {
        id: projectId,
        environmentId: "studio",
        version: "1",
        root: {
          directoryId: "dir-root",
          generation,
          realPath: "/repo",
          repository: null,
          origin: null,
          relativeToCheckout: null,
        },
      },
      { id: "bare", environmentId: "studio", version: "1" },
    ],
  });
}

function listed(
  entries: readonly (readonly [string, "file" | "directory"])[],
  next: string | null,
) {
  return result({
    kind: "directoryListed",
    directory: { entries: entries.map(([name, kind]) => ({ name, kind })), next },
  });
}

function connected(): LinkDouble {
  const link = new LinkDouble();
  link.connect();
  link.answer("project.list", projects("3"));
  return link;
}

test("a folder of the project root lists every page, sorted by name", async () => {
  const link = connected();
  link.answer("workspace.list", (payload) =>
    payload.after === null
      ? listed(
          [
            ["src", "directory"],
            ["README.md", "file"],
          ],
          "p2",
        )
      : listed([[".gitignore", "file"]], null),
  );
  const reads = fileReads(link);
  expect(await reads.listFiles({ projectId, worktreeId: null }, "")).toEqual([
    { name: ".gitignore", kind: "file" },
    { name: "README.md", kind: "file" },
    { name: "src", kind: "directory" },
  ]);
  expect(link.callsOf("workspace.list")).toEqual([
    { target: rootTarget, directory: null, after: null },
    { target: rootTarget, directory: null, after: "p2" },
  ] as never);
  await reads.listFiles({ projectId, worktreeId: null }, "/src/lib/");
  expect(link.callsOf("workspace.list").at(-1)).toMatchObject({ directory: "src/lib" });
  expect(link.callsOf("project.list")).toHaveLength(1);
});

test("listing refusals keep their meaning and a moved root is read again", async () => {
  const link = connected();
  link.reject("workspace.list", { kind: "workspaceRefused", operation: "list", reason: "missing" });
  link.reject("workspace.list", {
    kind: "workspaceRefused",
    operation: "list",
    reason: "privatePath",
  });
  link.reject("workspace.list", {
    kind: "workspaceRefused",
    operation: "list",
    reason: "bindingUnavailable",
  });
  link.answer("workspace.list", listed([["a.ts", "file"]], null));
  const reads = fileReads(link);
  const root = { projectId, worktreeId: null };
  expect(await rejection(reads.listFiles(root, "gone"))).toMatchObject({ key: "err.fs.not_found" });
  expect(await rejection(reads.listFiles(root, ".env"))).toMatchObject({
    key: "err.workspace.path_denied",
  });
  expect(await reads.listFiles(root, "")).toEqual([{ name: "a.ts", kind: "file" }]);
  expect(link.callsOf("project.list")).toHaveLength(2);
  expect(
    await rejection(reads.listFiles({ projectId: "bare", worktreeId: null }, "")),
  ).toMatchObject({ key: "err.project.not_active" });
  expect(
    await rejection(reads.listFiles({ projectId: "unknown", worktreeId: null }, "")),
  ).toMatchObject({ key: "err.project.not_active" });
});

test("a worktree is read through the thread that holds it", async () => {
  const link = connected();
  link.answer("workspace.list", listed([["b.ts", "file"]], null));
  link.answer("project.repositorySource", (payload) =>
    result({
      kind: "repositorySource",
      source: {
        projectId: payload.projectId,
        root: {
          directoryId: "dir-root",
          generation: "3",
          realPath: "/repo",
          repository: null,
          origin: null,
          relativeToCheckout: null,
        },
        remote: null,
        status: { kind: "unavailable", reason: "noRemote", message: "No remote" },
      },
    }),
  );
  link.answer(
    "forge.links",
    result({
      kind: "forgeLinks",
      links: { threadId: "thread-one", links: [], threads: [], needsRefresh: [] },
    }),
  );
  const reads = fileReads(link);
  const tree = { projectId, worktreeId: "tree-one" };
  expect(await rejection(reads.listFiles(tree, ""))).toMatchObject({
    key: "err.workspace.not_active",
  });

  const facts = new Store<ThreadFacts | null>(
    { projectId, worktreeId: "tree-one", mode: null, modeChange: false, executor: null },
    (run) => run(),
  );
  const session = repoSession(link, "thread-one", facts);
  const stop = session.repo.subscribe(() => undefined);
  await link.thread(v.parse(ThreadIdSchema, "thread-one")).install([
    {
      kind: "object.replace",
      object: {
        objectType: "thread",
        value: {
          id: "thread-one",
          projectId,
          worktreeId: "tree-one",
          title: "One",
          lineage: { kind: "root" },
          version: "1",
          directory: {
            kind: "managedWorktree",
            directoryId: "dir-tree",
            generation: "1",
            worktreeId: "tree-one",
            ownerThreadId: "thread-one",
          },
        },
      },
    },
  ]);
  await tick();
  expect(await reads.listFiles(tree, "")).toEqual([{ name: "b.ts", kind: "file" }]);
  expect(link.callsOf("workspace.list").at(-1)?.target).toEqual({
    kind: "thread",
    threadId: "thread-one",
    directoryId: "dir-tree",
    generation: "1",
  } as never);
  stop();
  session.close();
  expect(await rejection(reads.listFiles(tree, ""))).toMatchObject({
    key: "err.workspace.not_active",
  });
});

function nameHit(path: string, entryKind: "file" | "directory" = "file") {
  return { kind: "name", path, entryKind };
}

test("file search asks for names, ranks them and keeps the list short", async () => {
  const link = connected();
  const many = Array.from({ length: 70 }, (_, index) => nameHit(`deep/x-${String(index)}/log.ts`));
  link.answer(
    "workspace.search",
    result({
      kind: "workspaceMatches",
      search: {
        coverage: "partial",
        hits: [
          nameHit("src/catalog.ts"),
          { kind: "content", path: "src/a.ts", line: 1, column: 1, preview: "log" },
          nameHit("src/log", "directory"),
          nameHit("logs.md"),
          ...many,
        ],
        next: "more",
        reason: "pageLimit",
      },
    }),
  );
  link.reject("workspace.search", {
    kind: "workspaceRefused",
    operation: "search",
    reason: "unreadable",
  });
  const reads = fileReads(link);
  const root = { projectId, worktreeId: null };
  expect(await reads.searchFiles(root, "  ")).toEqual([]);
  expect(link.callsOf("workspace.search")).toEqual([]);
  const hits = await reads.searchFiles(root, " log ");
  expect(link.callsOf("workspace.search")).toEqual([
    { target: rootTarget, mode: "name", query: "log", after: null },
  ] as never);
  expect(hits).toHaveLength(50);
  expect(hits.slice(0, 3)).toEqual([
    { path: "logs.md", kind: "file" },
    { path: "src/log", kind: "directory" },
    { path: "deep/x-0/log.ts", kind: "file" },
  ]);
  expect(hits.some((hit) => hit.path === "src/a.ts")).toBe(false);
  expect(hits.at(-1)?.path).not.toBe("src/catalog.ts");

  expect(await rejection(reads.searchFiles(root, "x"))).toMatchObject({ key: "err.fs.denied" });
});

test("project branches name the root's head and its local branches", async () => {
  const link = connected();
  link.answer("git.readStatus", (payload) =>
    result({
      kind: "gitStatus",
      snapshot: {
        kind: "branch",
        target: payload.target,
        sequence: 1,
        head: { kind: "branch", name: "main", tip },
      },
    }),
  );
  link.answer(
    "git.listBranches",
    result({
      kind: "branchesListed",
      locations: {
        branches: [
          {
            ref: "refs/heads/main",
            tip,
            upstream: "refs/remotes/origin/main",
            checkoutDirectory: "/repo",
          },
          { ref: "refs/heads/task/two", tip, upstream: null, checkoutDirectory: null },
        ],
      },
    }),
  );
  const reads = fileReads(link);
  expect(await reads.projectBranches(projectId)).toEqual({
    head: { kind: "branch", name: "main" },
    branches: [
      { name: "main", upstream: "origin/main", checkout: "/repo" },
      { name: "task/two", upstream: null, checkout: null },
    ],
  });
  expect(link.callsOf("git.readStatus")).toEqual([
    { target: rootTarget, granularity: "branch" },
  ] as never);
  expect(await reads.projectBranches("bare")).toEqual({ head: null, branches: [] });
});

test("a project that is not a repository has no branches", async () => {
  const link = connected();
  link.answer("git.readStatus", (payload) =>
    result({
      kind: "gitStatus",
      snapshot: {
        kind: "notRepository",
        target: payload.target,
        sequence: 1,
        granularity: "branch",
      },
    }),
  );
  const reads = fileReads(link);
  expect(await reads.projectBranches(projectId)).toEqual({ head: null, branches: [] });
  expect(link.callsOf("git.listBranches")).toEqual([]);
  link.disconnect();
  expect(await rejection(fileReads(link).projectBranches(projectId))).toBeInstanceOf(Error);
});

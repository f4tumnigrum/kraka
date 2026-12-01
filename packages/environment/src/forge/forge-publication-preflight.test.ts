import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import {
  DirectoryRecordSchema,
  ForgePublishSchema,
  ForgeRepositorySchema,
  GitObjectIdSchema,
} from "@kraka/protocol";
import { removeFixtureState } from "../../../../tools/fixtures/shared/replay-process";
import type { CheckoutLease } from "../git/branch-operations";
import type { DirectoryLease } from "../checkpoint/directory-lease";
import type { FrozenPublication } from "./forge";
import { readPublicationPreflight } from "./forge-publication-preflight";

const repository = v.parse(ForgeRepositorySchema, {
  platform: "github",
  host: "one.example",
  id: "101",
});
function git(directory: string, ...args: string[]) {
  const result = Bun.spawnSync(["git", "-C", directory, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0" },
  });
  if (result.exitCode !== 0) throw Error(result.stderr.toString());
  return result.stdout.toString().trimEnd();
}

test("the branch step's preflight names the branch to create, not the one checked out", async () => {
  const root = mkdtempSync(join(tmpdir(), "kraka-preflight-branch-"));
  try {
    const repo = join(root, "repo"),
      state = join(root, "state");
    mkdirSync(repo);
    mkdirSync(state);
    git(repo, "init", "-b", "main");
    for (const [key, value] of [
      ["user.name", "Preflight fixture"],
      ["user.email", "preflight@example.invalid"],
      ["core.autocrlf", "false"],
    ] as const)
      git(repo, "config", key, value);
    git(repo, "remote", "add", "origin", "git@one.example:team/widget.git");
    writeFileSync(join(repo, "a.txt"), "base\n");
    git(repo, "add", "a.txt");
    git(repo, "commit", "-m", "initial");
    const head = v.parse(GitObjectIdSchema, git(repo, "rev-parse", "HEAD"));
    const request = v.parse(ForgePublishSchema, {
      threadId: "thread",
      projectId: "project",
      worktreeId: "checkout",
      source: { repository, name: "feature/new" },
      target: { repository, name: "main" },
      createBranch: true,
      commit: null,
      push: false,
      pullRequest: null,
    });
    const lease: DirectoryLease = {
      key: {
        environmentId: v.parse(v.pipe(v.string(), v.brand("EnvironmentId")), "environment"),
        directoryId: "directory",
        generation: v.parse(v.pipe(v.string(), v.brand("WorktreeGeneration")), "1"),
        operationId: "operation",
      },
      path: repo,
      acquiredAt: 0,
      revalidate: () => "current",
      installObjects: async () => {},
      async git(args, env = {}) {
        const result = Bun.spawnSync(["git", "-C", repo, ...args], {
          stdout: "pipe",
          stderr: "pipe",
          stdin: "ignore",
          env: {
            ...process.env,
            GIT_CONFIG_NOSYSTEM: "1",
            GIT_TERMINAL_PROMPT: "0",
            LC_ALL: "C",
            ...env,
          },
        });
        return { exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr };
      },
    };
    const checkout: CheckoutLease = {
      directory: repo,
      repository: repo,
      stateDirectory: state,
      binding: v.parse(DirectoryRecordSchema, {
        binding: {
          kind: "managedWorktree",
          directoryId: "directory",
          generation: "1",
          worktreeId: request.worktreeId,
          ownerThreadId: request.threadId,
        },
        projectId: request.projectId,
        environmentId: "environment",
        realPath: repo,
      }),
      threadId: request.threadId,
      resolveRepository: async () => ({
        kind: "resolved",
        account: { id: "10", login: "alice" },
        repository,
      }),
      head,
      symbolicHead: "refs/heads/main",
      lease,
    };
    const tree = v.parse(GitObjectIdSchema, git(repo, "rev-parse", "HEAD^{tree}"));
    const person = { name: "", email: "", timestamp: "" };
    const intent: FrozenPublication = {
      parent: head,
      parentTree: tree,
      selectedTree: tree,
      tip: head,
      author: person,
      committer: person,
      expectedRemoteTip: null,
    };
    const read = () =>
      readPublicationPreflight({ lease: checkout, step: "branch", request, intent });

    // The checkout is still on main; the reading is about the ref this step will create.
    expect(git(repo, "symbolic-ref", "HEAD")).toBe("refs/heads/main");
    expect(await read()).toEqual({
      step: "branch",
      branch: request.source,
      worktreeId: request.worktreeId,
      expectedBranchAbsent: true,
      checkoutParent: head,
    });
    // Once the ref exists the reading still names it, and says it is no longer absent.
    git(repo, "branch", "feature/new");
    expect(await read()).toMatchObject({ branch: request.source, expectedBranchAbsent: false });
  } finally {
    await removeFixtureState(root);
  }
}, 60000);

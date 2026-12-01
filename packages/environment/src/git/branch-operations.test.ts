import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import { CommandIdSchema, EnvironmentIdSchema, WorktreeGenerationSchema } from "@kraka/protocol";
import type { DirectoryLease } from "../checkpoint/directory-lease";
import {
  branchLocations,
  checkoutBranchInCheckout,
  createBranchInCheckout,
  pullFastForwardInCheckout,
  validateBranchRef,
} from "./branch-operations";
import { privateHooks } from "./private-git";
import { removeFixtureState } from "../../../../tools/fixtures/shared/replay-process";

function git(directory: string, ...args: string[]) {
  const result = Bun.spawnSync(["git", "-C", directory, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    env: {
      ...process.env,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_TERMINAL_PROMPT: "0",
      GIT_AUTHOR_NAME: "S38 fixture",
      GIT_AUTHOR_EMAIL: "s38@example.invalid",
      GIT_COMMITTER_NAME: "S38 fixture",
      GIT_COMMITTER_EMAIL: "s38@example.invalid",
    },
  });
  if (result.exitCode !== 0) throw Error(result.stderr.toString());
  return result.stdout.toString().trim();
}

function lease(path: string, operationId: string): DirectoryLease {
  return {
    key: {
      environmentId: v.parse(EnvironmentIdSchema, "s38-test-environment"),
      directoryId: "s38-directory",
      generation: v.parse(WorktreeGenerationSchema, "1"),
      operationId,
    },
    path,
    acquiredAt: 0,
    revalidate: () => "current",
    installObjects: async () => {},
    async git(args, env = {}, input = Buffer.alloc(0)) {
      const result = Bun.spawnSync(["git", "-C", path, ...args], {
        stdout: "pipe",
        stderr: "pipe",
        stdin: input.length ? input : "ignore",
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
}

async function fixture(
  run: (f: {
    root: string;
    repo: string;
    remote: string;
    other: string;
    hooks: string;
  }) => Promise<void>,
) {
  const root = mkdtempSync(join(tmpdir(), "kraka-s38-git-"));
  try {
    const repo = join(root, "repo");
    const remote = join(root, "remote.git");
    const other = join(root, "other");
    const hooks = join(root, "state");
    mkdirSync(repo);
    mkdirSync(hooks);
    git(repo, "init", "-b", "main");
    git(repo, "config", "user.name", "S38 fixture");
    git(repo, "config", "user.email", "s38@example.invalid");
    git(repo, "config", "core.autocrlf", "false");
    git(repo, "config", "core.eol", "lf");
    writeFileSync(join(repo, "value.txt"), "base\n");
    git(repo, "add", "value.txt");
    git(repo, "commit", "-m", "initial");
    git(root, "init", "--bare", remote);
    git(repo, "remote", "add", "origin", remote);
    git(repo, "push", "-u", "origin", "main");
    git(remote, "symbolic-ref", "HEAD", "refs/heads/main");
    git(root, "clone", remote, other);
    git(other, "config", "user.name", "S38 fixture");
    git(other, "config", "user.email", "s38@example.invalid");
    git(other, "config", "core.autocrlf", "false");
    git(other, "config", "core.eol", "lf");
    await run({ root, repo, remote, other, hooks: privateHooks(hooks) });
  } finally {
    await removeFixtureState(root);
  }
}

const command = () => v.parse(CommandIdSchema, crypto.randomUUID());

test("a non-switching branch creation leaves the current branch", { timeout: 60000 }, () =>
  fixture(async ({ repo, hooks }) => {
    const active = lease(repo, command());
    const result = await createBranchInCheckout({
      lease: active,
      commandId: command(),
      name: "feature",
      switchTo: false,
      hooks,
    });
    expect(result).toMatchObject({
      kind: "accepted",
      result: {
        kind: "branchCreated",
        branch: { ref: "refs/heads/feature", tip: expect.any(String), checkoutDirectory: null },
      },
    });
    expect(git(repo, "branch", "--show-current")).toBe("main");
  }),
);

test("a switching branch creation returns the newly checked-out branch", { timeout: 60000 }, () =>
  fixture(async ({ repo, hooks }) => {
    const result = await createBranchInCheckout({
      lease: lease(repo, command()),
      commandId: command(),
      name: "feature",
      switchTo: true,
      hooks,
    });
    expect(result).toMatchObject({
      kind: "accepted",
      commandId: expect.any(String),
      result: {
        kind: "branchCreated",
        branch: {
          ref: "refs/heads/feature",
          tip: expect.any(String),
          checkoutDirectory: repo,
        },
      },
    });
    expect(git(repo, "branch", "--show-current")).toBe("feature");
  }),
);

test("a dirty checkout preserves its files", { timeout: 60000 }, () =>
  fixture(async ({ repo, hooks }) => {
    await createBranchInCheckout({
      lease: lease(repo, command()),
      commandId: command(),
      name: "feature",
      switchTo: false,
      hooks,
    });
    git(repo, "switch", "feature");
    writeFileSync(join(repo, "value.txt"), "feature commit\n");
    git(repo, "commit", "-am", "feature");
    git(repo, "switch", "main");
    const edited = "keep this user edit\n";
    writeFileSync(join(repo, "value.txt"), edited);
    const result = await checkoutBranchInCheckout({
      lease: lease(repo, command()),
      commandId: command(),
      name: "feature",
      hooks,
    });
    expect(result).toMatchObject({
      kind: "rejected",
      failure: { kind: "gitRefused", operation: "checkout", reason: "localChanges" },
    });
    expect(git(repo, "branch", "--show-current")).toBe("main");
    expect(readFileSync(join(repo, "value.txt"), "utf8")).toBe(edited);
  }),
);

test("a divergent pull preserves HEAD", { timeout: 60000 }, () =>
  fixture(async ({ repo, other, hooks }) => {
    git(repo, "branch", "--set-upstream-to=origin/main", "main");
    writeFileSync(join(other, "value.txt"), "remote commit\n");
    git(other, "commit", "-am", "remote");
    git(other, "push", "origin", "main");
    git(repo, "checkout", "-b", "local-divergence");
    writeFileSync(join(repo, "value.txt"), "local commit\n");
    git(repo, "commit", "-am", "local");
    git(repo, "branch", "--set-upstream-to=origin/main", "local-divergence");
    git(repo, "fetch", "origin");
    const before = git(repo, "rev-parse", "HEAD");
    const result = await pullFastForwardInCheckout({
      lease: lease(repo, command()),
      commandId: command(),
      hooks,
    });
    expect(result).toMatchObject({
      kind: "rejected",
      failure: { kind: "gitRefused", operation: "pull", reason: "notFastForward" },
    });
    expect(git(repo, "rev-parse", "HEAD")).toBe(before);
    expect(readFileSync(join(repo, "value.txt"), "utf8")).toBe("local commit\n");
  }),
);

test("shared threads read the branch Git checked out", { timeout: 60000 }, () =>
  fixture(async ({ repo, root, hooks }) => {
    await createBranchInCheckout({
      lease: lease(repo, command()),
      commandId: command(),
      name: "feature",
      switchTo: false,
      hooks,
    });
    const linked = join(root, "linked-feature");
    git(repo, "worktree", "add", linked, "feature");
    const first = await branchLocations(lease(repo, command()));
    const second = await branchLocations(lease(repo, command()));
    expect(first).toEqual(second);
    expect(first).toMatchObject({
      branches: [
        { ref: "refs/heads/feature", checkoutDirectory: realpathSync.native(linked) },
        { ref: "refs/heads/main", checkoutDirectory: realpathSync.native(repo) },
      ],
    });
    expect(await validateBranchRef(lease(repo, command()), "bad..ref")).toBeNull();
  }),
);

test("a tracking checkout follows its remote and fast-forwards", { timeout: 60000 }, () =>
  fixture(async ({ repo, other, hooks }) => {
    const localCreated = await createBranchInCheckout({
      lease: lease(repo, command()),
      commandId: command(),
      name: "local-feature",
      switchTo: false,
      hooks,
    });
    expect(localCreated.kind).toBe("accepted");
    const localCheckout = await checkoutBranchInCheckout({
      lease: lease(repo, command()),
      commandId: command(),
      name: "local-feature",
      hooks,
    });
    expect(localCheckout).toMatchObject({
      kind: "accepted",
      result: { kind: "branchCheckedOut", branch: { ref: "refs/heads/local-feature" } },
    });
    git(repo, "switch", "main");
    git(other, "switch", "-c", "tracking");
    writeFileSync(join(other, "value.txt"), "tracking base\n");
    git(other, "commit", "-am", "tracking base");
    git(other, "push", "-u", "origin", "tracking");
    git(repo, "fetch", "origin");
    const checkout = await checkoutBranchInCheckout({
      lease: lease(repo, command()),
      commandId: command(),
      name: "origin/tracking",
      hooks,
    });
    const base = git(other, "rev-parse", "HEAD");
    expect(checkout).toMatchObject({
      kind: "accepted",
      result: {
        kind: "branchCheckedOut",
        branch: { ref: "refs/heads/tracking", tip: base, upstream: "refs/remotes/origin/tracking" },
      },
    });
    writeFileSync(join(other, "value.txt"), "tracking advanced\n");
    git(other, "commit", "-am", "tracking advanced");
    git(other, "push", "origin", "tracking");
    const pulled = await pullFastForwardInCheckout({
      lease: lease(repo, command()),
      commandId: command(),
      hooks,
    });
    expect(pulled).toMatchObject({
      kind: "accepted",
      result: {
        kind: "fastForwardPulled",
        previousTip: base,
        branch: { ref: "refs/heads/tracking" },
      },
    });
    expect(git(repo, "rev-parse", "HEAD")).toBe(git(other, "rev-parse", "HEAD"));
    expect(readFileSync(join(repo, "value.txt"), "utf8")).toBe("tracking advanced\n");
  }),
);

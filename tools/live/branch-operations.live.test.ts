// Live cases 5; exact names [
//   "1. Shared branch receipts reach both thread views and the executor tool",
//   "2. An isolated checkout keeps its own branch location and files",
//   "3. A remote-only branch checks out with tracking and fast-forwards",
//   "4. A divergent pull refuses while preserving HEAD and file bytes",
//   "5. A dirty checkout refuses and keeps the original branch and bytes"
// ]
import { expect, test } from "bun:test";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import * as v from "valibot";
import { CommandIdSchema, WorkspaceTargetSchema, type GitStatus } from "@kraka/protocol";
import { readThread } from "@kraka/environment";
import { accepted } from "../fixtures/common/writer-fixture";
import { fixtureGit, toolScenario } from "../fixtures/executor/executor-tools-scenario";
import { commandId as id } from "../fixtures/shared/command-id";
import { Journal } from "../fixtures/shared/journal";
import type { ToolScenario } from "../fixtures/executor/executor-tools-scenario";
import type { GitStatusUpdate } from "@kraka/client-runtime";

function git(directory: string, ...args: string[]) {
  const result = Bun.spawnSync(["git", "-C", directory, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    env: {
      ...process.env,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_TERMINAL_PROMPT: "0",
      GIT_AUTHOR_NAME: "S38 live fixture",
      GIT_AUTHOR_EMAIL: "s38-live@example.invalid",
      GIT_COMMITTER_NAME: "S38 live fixture",
      GIT_COMMITTER_EMAIL: "s38-live@example.invalid",
    },
  });
  if (result.exitCode !== 0) throw Error(result.stderr.toString());
  return result.stdout.toString().trim();
}

function command() {
  return v.parse(CommandIdSchema, crypto.randomUUID());
}

function targetFor(f: ToolScenario, threadId: string) {
  return f.read((db) => {
    const thread = readThread(db, threadId);
    if (!thread?.directory) throw Error("Thread directory binding missing");
    return v.parse(WorkspaceTargetSchema, {
      kind: "thread",
      threadId: thread.id,
      directoryId: thread.directory.directoryId,
      generation: thread.directory.generation,
    });
  });
}

function branchName(status: GitStatus) {
  if (status.kind !== "branch" && status.kind !== "detailed")
    throw Error(`Git status ${status.kind}`);
  if (status.head.kind !== "branch") throw Error("Expected a named branch");
  return status.head.name;
}

async function waitBranch(
  updates: Journal<GitStatusUpdate>,
  subscriptionId: string,
  target: ReturnType<typeof targetFor>,
  name: string,
) {
  return updates
    .until(
      (update) =>
        update.subscriptionId === subscriptionId &&
        update.snapshot.target.kind === target.kind &&
        update.snapshot.target.directoryId === target.directoryId &&
        update.snapshot.target.generation === target.generation &&
        (update.snapshot.kind === "branch" || update.snapshot.kind === "detailed") &&
        branchName(update.snapshot) === name,
      0,
      30000,
    )
    .catch((cause) => {
      throw Error(
        `Timed out waiting for ${name} on ${target.kind} ${
          target.kind === "thread" ? target.threadId : target.projectId
        } subscription ${subscriptionId}`,
        { cause },
      );
    });
}

async function addBareRemote(f: ToolScenario) {
  const remote = join(f.cwd, "..", "remote.git");
  const other = join(f.cwd, "..", "remote-checkout");
  const parent = dirname(f.cwd);
  git(parent, "init", "--bare", remote);
  git(f.cwd, "config", "core.autocrlf", "false");
  git(f.cwd, "config", "core.eol", "lf");
  git(f.cwd, "remote", "add", "origin", remote);
  git(f.cwd, "push", "-u", "origin", "main");
  git(remote, "symbolic-ref", "HEAD", "refs/heads/main");
  git(parent, "clone", remote, other);
  git(other, "config", "core.autocrlf", "false");
  git(other, "config", "core.eol", "lf");
  git(other, "config", "user.name", "S38 live fixture");
  git(other, "config", "user.email", "s38-live@example.invalid");
  return { remote, other };
}

async function createRemoteOnlyBranch(f: ToolScenario, branch = "feature") {
  const { other } = await addBareRemote(f);
  git(other, "switch", "-c", branch);
  writeFileSync(join(other, "version.txt"), `${branch} base\n`);
  git(other, "commit", "-am", `${branch} base`);
  git(other, "push", "-u", "origin", branch);
  git(f.cwd, "fetch", "origin");
  return { other, base: git(other, "rev-parse", `refs/heads/${branch}`) };
}

test(
  "1. Shared branch receipts reach both thread views and the executor tool",
  () =>
    toolScenario(async (f) => {
      const first = await f.start("shared one");
      const second = await f.start("shared two");
      const firstTarget = targetFor(f, first.threadId);
      const secondTarget = targetFor(f, second.threadId);
      const updates = new Journal<GitStatusUpdate>();
      const client = await f.gitClient((update) => updates.push(update));
      try {
        const subscriptions = [
          { subscriptionId: id(), streamId: 1, target: firstTarget },
          { subscriptionId: id(), streamId: 2, target: secondTarget },
        ];
        for (const subscription of subscriptions) {
          const opened = await client.request("git.subscribeStatus", {
            target: subscription.target,
            granularity: "branch",
            subscriptionId: subscription.subscriptionId,
            streamId: subscription.streamId,
          });
          expect(accepted(opened, "subscriptionOpened").streamId).toBe(subscription.streamId);
        }
        for (const subscription of subscriptions)
          await waitBranch(updates, subscription.subscriptionId, subscription.target, "main");

        const created = await client.request("git.createBranch", {
          target: firstTarget,
          name: "feature",
          switchTo: false,
        });
        expect(created).toMatchObject({
          kind: "accepted",
          result: {
            kind: "branchCreated",
            branch: { ref: "refs/heads/feature", checkoutDirectory: null },
          },
        });
        expect(
          branchName(await client.status({ target: firstTarget, granularity: "branch" })),
        ).toBe("main");
        expect(
          branchName(await client.status({ target: secondTarget, granularity: "branch" })),
        ).toBe("main");

        const switched = await client.request("git.checkoutBranch", {
          target: firstTarget,
          name: "feature",
        });
        expect(switched).toMatchObject({
          kind: "accepted",
          result: {
            kind: "branchCheckedOut",
            branch: { ref: "refs/heads/feature", checkoutDirectory: realpathSync.native(f.cwd) },
          },
        });
        for (const subscription of subscriptions)
          await waitBranch(updates, subscription.subscriptionId, subscription.target, "feature");
        expect(
          branchName(await client.status({ target: firstTarget, granularity: "branch" })),
        ).toBe("feature");
        expect(
          branchName(await client.status({ target: secondTarget, granularity: "branch" })),
        ).toBe("feature");

        const deviceList = accepted(
          await client.request("git.listBranches", { target: firstTarget }),
          "branchesListed",
        );
        const executorList = accepted(
          await f.callTool(first.attemptId, "listBranches", {}, command()),
          "branchesListed",
        );
        expect(deviceList).toEqual(executorList);
        const worktrees = fixtureGit(f.cwd, "worktree", "list", "--porcelain");
        expect(deviceList.locations.branches).toContainEqual(
          expect.objectContaining({
            ref: "refs/heads/feature",
            checkoutDirectory: realpathSync.native(f.cwd),
          }),
        );
        expect(worktrees).toContain("branch refs/heads/feature");
      } finally {
        client.close();
      }
    }),
  120000,
);

test(
  "2. An isolated checkout keeps its own branch location and files",
  () =>
    toolScenario(async (f) => {
      const rootThread = await f.start("root checkout");
      const isolated = await f.start("isolated checkout", true);
      const checkout = accepted(
        await f.callTool(isolated.attemptId, "inspectCheckout", { threadId: isolated.threadId }),
        "checkoutObserved",
      ).checkout;
      if (checkout.kind !== "available") throw Error("Isolated checkout was not available");
      expect(git(checkout.path, "rev-parse", "HEAD")).toBe(git(f.cwd, "rev-parse", "HEAD"));
      writeFileSync(join(checkout.path, "isolated-marker.txt"), "only in independent checkout\n");
      const rootTarget = targetFor(f, rootThread.threadId);
      const isolatedTarget = targetFor(f, isolated.threadId);
      const client = await f.gitClient(() => {});
      try {
        const rootStatus = accepted(
          await client.request("git.readStatus", { target: rootTarget, granularity: "detailed" }),
          "gitStatus",
        ).snapshot;
        const isolatedStatus = accepted(
          await client.request("git.readStatus", {
            target: isolatedTarget,
            granularity: "detailed",
          }),
          "gitStatus",
        ).snapshot;
        expect(rootStatus).not.toMatchObject({ untracked: ["isolated-marker.txt"] });
        expect(isolatedStatus).toMatchObject({ untracked: ["isolated-marker.txt"] });
        const locations = accepted(
          await f.callTool(isolated.attemptId, "listBranches", {}, command()),
          "branchesListed",
        ).locations;
        const branch = git(checkout.path, "symbolic-ref", "HEAD");
        expect(locations.branches).toContainEqual(
          expect.objectContaining({
            ref: branch,
            checkoutDirectory: realpathSync.native(checkout.path),
          }),
        );
      } finally {
        client.close();
      }
    }),
  120000,
);

test(
  "3. A remote-only branch checks out with tracking and fast-forwards",
  () =>
    toolScenario(async (f) => {
      const { other, base } = await createRemoteOnlyBranch(f);
      const thread = await f.start("target thread");
      const target = targetFor(f, thread.threadId);
      const client = await f.gitClient(() => {});
      try {
        const checkout = await client.request("git.checkoutBranch", { target, name: "feature" });
        expect(checkout).toMatchObject({
          kind: "accepted",
          result: {
            kind: "branchCheckedOut",
            branch: {
              ref: "refs/heads/feature",
              upstream: "refs/remotes/origin/feature",
              tip: base,
            },
          },
        });
        writeFileSync(join(other, "version.txt"), "feature advanced\n");
        git(other, "commit", "-am", "feature advance");
        git(other, "push", "origin", "feature");
        const pull = await client.request("git.pullFastForward", { target });
        expect(pull).toMatchObject({
          kind: "accepted",
          result: {
            kind: "fastForwardPulled",
            previousTip: base,
            branch: { ref: "refs/heads/feature" },
          },
        });
        expect(git(f.cwd, "rev-parse", "HEAD")).toBe(git(other, "rev-parse", "HEAD"));
        expect(readFileSync(join(f.cwd, "version.txt"), "utf8")).toBe("feature advanced\n");
      } finally {
        client.close();
      }
    }),
  120000,
);

test(
  "4. A divergent pull refuses while preserving HEAD and file bytes",
  () =>
    toolScenario(async (f) => {
      const { other } = await createRemoteOnlyBranch(f);
      const thread = await f.start("divergent pull");
      const target = targetFor(f, thread.threadId);
      const client = await f.gitClient(() => {});
      try {
        expect(
          await client.request("git.checkoutBranch", { target, name: "feature" }),
        ).toMatchObject({ kind: "accepted" });
        writeFileSync(join(f.cwd, "version.txt"), "local divergence\n");
        git(f.cwd, "commit", "-am", "local divergence");
        writeFileSync(join(other, "version.txt"), "remote divergence\n");
        git(other, "commit", "-am", "remote divergence");
        git(other, "push", "origin", "feature");
        const before = git(f.cwd, "rev-parse", "HEAD");
        const result = await client.request("git.pullFastForward", { target });
        expect(result).toMatchObject({
          kind: "rejected",
          failure: { kind: "gitRefused", operation: "pull", reason: "notFastForward" },
        });
        expect(git(f.cwd, "rev-parse", "HEAD")).toBe(before);
        expect(readFileSync(join(f.cwd, "version.txt"), "utf8")).toBe("local divergence\n");
      } finally {
        client.close();
      }
    }),
  120000,
);

test(
  "5. A dirty checkout refuses and keeps the original branch and bytes",
  () =>
    toolScenario(async (f) => {
      const thread = await f.start("dirty checkout");
      const target = targetFor(f, thread.threadId);
      const client = await f.gitClient(() => {});
      try {
        const stale = { ...target, generation: "2" };
        expect(
          await client.request("git.checkoutBranch", { target: stale, name: "main" }),
        ).toMatchObject({ kind: "rejected", failure: { kind: "invalidState" } });
        expect(
          await client.request("git.createBranch", {
            target,
            name: "bad..ref",
            switchTo: false,
          }),
        ).toMatchObject({
          kind: "rejected",
          failure: { kind: "gitRefused", operation: "create", reason: "invalidRef" },
        });
        expect(
          await client.request("git.createBranch", { target, name: "feature", switchTo: false }),
        ).toMatchObject({ kind: "accepted", result: { kind: "branchCreated" } });
        git(f.cwd, "switch", "feature");
        writeFileSync(join(f.cwd, "version.txt"), "feature committed\n");
        git(f.cwd, "commit", "-am", "feature commit");
        git(f.cwd, "switch", "main");
        const localBytes = "preserve this dirty edit\n";
        writeFileSync(join(f.cwd, "version.txt"), localBytes);
        const result = await client.request("git.checkoutBranch", { target, name: "feature" });
        expect(result).toMatchObject({
          kind: "rejected",
          failure: { kind: "gitRefused", operation: "checkout", reason: "localChanges" },
        });
        expect(git(f.cwd, "branch", "--show-current")).toBe("main");
        expect(readFileSync(join(f.cwd, "version.txt"), "utf8")).toBe(localBytes);
      } finally {
        client.close();
      }
    }),
  120000,
);

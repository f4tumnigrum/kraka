import { expect, test } from "bun:test";
import { Refusal, type RepoState, type ThreadFacts } from "@kraka/interface-core";
import {
  type GitStatus,
  GitStatusSchema,
  type RequestResult,
  RequestResultSchema,
  ThreadIdSchema,
  type WorkspaceTarget,
} from "@kraka/protocol";
import * as v from "valibot";
import { rejection } from "../../../tools/fixtures/shared/settled";
import { Store } from "../src/lib/store";
import { repoSession } from "../src/platform/live/repo-feed";
import { LinkDouble } from "./link-double";

const threadId = "thread-one";
const projectId = "project";
const tree = "tree-one";
const tip = "a".repeat(40);
const head = "b".repeat(40);
const repository = { platform: "github", host: "github.com", id: "42" } as const;
const worktreeTarget = {
  kind: "thread",
  threadId,
  directoryId: "dir-tree",
  generation: "1",
} as WorkspaceTarget;
const rootTarget = {
  kind: "thread",
  threadId,
  directoryId: "dir-root",
  generation: "3",
} as WorkspaceTarget;

const result = (value: unknown): RequestResult => v.parse(RequestResultSchema, value);
const gitStatus = (value: unknown): GitStatus => v.parse(GitStatusSchema, value);

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

async function settle(): Promise<void> {
  for (let round = 0; round < 6; round += 1) {
    await tick();
  }
}

function threadRow(
  version: number,
  checkout: "tree" | "root" | "none",
): { readonly kind: "object.replace"; readonly object: unknown } {
  const directory =
    checkout === "tree"
      ? {
          kind: "managedWorktree",
          directoryId: "dir-tree",
          generation: "1",
          worktreeId: tree,
          ownerThreadId: threadId,
        }
      : checkout === "root"
        ? { kind: "projectRoot", directoryId: "dir-root", generation: "3" }
        : undefined;
  return {
    kind: "object.replace",
    object: {
      objectType: "thread",
      value: {
        id: threadId,
        projectId,
        worktreeId: checkout === "tree" ? tree : null,
        title: "One",
        lineage: { kind: "root" },
        version: String(version),
        ...(directory === undefined ? {} : { directory }),
      },
    },
  };
}

const worktreeState = {
  kind: "worktree.state",
  view: {
    status: {
      environmentId: "studio",
      projectId,
      worktreeId: tree,
      threadId,
      branch: "task/one",
      generation: "1",
      operationId: "op-tree",
      phase: {
        kind: "ready",
        origin: { kind: "localBranch", ref: "main", commit: tip, prior: { kind: "first" } },
        setup: "passed",
      },
    },
    availability: "usable",
  },
};

function detailed(
  target: WorkspaceTarget,
  fields: {
    readonly sequence?: number;
    readonly branch?: string | null;
    readonly staged?: number;
    readonly untracked?: readonly string[];
    readonly remote?: { readonly ahead: number; readonly behind: number } | null;
  } = {},
): GitStatus {
  const branch = fields.branch === undefined ? "task/one" : fields.branch;
  return gitStatus({
    kind: "detailed",
    target,
    sequence: fields.sequence ?? 1,
    head: branch === null ? { kind: "detached", tip } : { kind: "branch", name: branch, tip },
    staged: Array.from({ length: fields.staged ?? 0 }, (_, index) => ({
      path: `src/file-${String(index)}.ts`,
      status: "M",
      insertions: 3,
      deletions: 1,
    })),
    unstaged: [],
    untracked: [...(fields.untracked ?? [])],
    remote:
      fields.remote === undefined || fields.remote === null
        ? { kind: "unverified" }
        : { kind: "verified", upstream: `origin/${branch ?? "x"}`, ...fields.remote },
  });
}

const pull = { repository, number: 128 };

const pullLink = {
  threadId,
  pull,
  projectId,
  url: "https://github.com/acme/atlas/pull/128",
  source: { repository, name: "task/one" },
  target: { repository, name: "main" },
  title: "Tighten the backoff",
  repositoryName: "acme/atlas",
  lastState: "open",
  checkedAt: null,
  linkedAt: 1,
  origin: "explicit",
  commandId: "link-1",
  stackPosition: 1,
};

function links(held: readonly unknown[]): RequestResult {
  return result({
    kind: "forgeLinks",
    links: { threadId, links: held, threads: [], needsRefresh: [] },
  });
}

const found: RequestResult = result({
  kind: "forgePull",
  pull: {
    kind: "found",
    accountId: "7",
    readAt: 1,
    detail: {
      pull,
      url: pullLink.url,
      title: "Tighten the reconnect backoff",
      state: "open",
      draft: true,
      author: null,
      source: { repository, name: "task/one" },
      target: { repository, name: "main" },
      headOid: head,
      baseOid: tip,
      updatedAt: 1,
      body: "",
      locked: false,
      counts: {
        commits: 1,
        comments: 2,
        reviewComments: 0,
        changedFiles: 3,
        additions: 10,
        deletions: 4,
      },
      actions: [],
    },
  },
});

function run(id: string, status: string, conclusion: string | null) {
  return {
    kind: "run",
    id,
    name: id,
    url: null,
    status,
    conclusion,
    suiteId: null,
    startedAt: null,
    completedAt: null,
  };
}

const checks: RequestResult = result({
  kind: "forgePullChecks",
  checks: {
    kind: "checks",
    accountId: "7",
    readAt: 1,
    pull,
    headOid: head,
    checks: [
      run("901", "completed", "failure"),
      run("902", "inProgress", null),
      run("903", "completed", "success"),
      { kind: "status", id: "s1", name: "deploy", url: null, state: "error" },
      { kind: "awaitingApproval", id: "w1", name: "gate", url: null },
    ],
    counts: { passed: 1, failed: 2, pending: 1, other: 0, awaitingApproval: 1, placeholders: 0 },
    sources: {
      runs: "complete",
      statuses: "truncated",
      approvals: "complete",
      placeholders: "complete",
    },
  },
});

function watchView(active: boolean): RequestResult {
  return result({
    kind: "forgeWatch",
    view: {
      watch: { threadId, pull, generation: "watch-1" },
      startedAt: 1,
      state: active
        ? { kind: "active", pausedUntil: null }
        : { kind: "ended", reason: "stopped", at: 2 },
      streams: {
        checks: { through: 0, idsAtBoundary: [] },
        timeline: { through: 0, idsAtBoundary: [] },
        discussion: { through: 0, idsAtBoundary: [] },
      },
      gaps: [],
      notices: [],
      wakes: [],
      commentOnlyWakes: 0,
      readFailures: 0,
    },
  });
}

interface Forge {
  links: readonly unknown[];
  pull: RequestResult;
}

function scriptForge(link: LinkDouble, held: readonly unknown[] = []): Forge {
  const forge: Forge = { links: held, pull: found };
  link.answer(
    "project.repositorySource",
    result({
      kind: "repositorySource",
      source: {
        projectId,
        root: {
          directoryId: "dir-root",
          generation: "3",
          realPath: "/repo",
          repository: null,
          origin: null,
          relativeToCheckout: null,
        },
        remote: { name: "origin", host: "github.com", owner: "acme", repository: "atlas" },
        status: { kind: "resolved", repository },
      },
    }),
  );
  link.answer(
    "forge.account",
    result({
      kind: "forgeAccount",
      account: {
        host: "github.com",
        tools: { git: "2.45", gh: "2.60" },
        status: { kind: "verified", account: { id: "7", login: "robin" } },
      },
    }),
  );
  link.answer("forge.links", () => links(forge.links));
  link.answer("forge.pull", () => forge.pull);
  link.answer("forge.pullChecks", checks);
  link.answer("forge.watchStatus", watchView(false));
  return forge;
}

const treeFacts: ThreadFacts = {
  projectId,
  worktreeId: tree,
  mode: null,
  modeChange: false,
  executor: null,
};
const rootFacts: ThreadFacts = {
  projectId,
  worktreeId: null,
  mode: null,
  modeChange: false,
  executor: null,
};

async function opened(
  options: {
    readonly checkout?: "tree" | "root" | "none";
    readonly links?: readonly unknown[];
    readonly extra?: readonly unknown[];
  } = {},
) {
  const link = new LinkDouble();
  link.connect();
  const forge = scriptForge(link, options.links ?? []);
  const checkout = options.checkout ?? "tree";
  const facts = new Store<ThreadFacts | null>(checkout === "tree" ? treeFacts : rootFacts, (run) =>
    run(),
  );
  const session = repoSession(link, threadId, facts);
  const seen: RepoState[] = [];
  const stop = session.repo.subscribe(() => seen.push(session.repo.get()));
  await link
    .thread(v.parse(ThreadIdSchema, threadId))
    .install([threadRow(1, checkout), worktreeState, ...(options.extra ?? [])]);
  await settle();
  return { link, facts, session, seen, stop, forge };
}

test("a status push becomes the repository state of the thread's own worktree", async () => {
  const { link, session, stop } = await opened();
  expect(link.watchers).toBe(1);
  expect(session.repo.get().status).toEqual({ kind: "pending" });
  expect(session.repo.get().owned).toBe(true);
  expect(session.repo.get().base).toBe("main");
  expect(session.repo.get().forge).toEqual({
    kind: "ready",
    repository: "acme/atlas",
    account: "robin",
  });

  link.git(detailed(worktreeTarget));
  expect(session.repo.get().status).toEqual({
    kind: "ready",
    head: { kind: "branch", name: "task/one" },
    dirty: { files: 0, added: 0, removed: 0 },
    remote: null,
  });

  link.git(detailed(worktreeTarget, { sequence: 2, staged: 2, untracked: ["new.txt"] }));
  expect(session.repo.get().status).toMatchObject({
    dirty: { files: 3, added: 6, removed: 2 },
  });

  link.git(detailed(worktreeTarget, { sequence: 3, remote: { ahead: 2, behind: 1 } }));
  expect(session.repo.get().status).toMatchObject({
    remote: { upstream: "origin/task/one", ahead: 2, behind: 1 },
  });

  link.git(detailed(worktreeTarget, { sequence: 4, branch: null }));
  expect(session.repo.get().status).toMatchObject({ head: { kind: "detached", tip } });

  link.git({ kind: "notRepository", target: worktreeTarget, sequence: 5, granularity: "detailed" });
  expect(session.repo.get().status).toEqual({ kind: "none" });
  link.gitRefused(worktreeTarget, { kind: "notFound" });
  expect(session.repo.get().status).toMatchObject({ kind: "unavailable" });
  link.git(detailed(worktreeTarget, { sequence: 6 }));
  expect(session.repo.get().status).toMatchObject({ kind: "ready" });
  stop();
  session.close();
});

test("a project-root thread watches the root binding and does not own it", async () => {
  const { link, session, stop } = await opened({ checkout: "root" });
  link.git(detailed(worktreeTarget, { branch: "main" }));
  expect(session.repo.get().status).toEqual({ kind: "pending" });
  link.git(detailed(rootTarget, { branch: "main" }));
  expect(session.repo.get().status).toMatchObject({ head: { kind: "branch", name: "main" } });
  expect(session.repo.get().owned).toBe(false);
  stop();
  session.close();
});

test("a thread without a checkout yet reads as not a repository", async () => {
  const { link, session, stop } = await opened({ checkout: "none" });
  expect(link.watchers).toBe(0);
  expect(session.repo.get().status).toEqual({ kind: "none" });
  stop();
  session.close();
});

test("the watch follows the checkout when the thread moves into a worktree", async () => {
  const { link, facts, session, stop } = await opened({ checkout: "root" });
  link.git(detailed(rootTarget, { branch: "main" }));
  expect(session.repo.get().status.kind).toBe("ready");
  facts.set(treeFacts);
  expect(session.repo.get().status).toEqual({ kind: "pending" });
  expect(link.watchers).toBe(0);
  await link.thread(v.parse(ThreadIdSchema, threadId)).install([threadRow(2, "tree")]);
  await settle();
  expect(link.watchers).toBe(1);
  link.git(detailed(rootTarget, { branch: "main", sequence: 2 }));
  expect(session.repo.get().status.kind).toBe("pending");
  link.git(detailed(worktreeTarget));
  expect(session.repo.get().status).toMatchObject({ head: { name: "task/one" } });
  expect(session.repo.get().owned).toBe(true);
  stop();
  session.close();
});

test("the backend watch is held only while someone observes the repository", async () => {
  const { link, session, stop } = await opened();
  const thread = link.thread(v.parse(ThreadIdSchema, threadId));
  expect(link.watchers).toBe(1);
  const second = session.repo.subscribe(() => undefined);
  expect(link.watchers).toBe(1);
  stop();
  expect(link.watchers).toBe(1);
  second();
  second();
  expect(link.watchers).toBe(0);
  expect(thread.closed).toBe(thread.opened);
  const again = session.repo.subscribe(() => undefined);
  await settle();
  expect(link.watchers).toBe(1);
  session.close();
  expect(link.watchers).toBe(0);
  expect(thread.closed).toBe(thread.opened);
  again();
  expect(await rejection(session.branches())).toBeInstanceOf(Refusal);
});

const view = (name: string, checkout: string | null) => ({
  ref: `refs/heads/${name}`,
  tip,
  upstream: name === "main" ? "refs/remotes/origin/main" : null,
  checkoutDirectory: checkout,
});

test("branches list, create, check out and pull through the thread's checkout", async () => {
  const { link, session, stop } = await opened();
  link.answer(
    "git.listBranches",
    result({
      kind: "branchesListed",
      locations: {
        branches: [
          view("main", "/repo"),
          view("task/one", "/wt/one"),
          { ref: null, tip, upstream: null, checkoutDirectory: "/wt/detached" },
        ],
      },
    }),
  );
  expect(await session.branches()).toEqual([
    { name: "main", upstream: "origin/main", checkout: "/repo" },
    { name: "task/one", upstream: null, checkout: "/wt/one" },
  ]);
  expect(link.callsOf("git.listBranches")).toEqual([{ target: worktreeTarget } as never]);

  link.answer(
    "git.createBranch",
    result({
      kind: "branchCreated",
      branch: view("task/two", "/wt/one"),
    }),
  );
  link.answer("git.readStatus", {
    kind: "gitStatus",
    snapshot: detailed(worktreeTarget, { branch: "task/two", sequence: 2 }),
  });
  await session.createBranch("task/two");
  expect(link.callsOf("git.createBranch")[0]).toMatchObject({ name: "task/two", switchTo: true });
  expect(session.repo.get().status).toMatchObject({ head: { name: "task/two" } });
  expect(await rejection(session.createBranch("bad name"))).toMatchObject({
    key: "err.git.invalidRef",
  });

  await session.checkoutBranch("task/two");
  expect(link.callsOf("git.checkoutBranch")).toEqual([]);
  link.answer(
    "git.checkoutBranch",
    result({
      kind: "branchCheckedOut",
      branch: view("main", "/wt/one"),
    }),
  );
  await session.checkoutBranch("main");
  expect(link.callsOf("git.checkoutBranch")[0]).toMatchObject({ name: "main" });

  link.answer(
    "git.pullFastForward",
    result({
      kind: "fastForwardPulled",
      previousTip: tip,
      branch: view("main", "/wt/one"),
    }),
  );
  await session.pullBranch();
  expect(link.callsOf("git.pullFastForward")).toHaveLength(1);
  stop();
  session.close();
});

test("each git refusal reaches the interface as its own message", async () => {
  const { link, session, stop } = await opened();
  const reasons = [
    ["git.createBranch", "create", "branchExists"],
    ["git.checkoutBranch", "checkout", "localChanges"],
    ["git.checkoutBranch", "checkout", "branchUnavailable"],
    ["git.pullFastForward", "pull", "upstreamUnavailable"],
    ["git.pullFastForward", "pull", "notFastForward"],
    ["git.listBranches", "list", "repositoryUnavailable"],
    ["git.createBranch", "create", "observationFailed"],
  ] as const;
  for (const [method, operation, reason] of reasons) {
    link.reject(method, { kind: "gitRefused", operation, reason } as never);
  }
  link.fault("git.listBranches");
  for (const [method, , reason] of reasons) {
    const attempt =
      method === "git.createBranch"
        ? session.createBranch("task/other")
        : method === "git.checkoutBranch"
          ? session.checkoutBranch("main")
          : method === "git.pullFastForward"
            ? session.pullBranch()
            : session.branches();
    expect(await rejection(attempt)).toMatchObject({ key: `err.git.${reason}` });
  }
  expect(await rejection(session.branches())).toMatchObject({ key: "err.generic.final" });
  stop();
  session.close();
});

test("operations on a thread without a checkout are refused", async () => {
  const { session, stop } = await opened({ checkout: "none" });
  expect(await rejection(session.branches())).toMatchObject({
    key: "err.git.repositoryUnavailable",
  });
  expect(await rejection(session.changes({ kind: "workingTree" }))).toMatchObject({
    key: "err.git.repositoryUnavailable",
  });
  stop();
  session.close();
});

const fileChange = (path: string, change = "modified") => ({
  path,
  previousPath: null,
  change,
  owner: { kind: "unknown", reason: "noObservation" },
});

const endpoints = {
  from: { kind: "git", worktreeId: tree, relation: "head", oid: tip },
  to: { kind: "workingTree", worktreeId: tree, tree: head },
};

function diffPage(
  files: readonly unknown[],
  patch: string,
  next: string | null,
  truncated = next !== null,
): RequestResult {
  return result({
    kind: "checkpointDiff",
    diff: { kind: "changed", ...endpoints, files, patch, truncated, next },
  });
}

const patchA =
  "diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1,2 @@\n-old\n+new\n+more\n";
const patchB =
  "diff --git a/b.ts b/b.ts\nnew file mode 100644\n--- /dev/null\n+++ b/b.ts\n@@ -0,0 +1 @@\n";
const patchB2 = "+fresh\n";

test("changes map pages of the checkpoint diff and report truncation", async () => {
  const { link, session, stop } = await opened();
  let mode: "paged" | "endless" | "empty" | "unprintable" = "paged";
  link.answer("checkpoint.diff", (payload) => {
    switch (mode) {
      case "paged":
        return payload.cursor === null
          ? diffPage([fileChange("a.ts"), fileChange("b.ts", "added")], patchA + patchB, "c1")
          : diffPage([fileChange("b.ts", "added")], patchB2, null);
      case "endless":
        return diffPage([fileChange("a.ts")], patchA, `more-${String(payload.cursor)}`);
      case "empty":
        return result({
          kind: "checkpointDiff",
          diff: { kind: "empty", ...endpoints },
        });
      case "unprintable":
        return diffPage([fileChange("a.ts")], patchA, null, true);
    }
  });
  const set = await session.changes({ kind: "workingTree" });
  expect(set.truncated).toBe(false);
  expect(set.files.map((file) => [file.path, file.change, file.added, file.removed])).toEqual([
    ["a.ts", "modified", 2, 1],
    ["b.ts", "added", 1, 0],
  ]);
  expect(link.callsOf("checkpoint.diff").map((call) => call.cursor)).toEqual([null, "c1"]);
  expect(link.callsOf("checkpoint.diff")[0]?.query).toEqual({
    threadId,
    worktreeId: tree,
    kind: "workingTree",
  } as never);

  mode = "endless";
  const big = await session.changes({ kind: "branch", base: "main" });
  expect(big.truncated).toBe(true);
  expect(big.files).toHaveLength(1);
  expect(link.callsOf("checkpoint.diff").at(-1)?.query).toMatchObject({
    kind: "branch",
    baseRef: "main",
  });
  expect(link.callsOf("checkpoint.diff")).toHaveLength(6);

  mode = "empty";
  expect(await session.changes({ kind: "workingTree" })).toEqual({ files: [], truncated: false });

  mode = "unprintable";
  expect((await session.changes({ kind: "workingTree" })).truncated).toBe(true);
  stop();
  session.close();
});

const round = {
  kind: "object.replace",
  object: {
    objectType: "round",
    value: {
      id: "round-one",
      threadId,
      messageId: "message-one",
      place: "1",
      attempt: {
        attemptId: "attempt-one",
        deliveryId: "delivery-one",
        phase: {
          kind: "finished",
          root: { sessionId: "session", id: "root", beganAt: null },
          receipt: null,
          endedAt: 5,
          captureId: "capture-one",
        },
      },
      version: "1",
    },
  },
};

const capture = {
  kind: "object.replace",
  object: {
    objectType: "checkpointCapture",
    value: {
      id: "capture-one",
      roundId: "round-one",
      attemptId: "attempt-one",
      result: { kind: "ready", worktreeId: tree },
      version: "1",
    },
  },
};

test("a round's changes read the capture that closed it", async () => {
  const { link, session, stop } = await opened({ extra: [round, capture] });
  link.answer("checkpoint.diff", diffPage([fileChange("a.ts")], patchA, null));
  const set = await session.changes({ kind: "round", roundId: "round-one" });
  expect(set.files.map((file) => file.path)).toEqual(["a.ts"]);
  expect(link.callsOf("checkpoint.diff")[0]?.query).toEqual({
    threadId,
    worktreeId: tree,
    kind: "round",
    captureId: "capture-one",
  } as never);
  expect(await rejection(session.changes({ kind: "round", roundId: "round-x" }))).toMatchObject({
    key: "err.workspace.change_not_found",
  });
  stop();
  session.close();
});

test("a project-root diff names the directory and unavailable diffs are refused", async () => {
  const { link, session, stop } = await opened({ checkout: "root" });
  link.answer("checkpoint.diff", (payload) =>
    result({
      kind: "checkpointDiff",
      diff: { kind: "unavailable", request: payload.query, from: null, to: null, reason: "gone" },
    }),
  );
  link.reject("checkpoint.diff", { kind: "unsupported" });
  expect(await rejection(session.changes({ kind: "workingTree" }))).toMatchObject({
    key: "err.workspace.change_not_found",
  });
  expect(link.callsOf("checkpoint.diff")[0]?.query).toEqual({
    threadId,
    directoryId: "dir-root",
    generation: "3",
    kind: "workingTree",
  } as never);
  expect(await rejection(session.changes({ kind: "workingTree" }))).toMatchObject({
    key: "err.proto.unavailable",
  });
  stop();
  session.close();
});

test("linked pull requests carry their detail, checks and watch state", async () => {
  const { link, session, stop, forge } = await opened({ links: [pullLink] });
  const [shown] = session.repo.get().pulls;
  expect(shown).toMatchObject({
    number: 128,
    repository: "acme/atlas",
    title: "Tighten the reconnect backoff",
    state: "open",
    draft: true,
    source: "task/one",
    target: "main",
    files: 3,
    added: 10,
    removed: 4,
    comments: 2,
    watching: false,
  });
  expect(shown?.checks).toEqual({
    list: [
      { id: "901", name: "901", url: null, state: "failed" },
      { id: "902", name: "902", url: null, state: "pending" },
      { id: "903", name: "903", url: null, state: "passed" },
      { id: "s1", name: "deploy", url: null, state: "failed" },
      { id: "w1", name: "gate", url: null, state: "waiting" },
    ],
    complete: false,
  });
  expect(link.callsOf("forge.pullChecks")[0]).toMatchObject({ headOid: head });

  link.answer("forge.watch", watchView(true));
  await session.watchPull(128, true);
  expect(session.repo.get().pulls[0]?.watching).toBe(true);
  link.answer("forge.stopWatch", watchView(false));
  await session.watchPull(128, false);
  expect(session.repo.get().pulls[0]?.watching).toBe(false);
  expect(await rejection(session.watchPull(7, true))).toMatchObject({
    key: "err.forge.notVisible",
  });

  let log: unknown = null;
  link.answer("forge.failedLog", () => result({ kind: "forgeFailedLog", log }));
  log = {
    kind: "logTail",
    accountId: "7",
    readAt: 1,
    pull,
    runId: "901",
    attempt: 1,
    name: "901",
    text: "test failed",
    lines: 1,
    omittedLines: false,
    omittedBytes: false,
  };
  expect(await session.checkLog(128, "901")).toBe("test failed");
  expect(link.callsOf("forge.failedLog")[0]).toMatchObject({ runId: "901" });
  log = { kind: "notFailed", runId: "903", attempt: null, name: "903" };
  expect(await rejection(session.checkLog(128, "903"))).toMatchObject({
    key: "err.forge.notVisible",
  });
  log = { kind: "logUnavailable", runId: "901", attempt: 1, name: "901", reason: "rateLimited" };
  expect(await rejection(session.checkLog(128, "901"))).toMatchObject({
    key: "err.forge.rateLimited",
  });

  link.answer("forge.unlinkPulls", links([]));
  forge.links = [];
  await session.unlinkPull(128);
  expect(session.repo.get().pulls).toEqual([]);
  expect(link.callsOf("forge.unlinkPulls")[0]).toMatchObject({
    selector: { kind: "keys", pulls: [pull] },
  });
  stop();
  session.close();
});

test("linking a pull request looks it up first and refuses bad locators", async () => {
  const { link, session, stop, forge } = await opened();
  expect(await rejection(session.linkPull("not a pull"))).toMatchObject({
    key: "err.forge.invalidLocator",
  });
  link.answer("forge.linkPulls", () => {
    forge.links = [pullLink];
    return links([pullLink]);
  });
  await session.linkPull("#128");
  expect(link.callsOf("forge.pull").at(0)).toMatchObject({
    locator: { kind: "number", number: 128 },
  });
  expect(link.callsOf("forge.linkPulls")).toEqual([{ threadId, pulls: [pull] } as never]);
  expect(session.repo.get().pulls.map((each) => each.number)).toEqual([128]);
  await session.linkPull("https://github.com/acme/atlas/pull/128");
  expect(link.callsOf("forge.linkPulls")).toHaveLength(1);

  forge.pull = result({
    kind: "forgePull",
    pull: { kind: "foreignLocator", reason: "repository" },
  });
  expect(await rejection(session.linkPull("https://github.com/x/y/pull/1"))).toMatchObject({
    key: "err.forge.foreignLocator",
  });
  forge.pull = result({
    kind: "forgePull",
    pull: { kind: "unavailable", reason: "notLoggedIn", message: "Log in" },
  });
  expect(await rejection(session.linkPull("12"))).toMatchObject({
    key: "err.forge.notLoggedIn",
  });
  stop();
  session.close();
});

function progress(push: unknown, pullRequest: unknown) {
  return {
    commandId: "publish-1",
    request: {
      threadId,
      projectId,
      worktreeId: tree,
      source: { repository, name: "task/one" },
      target: { repository, name: "main" },
      createBranch: false,
      commit: { paths: ["a.ts"], message: "Fix" },
      push: true,
      pullRequest: { title: "Fix", body: "" },
    },
    steps: {
      branch: { kind: "skipped", reason: "omitted" },
      commit: { kind: "issued", attemptId: "attempt-c" },
      push,
      pullRequest,
    },
  };
}

test("publishing sends the draft and follows the progress the thread reports", async () => {
  const { link, session, stop, forge } = await opened();
  link.git(detailed(worktreeTarget, { staged: 1 }));
  const draft = { paths: ["a.ts"], message: " Fix ", push: true, pull: { title: "Fix", body: "" } };
  expect(await rejection(session.publish({ ...draft, message: " " }))).toMatchObject({
    key: "err.proto.invalid_params",
    args: { path: "message" },
  });
  link.answer(
    "forge.publish",
    result({
      kind: "forgeOperation",
      operation: progress({ kind: "waiting" }, { kind: "waiting" }),
    }),
  );
  await session.publish(draft);
  expect(link.callsOf("forge.publish")[0]).toEqual({
    threadId,
    projectId,
    worktreeId: tree,
    source: { repository, name: "task/one" },
    target: { repository, name: "main" },
    createBranch: false,
    commit: { paths: ["a.ts"], message: "Fix" },
    push: true,
    pullRequest: { title: "Fix", body: "" },
  } as never);
  expect(session.repo.get().publishing).toEqual({
    id: "publish-1",
    pull: null,
    steps: {
      branch: { kind: "skipped", reason: "omitted" },
      commit: { kind: "running" },
      push: { kind: "waiting" },
      pull: { kind: "waiting" },
    },
  });
  expect(await rejection(session.publish(draft))).toMatchObject({ key: "err.forge.busy" });

  const proof = {
    step: "pullRequest",
    source: { repository, name: "task/one" },
    target: { repository, name: "main" },
    number: 128,
    marker: null,
    currentHead: head,
    verifiedMember: null,
    state: "open",
    publicationHead: head,
    origin: "created",
    evidence: "createReply",
  };
  const done = progress(
    {
      kind: "done",
      proof: {
        step: "push",
        branch: { repository, name: "task/one" },
        tip: head,
        origin: "pushed",
      },
    },
    { kind: "done", proof },
  );
  forge.links = [pullLink];
  await link.thread(v.parse(ThreadIdSchema, threadId)).install([
    {
      kind: "forge.progress",
      operation: {
        ...done,
        steps: {
          ...done.steps,
          commit: {
            kind: "done",
            proof: {
              step: "commit",
              branch: { repository, name: "task/one" },
              worktreeId: tree,
              parent: tip,
              tree: head,
              inBranchHistory: true,
              oid: head,
              paths: ["a.ts"],
              priorEdits: { kind: "unknown" },
            },
          },
        },
      },
    },
  ]);
  await settle();
  expect(session.repo.get().publishing).toMatchObject({
    pull: 128,
    steps: { push: { kind: "done" }, pull: { kind: "done" }, commit: { kind: "done" } },
  });
  expect(session.repo.get().pulls.map((each) => each.number)).toEqual([128]);
  stop();
  session.close();
});

test("publishing is refused where the thread cannot publish", async () => {
  const shared = await opened({ checkout: "root" });
  expect(
    await rejection(shared.session.publish({ paths: [], message: "", push: true, pull: null })),
  ).toMatchObject({ key: "err.forge.shared" });
  shared.stop();
  shared.session.close();

  const link = new LinkDouble();
  link.connect();
  link.answer(
    "project.repositorySource",
    result({
      kind: "repositorySource",
      source: {
        projectId,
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
  link.answer("forge.links", links([]));
  const facts = new Store<ThreadFacts | null>(treeFacts, (run) => run());
  const session = repoSession(link, threadId, facts);
  const stop = session.repo.subscribe(() => undefined);
  await link.thread(v.parse(ThreadIdSchema, threadId)).install([threadRow(1, "tree")]);
  await settle();
  expect(session.repo.get().forge).toEqual({ kind: "unavailable", reason: "noRemote" });
  expect(
    await rejection(session.publish({ paths: [], message: "", push: true, pull: null })),
  ).toMatchObject({ key: "err.forge.noRemote" });
  stop();
  session.close();
});

test("without facts the repository stays pending and nothing is watched", async () => {
  const link = new LinkDouble();
  link.connect();
  const facts = new Store<ThreadFacts | null>(null, (run) => run());
  const session = repoSession(link, threadId, facts);
  const stop = session.repo.subscribe(() => undefined);
  await link.thread(v.parse(ThreadIdSchema, threadId)).install([threadRow(1, "tree")]);
  await settle();
  expect(link.watchers).toBe(0);
  expect(session.repo.get().status).toEqual({ kind: "pending" });
  stop();
  session.close();
});

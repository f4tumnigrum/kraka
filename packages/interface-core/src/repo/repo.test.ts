import { expect, test } from "bun:test";
import {
  type PublishProgress,
  type RepoPull,
  type RepoState,
  branchChoices,
  changeTotals,
  checksVerdict,
  commitBarrier,
  draftProblem,
  emptyRepo,
  publishAction,
  publishDefaults,
  publishOutcome,
  remoteBarrier,
  repoSignal,
  shownPull,
  validBranchName,
} from "./repo";

function repo(fields: Partial<RepoState> = {}): RepoState {
  return {
    status: {
      kind: "ready",
      head: { kind: "branch", name: "task/one" },
      dirty: { files: 2, added: 10, removed: 3 },
      remote: null,
    },
    base: "main",
    owned: true,
    forge: { kind: "ready", repository: "acme/atlas", account: "robin" },
    pulls: [],
    publishing: null,
    ...fields,
  };
}

function pull(number: number, fields: Partial<RepoPull> = {}): RepoPull {
  return {
    number,
    repository: "acme/atlas",
    url: `https://example.test/pull/${String(number)}`,
    title: "A change",
    state: "open",
    draft: false,
    source: "task/one",
    target: "main",
    files: 1,
    added: 1,
    removed: 0,
    comments: 0,
    checks: null,
    watching: false,
    ...fields,
  };
}

const clean = { files: 0, added: 0, removed: 0 };

test("a dirty branch with no pull request offers commit, push and a pull request", () => {
  const choice = publishDefaults(repo());
  expect(choice).toEqual({ commit: true, push: true, pull: true });
  expect(publishAction(choice)).toBe("commitPushPull");
});

test("an open pull request leaves only commit and push", () => {
  const choice = publishDefaults(repo({ pulls: [pull(7)] }));
  expect(choice).toEqual({ commit: true, push: true, pull: false });
  expect(publishAction(choice)).toBe("commitPush");
  expect(publishDefaults(repo({ pulls: [pull(7, { state: "merged" })] })).pull).toBe(true);
});

test("a clean branch offers a push only while it has commits the remote lacks", () => {
  const head = { kind: "branch", name: "task/one" } as const;
  const ahead = repo({
    status: {
      kind: "ready",
      head,
      dirty: clean,
      remote: { upstream: "origin/task/one", ahead: 2, behind: 0 },
    },
    pulls: [pull(7)],
  });
  expect(publishAction(publishDefaults(ahead))).toBe("push");
  const level = repo({
    status: {
      kind: "ready",
      head,
      dirty: clean,
      remote: { upstream: "origin/task/one", ahead: 0, behind: 0 },
    },
    pulls: [pull(7)],
  });
  expect(publishAction(publishDefaults(level))).toBeNull();
});

test("without a usable host only the commit remains", () => {
  const state = repo({ forge: { kind: "unavailable", reason: "notLoggedIn" } });
  expect(remoteBarrier(state)).toBe("notLoggedIn");
  expect(commitBarrier(state)).toBeNull();
  expect(publishAction(publishDefaults(state))).toBe("commit");
});

test("a thread that shares the main checkout cannot publish from here", () => {
  const state = repo({ owned: false });
  expect(commitBarrier(state)).toBe("shared");
  expect(publishAction(publishDefaults(state))).toBeNull();
  expect(commitBarrier(emptyRepo)).toBe("pending");
  expect(commitBarrier(repo({ status: { kind: "none" } }))).toBe("none");
  expect(
    commitBarrier(
      repo({
        status: {
          kind: "ready",
          head: { kind: "detached", tip: "abc" },
          dirty: clean,
          remote: null,
        },
      }),
    ),
  ).toBe("detached");
});

test("no pull request is offered from the base branch itself", () => {
  const state = repo({
    status: { kind: "ready", head: { kind: "branch", name: "main" }, dirty: clean, remote: null },
  });
  expect(publishDefaults(state)).toEqual({ commit: false, push: true, pull: false });
});

test("a draft names what it still needs", () => {
  const all = { commit: true, push: true, pull: true };
  const draft = { paths: ["a.ts"], message: "Fix", push: true, pull: { title: "Fix", body: "" } };
  expect(draftProblem(all, draft)).toBeNull();
  expect(draftProblem(all, { ...draft, paths: [] })).toBe("paths");
  expect(draftProblem(all, { ...draft, message: "  " })).toBe("message");
  expect(draftProblem(all, { ...draft, pull: { title: " ", body: "" } })).toBe("title");
  expect(draftProblem({ ...all, commit: false }, { ...draft, paths: [], message: "" })).toBeNull();
});

test("a publication is running until every step is done or skipped, and failed once one fails", () => {
  const progress = (steps: Partial<PublishProgress["steps"]>): PublishProgress => ({
    id: "p",
    pull: null,
    steps: {
      branch: { kind: "skipped", reason: "omitted" },
      commit: { kind: "done" },
      push: { kind: "running" },
      pull: { kind: "waiting" },
      ...steps,
    },
  });
  expect(publishOutcome(progress({}))).toBe("running");
  expect(publishOutcome(progress({ push: { kind: "done" }, pull: { kind: "done" } }))).toBe("done");
  expect(publishOutcome(progress({ push: { kind: "failed", reason: "rejected" } }))).toBe("failed");
});

test("checks report their worst state first", () => {
  const check = (id: string, state: "failed" | "pending" | "waiting" | "passed" | "other") => ({
    id,
    name: id,
    url: null,
    state,
  });
  expect(checksVerdict(null)).toBeNull();
  expect(checksVerdict({ list: [], complete: true })).toBeNull();
  expect(
    checksVerdict({ list: [check("a", "passed"), check("b", "pending")], complete: true }),
  ).toBe("pending");
  expect(
    checksVerdict({ list: [check("a", "failed"), check("b", "pending")], complete: true }),
  ).toBe("failed");
  expect(checksVerdict({ list: [check("a", "passed")], complete: true })).toBe("passed");
});

test("the shown pull request is the open one, else the latest", () => {
  expect(shownPull([])).toBeNull();
  expect(
    shownPull([pull(1, { state: "merged" }), pull(2), pull(3, { state: "closed" })])?.number,
  ).toBe(2);
  expect(shownPull([pull(1, { state: "merged" }), pull(3, { state: "closed" })])?.number).toBe(3);
});

test("branch names follow the rules git enforces", () => {
  for (const name of ["main", "task/fix-login", "release-1.2", "feat/a_b"]) {
    expect(validBranchName(name)).toBe(true);
  }
  for (const name of [
    "",
    "-x",
    "a b",
    "a..b",
    "a//b",
    "a/",
    ".a",
    "a/.b",
    "a~1",
    "a:b",
    "x.lock",
    "a@{1}",
  ]) {
    expect(validBranchName(name)).toBe(false);
  }
});

test("branch choices put the current branch first and offer to create an unused valid name", () => {
  const branches = [
    { name: "main", upstream: "origin/main", checkout: "/repo" },
    { name: "task/two", upstream: null, checkout: null },
    { name: "fix/task", upstream: null, checkout: null },
  ];
  expect(branchChoices(branches, "", "task/two").listed.map((branch) => branch.name)).toEqual([
    "task/two",
    "fix/task",
    "main",
  ]);
  const found = branchChoices(branches, "task", "main");
  expect(found.listed.map((branch) => branch.name)).toEqual(["task/two", "fix/task"]);
  expect(found.create).toBe("task");
  expect(branchChoices(branches, "main", "main").create).toBeNull();
  expect(branchChoices(branches, "bad name", "main").create).toBeNull();
});

test("change totals add the lines of every file", () => {
  expect(
    changeTotals([
      { added: 3, removed: 1 },
      { added: 2, removed: 5 },
    ]),
  ).toEqual({ added: 5, removed: 6 });
});

test("the repository signal names the one thing that matters most right now", () => {
  const head = { kind: "branch", name: "task/one" } as const;
  const level = { upstream: "origin/task/one", ahead: 0, behind: 0 };
  const check = (state: "failed" | "pending" | "passed") => ({
    list: [{ id: "a", name: "a", url: null, state }],
    complete: true,
  });
  const steps = {
    branch: { kind: "skipped", reason: "omitted" },
    commit: { kind: "done" },
    push: { kind: "running" },
    pull: { kind: "waiting" },
  } as const;
  expect(repoSignal(emptyRepo)).toEqual({ kind: "idle" });
  expect(repoSignal(repo({ publishing: { id: "p", pull: null, steps } }))).toEqual({
    kind: "publishing",
  });
  expect(
    repoSignal(
      repo({
        publishing: {
          id: "p",
          pull: null,
          steps: { ...steps, push: { kind: "failed", reason: "no" } },
        },
      }),
    ),
  ).toEqual({ kind: "publishFailed" });
  expect(repoSignal(repo({ pulls: [pull(7, { checks: check("failed") })] }))).toEqual({
    kind: "checks",
    pull: 7,
    verdict: "failed",
  });
  expect(repoSignal(repo({ pulls: [pull(7, { checks: check("pending") })] }))).toEqual({
    kind: "act",
    action: "commitPush",
  });
  expect(repoSignal(repo({ owned: false }))).toEqual({ kind: "dirty", files: 2 });
  const clean = { kind: "ready", head, dirty: clean0(), remote: level } as const;
  expect(
    repoSignal(repo({ status: clean, pulls: [pull(7, { checks: check("pending") })] })),
  ).toEqual({ kind: "checks", pull: 7, verdict: "pending" });
  expect(
    repoSignal(repo({ status: { ...clean, remote: { ...level, behind: 3 } }, pulls: [pull(7)] })),
  ).toEqual({ kind: "behind", commits: 3 });
  expect(
    repoSignal(repo({ status: clean, pulls: [pull(7, { checks: check("passed") })] })),
  ).toEqual({ kind: "pull", pull: 7, state: "open" });
  expect(
    repoSignal(
      repo({
        status: { ...clean, remote: { ...level, ahead: 1 } },
        pulls: [pull(7, { state: "merged" })],
      }),
    ),
  ).toEqual({ kind: "act", action: "pushPull" });
  expect(
    repoSignal(repo({ status: clean, owned: false, pulls: [pull(7, { state: "merged" })] })),
  ).toEqual({ kind: "pull", pull: 7, state: "merged" });
  expect(repoSignal(repo({ status: clean, owned: false }))).toEqual({ kind: "idle" });
});

function clean0() {
  return { files: 0, added: 0, removed: 0 };
}

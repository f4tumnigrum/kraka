import { expect, test } from "bun:test";
import {
  type ListRow,
  type MessageKey,
  type PublishDraft,
  Refusal,
  type RepoState,
  type ThreadStart,
  inputOf,
  publishOutcome,
  publishSteps,
  sayIn,
} from "@kraka/interface-core";
import type { Timers } from "../src/dev/sample-thread";
import { sampleWork } from "../src/dev/sample-world";
import type { ThreadSession } from "../src/platform/contract";

const now = Date.UTC(2026, 10, 20, 12);
const say = sayIn("en");

function clockwork() {
  const waiting = new Map<number, { readonly at: number; readonly run: () => void }>();
  let time = 0;
  let serial = 0;
  const timers: Timers = {
    set: (run, ms) => {
      serial += 1;
      waiting.set(serial, { at: time + ms, run });
      return serial;
    },
    clear: (handle) => {
      waiting.delete(handle as number);
    },
  };
  const step = (): boolean => {
    let next: number | null = null;
    for (const [id, entry] of waiting) {
      if (next === null || entry.at < (waiting.get(next)?.at ?? 0)) {
        next = id;
      }
    }
    const entry = next === null ? undefined : waiting.get(next);
    if (next === null || entry === undefined) {
      return false;
    }
    waiting.delete(next);
    time = entry.at;
    entry.run();
    return true;
  };
  const flush = (): void => {
    for (let turn = 0; turn < 500_000 && step(); turn += 1) {}
  };
  return { timers, step, flush };
}

function world() {
  const clock = clockwork();
  const { work, threads } = sampleWork({ language: "en", now, timers: clock.timers, pace: 1 });
  const row = (threadId: string): ListRow => {
    const found = threads.state.get().rows.find((held) => held.summary.threadId === threadId);
    if (found === undefined) {
      throw new Error(`no row for ${threadId}`);
    }
    return found;
  };
  const titled = (key: MessageKey): string => {
    const found = threads.state.get().rows.find((held) => held.summary.title === say(key));
    if (found === undefined) {
      throw new Error(`no thread titled ${key}`);
    }
    return found.summary.threadId;
  };
  const project = (name: string): string => {
    const found = work.catalog.get().projects.find((held) => held.name === name);
    if (found === undefined) {
      throw new Error(`no project named ${name}`);
    }
    return found.id;
  };
  const after = async <T>(promise: Promise<T>): Promise<T> => {
    clock.flush();
    return promise;
  };
  const start = async (
    name: string,
    checkout: ThreadStart["checkout"],
    base: string | null = null,
  ): Promise<string> => {
    const codex = work.catalog.get().executors.find((held) => held.family === "codex");
    const id = await work.startThread({
      projectId: project(name),
      checkout,
      base,
      executor: { instanceId: codex?.id ?? "", model: null },
      mode: "edits",
      input: inputOf("Write the changelog"),
    });
    clock.flush();
    return id;
  };
  const open = (key: MessageKey): ThreadSession => work.openThread(titled(key));
  return { work, threads, row, titled, project, after, start, open, ...clock };
}

type Sample = ReturnType<typeof world>;

async function refusal(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof Refusal) {
      return error.key;
    }
    throw error;
  }
  throw new Error("expected a refusal");
}

function ready(state: RepoState): Extract<RepoState["status"], { readonly kind: "ready" }> {
  if (state.status.kind !== "ready") {
    throw new Error(`status is ${state.status.kind}`);
  }
  return state.status;
}

function steps(session: ThreadSession): readonly string[] {
  const progress = session.repo.get().publishing;
  return publishSteps.map((step) => {
    const state = progress?.steps[step];
    return state?.kind === "skipped" ? state.reason : (state?.kind ?? "none");
  });
}

function outcome(session: ThreadSession): string | null {
  const progress = session.repo.get().publishing;
  return progress === null ? null : publishOutcome(progress);
}

async function edit(sample: Sample, session: ThreadSession): Promise<void> {
  const before = ready(session.repo.get()).dirty.files;
  for (let turn = 0; turn < 5 && ready(session.repo.get()).dirty.files === before; turn += 1) {
    await session.send(inputOf("Carry on"));
    sample.flush();
  }
  expect(ready(session.repo.get()).dirty.files).toBeGreaterThan(before);
}

const commit = (paths: readonly string[], message = "Save the work"): PublishDraft => ({
  paths,
  message,
  push: false,
  pull: null,
});
const push: PublishDraft = { paths: [], message: "", push: true, pull: null };
const request = (title: string, pushing = false): PublishDraft => ({
  paths: [],
  message: "",
  push: pushing,
  pull: { title, body: "" },
});

const atlas = { kind: "ready", repository: "northwind/atlas", account: "sample-user" } as const;

test("a thread reports the directory it works in", async () => {
  const sample = world();
  const own = sample.open("say.sample.migrate_the_settings_store");
  expect(own.repo.get()).toMatchObject({
    status: {
      kind: "ready",
      head: { kind: "branch", name: "kraka/settings-store" },
      remote: null,
    },
    base: "main",
    owned: true,
    forge: atlas,
    pulls: [],
    publishing: null,
  });
  expect(ready(own.repo.get()).dirty.files).toBeGreaterThan(0);
  expect(own.repo.get()).toBe(own.repo.get());
  expect(sample.open("say.sample.migrate_the_settings_store").repo).toBe(own.repo);
  const shared = sample.open("say.sample.design_the_conversation_sidebar");
  expect(shared.repo.get()).toEqual({
    status: {
      kind: "ready",
      head: { kind: "branch", name: "main" },
      dirty: { files: 0, added: 0, removed: 0 },
      remote: { upstream: "origin/main", ahead: 0, behind: 3 },
    },
    base: null,
    owned: false,
    forge: atlas,
    pulls: [],
    publishing: null,
  });
  const harbor = sample.open("say.sample.add_rate_limiting_to_the_gateway").repo.get();
  expect(harbor.forge).toEqual({ kind: "unavailable", reason: "notLoggedIn" });
  expect(ready(harbor).remote).toEqual({ upstream: "origin/main", ahead: 0, behind: 0 });
  for (const key of [
    "say.sample.summarize_the_week_s_notes",
    "say.sample.convert_these_pngs_to_webp",
  ] as const) {
    expect(sample.open(key).repo.get()).toEqual({
      status: { kind: "none" },
      base: null,
      owned: false,
      forge: { kind: "unavailable", reason: "rootUnavailable" },
      pulls: [],
      publishing: null,
    });
  }
  const tidepool = sample.work.openThread(await sample.start("tidepool", "current"));
  expect(tidepool.repo.get().forge).toEqual({ kind: "unavailable", reason: "noRemote" });
  expect(ready(tidepool.repo.get())).toMatchObject({ head: { name: "main" }, remote: null });
  for (const listed of sample.threads.state.get().rows) {
    const state = sample.work.openThread(listed.summary.threadId).repo.get();
    expect(state.status.kind).not.toBe("pending");
    expect(state.forge.kind).not.toBe("pending");
  }
});

test("a round that edits files adds to the uncommitted changes and a commit takes them away", async () => {
  const sample = world();
  const id = await sample.start("atlas", "new");
  const session = sample.work.openThread(id);
  let heard = 0;
  session.repo.subscribe(() => {
    heard += 1;
  });
  const before = session.repo.get();
  await edit(sample, session);
  await Promise.resolve();
  expect(heard).toBeGreaterThan(0);
  expect(session.repo.get()).not.toBe(before);
  const { dirty } = ready(session.repo.get());
  const tree = await sample.after(session.changes({ kind: "workingTree" }));
  expect(tree.truncated).toBe(false);
  expect(tree.files).toHaveLength(dirty.files);
  expect(tree.files.reduce((sum, file) => sum + file.added, 0)).toBe(dirty.added);
  expect(tree.files.reduce((sum, file) => sum + file.removed, 0)).toBe(dirty.removed);
  expect(tree.files.every((file) => file.patch.startsWith("@@"))).toBe(true);
  const [first] = tree.files;
  await session.publish(commit([first?.path ?? ""]));
  expect(ready(session.repo.get()).dirty.files).toBe(dirty.files);
  sample.flush();
  expect(ready(session.repo.get()).dirty.files).toBe(dirty.files - 1);
  expect(ready(session.repo.get()).remote).toBeNull();
  const left = await sample.after(session.changes({ kind: "workingTree" }));
  expect(left.files.map((file) => file.path)).not.toContain(first?.path ?? "");
  const whole = await sample.after(session.changes({ kind: "branch", base: "main" }));
  expect(whole.files).toEqual(tree.files);
  expect(sample.row(id).summary.branch).toBe("kraka/task-1");
});

test("changes read the working tree, the branch and one round", async () => {
  const sample = world();
  const session = sample.open("say.sample.migrate_the_settings_store");
  const tree = await sample.after(session.changes({ kind: "workingTree" }));
  const branch = await sample.after(session.changes({ kind: "branch", base: "main" }));
  expect(tree.files.length).toBeGreaterThan(0);
  expect(branch).toEqual(tree);
  const newest = new Map<string, string>();
  let rounds = 0;
  for (const round of session.state.get().rounds) {
    const one = await sample.after(session.changes({ kind: "round", roundId: round.id }));
    expect(one.truncated).toBe(false);
    expect(one.files).toHaveLength(round.changes?.files ?? 0);
    rounds += one.files.length > 0 ? 1 : 0;
    for (const file of one.files) {
      newest.set(file.path, file.patch);
    }
  }
  expect(rounds).toBeGreaterThan(0);
  expect(new Map(tree.files.map((file) => [file.path, file.patch]))).toEqual(newest);
  expect(await sample.after(session.changes({ kind: "round", roundId: "none" }))).toEqual({
    files: [],
    truncated: false,
  });
  expect(await refusal(session.changes({ kind: "branch", base: "nowhere" }))).toBe(
    "err.git.invalidRef",
  );
  const pushed = sample.open("say.sample.bump_dependencies");
  expect((await sample.after(pushed.changes({ kind: "workingTree" }))).files).toEqual([]);
  expect(
    (await sample.after(pushed.changes({ kind: "branch", base: "main" }))).files.length,
  ).toBeGreaterThan(0);
  const plain = sample.open("say.sample.convert_these_pngs_to_webp");
  expect(await refusal(plain.changes({ kind: "workingTree" }))).toBe(
    "err.git.repositoryUnavailable",
  );
  const [round] = plain.state.get().rounds;
  expect(
    (await sample.after(plain.changes({ kind: "round", roundId: round?.id ?? "" }))).truncated,
  ).toBe(false);
});

test("the branch list names the main checkout, the other branches and every worktree", async () => {
  const sample = world();
  const session = sample.open("say.sample.migrate_the_settings_store");
  const branches = await session.branches();
  expect(branches).toEqual([
    { name: "main", upstream: "origin/main", checkout: "/srv/example/atlas" },
    { name: "release/0.4", upstream: "origin/release/0.4", checkout: null },
    { name: "feature/offline-cache", upstream: "origin/feature/offline-cache", checkout: null },
    { name: "fix/cursor-drift", upstream: null, checkout: null },
    { name: "spike/wasm-parser", upstream: null, checkout: null },
    {
      name: "kraka/settings-store",
      upstream: null,
      checkout: "/srv/example/.kraka/worktrees/kraka-settings-store",
    },
    {
      name: "kraka/bump-dependencies-2026-12",
      upstream: "origin/kraka/bump-dependencies-2026-12",
      checkout: "/srv/example/.kraka/worktrees/kraka-bump-dependencies-2026-12",
    },
    {
      name: "release-notes",
      upstream: null,
      checkout: "/srv/example/.kraka/worktrees/release-notes",
    },
    {
      name: "kraka/build-stages",
      upstream: "origin/kraka/build-stages",
      checkout: "/srv/example/.kraka/worktrees/kraka-build-stages",
    },
  ]);
  expect(await sample.work.projectBranches(sample.project("atlas"))).toEqual({
    head: { kind: "branch", name: "main" },
    branches,
  });
  const harbor = await sample.work.projectBranches(sample.project("Harbor API"));
  expect(harbor.branches.map((branch) => [branch.name, branch.upstream, branch.checkout])).toEqual([
    ["main", "origin/main", "/srv/example/harbor"],
    ["develop", "origin/develop", null],
    ["feature/rate-limits", "origin/feature/rate-limits", null],
    ["fix/pool-timeouts", null, null],
    ["kraka/agent-token-tests", null, "/srv/example/.kraka/worktrees/kraka-agent-token-tests"],
    ["kraka/agent-burst-bench", null, "/srv/example/.kraka/worktrees/kraka-agent-burst-bench"],
    ["kraka/agent-tokio-bump", null, "/srv/example/.kraka/worktrees/kraka-agent-tokio-bump"],
  ]);
  const tidepool = await sample.work.projectBranches(sample.project("tidepool"));
  expect(tidepool.head).toEqual({ kind: "branch", name: "main" });
  expect(tidepool.branches).toHaveLength(4);
  expect(tidepool.branches.every((branch) => branch.upstream === null)).toBe(true);
  for (const name of ["field-notes", "scratch"]) {
    expect(await sample.work.projectBranches(sample.project(name))).toEqual({
      head: null,
      branches: [],
    });
  }
  expect(await refusal(sample.work.projectBranches("prj_none"))).toBe("err.project.not_active");
  expect(await refusal(sample.open("say.sample.summarize_the_week_s_notes").branches())).toBe(
    "err.git.repositoryUnavailable",
  );
});

test("creating a branch moves the worktree to it and the list row follows", async () => {
  const sample = world();
  const id = sample.titled("say.sample.migrate_the_settings_store");
  const session = sample.work.openThread(id);
  const dirty = ready(session.repo.get()).dirty;
  for (const name of ["", "two words", "a..b", "-lead", "ends.lock", " padded "]) {
    expect(await refusal(session.createBranch(name))).toBe("err.git.invalidRef");
  }
  expect(await refusal(session.createBranch("main"))).toBe("err.git.branchExists");
  expect(await refusal(session.createBranch("kraka/settings-store"))).toBe("err.git.branchExists");
  await session.createBranch("settings/v2");
  expect(ready(session.repo.get())).toEqual({
    kind: "ready",
    head: { kind: "branch", name: "settings/v2" },
    dirty,
    remote: null,
  });
  expect(sample.row(id).summary.branch).toBe("settings/v2");
  const branches = await session.branches();
  expect(branches.find((branch) => branch.name === "kraka/settings-store")?.checkout).toBeNull();
  expect(branches.find((branch) => branch.name === "settings/v2")).toEqual({
    name: "settings/v2",
    upstream: null,
    checkout: "/srv/example/.kraka/worktrees/kraka-settings-store",
  });
});

test("checking out and pulling in the shared checkout reach every thread of the project", async () => {
  const sample = world();
  const clean = sample.open("say.sample.design_the_conversation_sidebar");
  const other = sample.open("say.sample.why_is_the_cold_start_slow");
  const own = sample.open("say.sample.bump_dependencies");
  const apart = sample.open("say.sample.add_rate_limiting_to_the_gateway");
  let heard = 0;
  other.repo.subscribe(() => {
    heard += 1;
  });
  const dirty = ready(other.repo.get()).dirty;
  expect(dirty.files).toBeGreaterThan(0);
  expect(await refusal(other.pullBranch())).toBe("err.git.localChanges");
  expect(await refusal(other.checkoutBranch("release/0.4"))).toBe("err.git.localChanges");
  expect(await refusal(clean.checkoutBranch("nowhere"))).toBe("err.git.branchUnavailable");
  expect(await refusal(clean.checkoutBranch("kraka/settings-store"))).toBe(
    "err.git.branchUnavailable",
  );
  expect(await refusal(own.checkoutBranch("main"))).toBe("err.git.branchUnavailable");
  await clean.checkoutBranch("main");
  expect(heard).toBe(0);
  await clean.pullBranch();
  await Promise.resolve();
  expect(heard).toBe(1);
  expect(ready(clean.repo.get()).remote).toEqual({ upstream: "origin/main", ahead: 0, behind: 0 });
  expect(ready(other.repo.get()).remote).toEqual({ upstream: "origin/main", ahead: 0, behind: 0 });
  await clean.checkoutBranch("feature/offline-cache");
  const moved = {
    kind: "ready",
    head: { kind: "branch", name: "feature/offline-cache" },
    remote: { upstream: "origin/feature/offline-cache", ahead: 2, behind: 1 },
  } as const;
  expect(ready(clean.repo.get())).toMatchObject(moved);
  expect(ready(other.repo.get())).toEqual({ ...moved, dirty });
  expect(ready(own.repo.get()).head).toEqual({
    kind: "branch",
    name: "kraka/bump-dependencies-2026-12",
  });
  expect(ready(apart.repo.get()).head).toEqual({ kind: "branch", name: "main" });
  expect(await refusal(clean.pullBranch())).toBe("err.git.notFastForward");
  const listed = await sample.work.projectBranches(sample.project("atlas"));
  expect(listed.head).toEqual({ kind: "branch", name: "feature/offline-cache" });
  expect(listed.branches.find((branch) => branch.name === "main")?.checkout).toBeNull();
  expect(listed.branches.find((branch) => branch.name === "feature/offline-cache")?.checkout).toBe(
    "/srv/example/atlas",
  );
  await own.checkoutBranch("main");
  expect(ready(own.repo.get())).toMatchObject({
    head: { name: "main" },
    remote: { upstream: "origin/main", ahead: 0, behind: 0 },
  });
  expect(sample.row(sample.titled("say.sample.bump_dependencies")).summary.branch).toBe("main");
  await other.createBranch("fix/cold-start");
  expect(ready(clean.repo.get())).toMatchObject({ head: { name: "fix/cold-start" }, remote: null });
  expect(await refusal(clean.pullBranch())).toBe("err.git.upstreamUnavailable");
  expect(
    sample.row(sample.titled("say.sample.design_the_conversation_sidebar")).summary.branch,
  ).toBeNull();
  const later = sample.open("say.sample.fix_reconnect_after_sleep");
  expect(ready(later.repo.get()).head).toEqual({ kind: "branch", name: "fix/cold-start" });
});

test("a directory that is not a repository refuses every git and forge action", async () => {
  const sample = world();
  const session = sample.open("say.sample.summarize_the_week_s_notes");
  const refused = [
    session.changes({ kind: "workingTree" }),
    session.changes({ kind: "branch", base: "main" }),
    session.branches(),
    session.createBranch("topic"),
    session.checkoutBranch("main"),
    session.pullBranch(),
    session.publish(push),
    session.linkPull("131"),
    session.unlinkPull(131),
    session.watchPull(131, true),
    session.checkLog(131, "131-test"),
  ];
  for (const promise of refused) {
    expect(await refusal(promise)).toBe("err.git.repositoryUnavailable");
  }
  expect(session.repo.get().status).toEqual({ kind: "none" });
});

test("publishing refuses what it cannot start", async () => {
  const sample = world();
  const shared = sample.open("say.sample.design_the_conversation_sidebar");
  expect(await refusal(shared.publish(push))).toBe("err.forge.shared");
  const own = sample.open("say.sample.migrate_the_settings_store");
  expect(await refusal(own.publish(commit([])))).toBe("err.proto.invalid_params");
  expect(await refusal(own.publish(commit(["src/settings/migrate.ts"], "  ")))).toBe(
    "err.proto.invalid_params",
  );
  expect(await refusal(own.publish(request(" ", true)))).toBe("err.proto.invalid_params");
  expect(own.repo.get().publishing).toBeNull();
  await own.publish(push);
  expect(steps(own)).toEqual(["omitted", "omitted", "running", "waiting"]);
  expect(await refusal(own.publish(push))).toBe("err.forge.busy");
  sample.flush();
  expect(steps(own)).toEqual(["omitted", "omitted", "done", "omitted"]);
  const first = own.repo.get().publishing;
  await own.publish(push);
  expect(own.repo.get().publishing?.id).not.toBe(first?.id);
  const harbor = sample.work.openThread(await sample.start("Harbor API", "new"));
  expect(harbor.repo.get()).toMatchObject({ owned: true, base: "main" });
  expect(await refusal(harbor.publish(push))).toBe("err.forge.notLoggedIn");
  expect(await refusal(harbor.publish(request("Limit the gateway")))).toBe("err.forge.notLoggedIn");
  await harbor.publish(commit(["anything"]));
  expect(steps(harbor)).toEqual(["omitted", "noChanges", "omitted", "omitted"]);
  const tidepool = sample.work.openThread(await sample.start("tidepool", "new"));
  expect(await refusal(tidepool.publish(push))).toBe("err.forge.noRemote");
});

test("a publication commits, pushes and opens a pull request one step at a time", async () => {
  const sample = world();
  const id = sample.titled("say.sample.migrate_the_settings_store");
  const session = sample.work.openThread(id);
  const tree = await sample.after(session.changes({ kind: "workingTree" }));
  const totals = {
    files: tree.files.length,
    added: tree.files.reduce((sum, file) => sum + file.added, 0),
    removed: tree.files.reduce((sum, file) => sum + file.removed, 0),
  };
  let heard = 0;
  session.repo.subscribe(() => {
    heard += 1;
  });
  await session.publish({
    paths: tree.files.map((file) => file.path),
    message: "Migrate the settings store",
    push: true,
    pull: { title: "  Migrate the settings store  ", body: "Reads through the steps." },
  });
  expect(steps(session)).toEqual(["omitted", "running", "waiting", "waiting"]);
  expect(session.repo.get().publishing?.pull).toBeNull();
  expect(outcome(session)).toBe("running");
  expect(ready(session.repo.get()).dirty).toEqual(totals);
  expect(heard).toBe(1);
  expect(sample.step()).toBe(true);
  expect(steps(session)).toEqual(["omitted", "done", "running", "waiting"]);
  expect(ready(session.repo.get())).toMatchObject({
    dirty: { files: 0, added: 0, removed: 0 },
    remote: null,
  });
  sample.step();
  expect(steps(session)).toEqual(["omitted", "done", "done", "running"]);
  expect(ready(session.repo.get()).remote).toEqual({
    upstream: "origin/kraka/settings-store",
    ahead: 0,
    behind: 0,
  });
  expect(session.repo.get().pulls).toEqual([]);
  sample.step();
  expect(steps(session)).toEqual(["omitted", "done", "done", "done"]);
  const progress = session.repo.get().publishing;
  expect(progress?.pull).toBe(128);
  expect(outcome(session)).toBe("done");
  expect(session.repo.get().pulls).toEqual([
    {
      number: 128,
      repository: "northwind/atlas",
      url: "https://github.com/northwind/atlas/pull/128",
      title: "Migrate the settings store",
      state: "open",
      draft: false,
      source: "kraka/settings-store",
      target: "main",
      ...totals,
      comments: 0,
      checks: {
        list: ["build", "test", "lint"].map((name) => ({
          id: `128-${name}`,
          name,
          url: `https://github.com/northwind/atlas/pull/128/checks?check=${name}`,
          state: "pending",
        })),
        complete: true,
      },
      watching: false,
    },
  ]);
  const states = () => session.repo.get().pulls[0]?.checks?.list.map((check) => check.state);
  sample.step();
  expect(states()).toEqual(["passed", "pending", "pending"]);
  sample.step();
  expect(states()).toEqual(["passed", "passed", "pending"]);
  sample.step();
  expect(states()).toEqual(["passed", "passed", "passed"]);
  expect(sample.step()).toBe(false);
  await Promise.resolve();
  expect(heard).toBeGreaterThan(1);
  expect(session.repo.get().publishing).toBe(progress ?? null);
  expect(sample.row(id).summary.branch).toBe("kraka/settings-store");
  const branches = await session.branches();
  expect(branches.find((branch) => branch.name === "kraka/settings-store")?.upstream).toBe(
    "origin/kraka/settings-store",
  );
  await session.publish(request("Again"));
  sample.flush();
  expect(session.repo.get().publishing?.steps.pull).toEqual({
    kind: "failed",
    reason: "a pull request for kraka/settings-store already exists (#128)",
  });
  expect(session.repo.get().pulls).toHaveLength(1);
});

test("a commit of paths that are no longer changed is skipped, and later commits count ahead", async () => {
  const sample = world();
  const session = sample.open("say.sample.split_the_build_into_stages");
  const whole = await sample.after(session.changes({ kind: "branch", base: "main" }));
  expect(ready(session.repo.get()).dirty.files).toBe(0);
  await session.publish(commit(whole.files.map((file) => file.path)));
  expect(steps(session)).toEqual(["omitted", "noChanges", "omitted", "omitted"]);
  expect(outcome(session)).toBe("done");
  await edit(sample, session);
  const tree = await sample.after(session.changes({ kind: "workingTree" }));
  await session.publish(commit(tree.files.map((file) => file.path)));
  sample.flush();
  expect(ready(session.repo.get())).toMatchObject({
    dirty: { files: 0 },
    remote: { upstream: "origin/kraka/build-stages", ahead: 1, behind: 0 },
  });
  await session.publish(request("Stage the build, part two", true));
  sample.flush();
  expect(steps(session)).toEqual(["omitted", "omitted", "done", "done"]);
  expect(ready(session.repo.get()).remote).toMatchObject({ ahead: 0, behind: 0 });
  expect(session.repo.get().pulls.map((pull) => [pull.number, pull.state])).toEqual([
    [119, "merged"],
    [128, "open"],
  ]);
});

test("a push is rejected when the remote is ahead and a pull request needs a pushed branch", async () => {
  const sample = world();
  const notes = sample.open("say.sample.draft_the_release_notes");
  await notes.publish(request("Release notes for 0.4"));
  sample.flush();
  expect(steps(notes)).toEqual(["omitted", "omitted", "omitted", "failed"]);
  expect(notes.repo.get().publishing?.steps.pull).toEqual({
    kind: "failed",
    reason: "the branch has not been pushed",
  });
  expect(notes.repo.get().pulls).toEqual([]);
  await notes.publish(request("Release notes for 0.4", true));
  sample.flush();
  expect(steps(notes)).toEqual(["omitted", "omitted", "done", "done"]);
  expect(notes.repo.get().pulls.map((pull) => pull.source)).toEqual(["release-notes"]);
  const stages = sample.open("say.sample.split_the_build_into_stages");
  await stages.checkoutBranch("feature/offline-cache");
  await stages.publish(request("Offline cache", true));
  sample.flush();
  expect(stages.repo.get().publishing?.steps).toEqual({
    branch: { kind: "skipped", reason: "omitted" },
    commit: { kind: "skipped", reason: "omitted" },
    push: { kind: "failed", reason: "rejected (non-fast-forward)" },
    pull: { kind: "waiting" },
  });
  expect(ready(stages.repo.get()).remote).toMatchObject({ ahead: 2, behind: 1 });
});

test("seeds show a failed publication, an open pull request with a failed check and a merged one", async () => {
  const sample = world();
  const failed = sample.open("say.sample.draft_the_release_notes");
  const notes = failed.repo.get();
  expect(sample.row(sample.titled("say.sample.draft_the_release_notes")).summary.branch).toBe(
    "release-notes",
  );
  expect(notes).toMatchObject({
    status: { head: { name: "release-notes" }, dirty: { files: 0 }, remote: null },
    base: "main",
    owned: true,
    pulls: [],
    publishing: {
      steps: {
        branch: { kind: "skipped", reason: "omitted" },
        commit: { kind: "done" },
        push: { kind: "failed", reason: "remote rejected (protected branch hook declined)" },
        pull: { kind: "waiting" },
      },
      pull: null,
    },
  });
  expect(outcome(failed)).toBe("failed");
  const bump = sample.open("say.sample.bump_dependencies");
  const whole = await sample.after(bump.changes({ kind: "branch", base: "main" }));
  expect(bump.repo.get()).toMatchObject({
    status: {
      head: { name: "kraka/bump-dependencies-2026-12" },
      dirty: { files: 0 },
      remote: { upstream: "origin/kraka/bump-dependencies-2026-12", ahead: 0, behind: 0 },
    },
    owned: true,
    publishing: null,
    pulls: [
      {
        number: 131,
        repository: "northwind/atlas",
        url: "https://github.com/northwind/atlas/pull/131",
        title: say("say.sample.bump_dependencies"),
        state: "open",
        source: "kraka/bump-dependencies-2026-12",
        target: "main",
        files: whole.files.length,
        comments: 4,
        watching: true,
        checks: {
          complete: true,
          list: [
            { id: "131-build", name: "build", state: "passed" },
            { id: "131-test", name: "test", state: "failed" },
            { id: "131-lint", name: "lint", state: "passed" },
          ],
        },
      },
    ],
  });
  expect(whole.files.length).toBeGreaterThan(0);
  const merged = sample.open("say.sample.split_the_build_into_stages").repo.get();
  expect(merged.pulls).toHaveLength(1);
  expect(merged.pulls[0]).toMatchObject({ number: 119, state: "merged", watching: false });
  expect(merged.pulls[0]?.checks?.list.map((check) => check.state)).toEqual([
    "passed",
    "passed",
    "passed",
  ]);
  expect(ready(merged)).toMatchObject({ dirty: { files: 0 }, remote: { ahead: 0, behind: 0 } });
});

test("pull requests link by number or address, unlink, watch and show a check log", async () => {
  const sample = world();
  const session = sample.open("say.sample.migrate_the_settings_store");
  await session.linkPull("140");
  await session.linkPull(" #141 ");
  await session.linkPull("https://github.com/northwind/atlas/pull/142/files");
  expect(session.repo.get().pulls.map((pull) => pull.number)).toEqual([140, 141, 142]);
  const [first] = session.repo.get().pulls;
  expect(first).toMatchObject({
    number: 140,
    repository: "northwind/atlas",
    url: "https://github.com/northwind/atlas/pull/140",
    state: "open",
    draft: false,
    target: "main",
    watching: false,
    checks: { complete: true },
  });
  expect(first?.title).not.toBe("");
  expect(first?.files).toBeGreaterThan(0);
  expect(first?.checks?.list.map((check) => [check.name, check.state])).toEqual([
    ["build", "passed"],
    ["test", "passed"],
    ["lint", "passed"],
  ]);
  const linked = session.repo.get();
  await session.linkPull("#140");
  expect(session.repo.get()).toBe(linked);
  for (const locator of ["", "soon", "#0", "12a", "https://github.com/northwind/atlas/issues/9"]) {
    expect(await refusal(session.linkPull(locator))).toBe("err.forge.invalidLocator");
  }
  for (const locator of [
    "https://gitlab.com/northwind/atlas/pull/9",
    "https://github.com/northwind/harbor/pull/9",
  ]) {
    expect(await refusal(session.linkPull(locator))).toBe("err.forge.foreignLocator");
  }
  await session.watchPull(141, true);
  expect(session.repo.get().pulls.map((pull) => pull.watching)).toEqual([false, true, false]);
  await session.watchPull(141, false);
  expect(session.repo.get().pulls.map((pull) => pull.watching)).toEqual([false, false, false]);
  await session.unlinkPull(140);
  expect(session.repo.get().pulls.map((pull) => pull.number)).toEqual([141, 142]);
  expect(await refusal(session.unlinkPull(140))).toBe("err.forge.notVisible");
  expect(await refusal(session.watchPull(140, true))).toBe("err.forge.notVisible");
  expect(await refusal(session.checkLog(140, "140-test"))).toBe("err.forge.notVisible");
  expect(await refusal(session.checkLog(141, "141-deploy"))).toBe("err.forge.notVisible");
  const passed = await sample.after(session.checkLog(141, "141-test"));
  expect(passed.split("\n").length).toBeLessThan(4);
  const bump = sample.open("say.sample.bump_dependencies");
  const log = await sample.after(bump.checkLog(131, "131-test"));
  expect(log.split("\n").length).toBeGreaterThanOrEqual(12);
  expect(log.split("\n").length).toBeLessThanOrEqual(20);
  expect(log).toContain("FAILED");
  const harbor = sample.open("say.sample.add_rate_limiting_to_the_gateway");
  expect(await refusal(harbor.linkPull("12"))).toBe("err.forge.notLoggedIn");
  expect(await refusal(harbor.linkPull("soon"))).toBe("err.forge.invalidLocator");
  const shared = sample.open("say.sample.design_the_conversation_sidebar");
  await shared.linkPull("131");
  expect(shared.repo.get().pulls.map((pull) => pull.number)).toEqual([131]);
});

test("a published pull request takes a number no thread of the repository holds", async () => {
  const sample = world();
  const session = sample.open("say.sample.draft_the_release_notes");
  const other = sample.open("say.sample.migrate_the_settings_store");
  await other.linkPull("128");
  await other.linkPull("129");
  await session.publish(request("Release notes for 0.4", true));
  sample.flush();
  expect(session.repo.get().publishing?.pull).toBe(130);
  await session.unlinkPull(130);
  await session.publish(request("Release notes for 0.4"));
  sample.flush();
  expect(session.repo.get().publishing?.pull).toBe(132);
});

test("a thread started on a new worktree branches off the chosen base", async () => {
  const sample = world();
  const based = await sample.start("atlas", "new", "release/0.4");
  expect(sample.row(based).summary.branch).toBe("kraka/task-1");
  expect(sample.work.openThread(based).repo.get()).toMatchObject({
    status: { kind: "ready", head: { kind: "branch", name: "kraka/task-1" }, remote: null },
    base: "release/0.4",
    owned: true,
  });
  const plain = await sample.start("atlas", "new");
  expect(sample.work.openThread(plain).repo.get().base).toBe("main");
  const listed = await sample.work.projectBranches(sample.project("atlas"));
  expect(listed.branches.slice(-2)).toEqual([
    {
      name: "kraka/task-1",
      upstream: null,
      checkout: "/srv/example/.kraka/worktrees/kraka-task-1",
    },
    {
      name: "kraka/task-2",
      upstream: null,
      checkout: "/srv/example/.kraka/worktrees/kraka-task-2",
    },
  ]);
  await sample.work.openThread(plain).createBranch("kraka/task-3");
  const next = await sample.start("atlas", "new");
  expect(sample.row(next).summary.branch).toBe("kraka/task-4");
  expect(await refusal(sample.start("atlas", "new", "nowhere"))).toBe("err.git.invalidRef");
  const current = await sample.start("atlas", "current", "release/0.4");
  expect(sample.row(current).summary.branch).toBeNull();
  expect(sample.work.openThread(current).repo.get()).toMatchObject({
    status: { head: { name: "main" } },
    base: null,
    owned: false,
  });
  const notes = await sample.start("field-notes", "new");
  expect(sample.row(notes).summary.branch).toBeNull();
  expect(sample.work.openThread(notes).repo.get().status).toEqual({ kind: "none" });
  await sample.threads.remove(sample.row(based).summary);
  const left = await sample.work.projectBranches(sample.project("atlas"));
  expect(left.branches.find((branch) => branch.name === "kraka/task-1")).toEqual({
    name: "kraka/task-1",
    upstream: null,
    checkout: null,
  });
});

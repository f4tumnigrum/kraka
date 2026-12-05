import {
  type ChangeScope,
  type ChangeSet,
  type CheckState,
  type DiffFile,
  type ProjectBranches,
  type PublishDraft,
  type PublishProgress,
  type PublishStep,
  type PullCheck,
  Refusal,
  type RepoBranch,
  type RepoPull,
  type RepoState,
  type StepState,
  branchChoices,
  changeTotals,
  publishOutcome,
  publishSteps,
} from "@kraka/interface-core";
import { Store } from "../lib/store";
import type { ThreadSession } from "../platform/contract";

type Status = RepoState["status"];
type Remote = NonNullable<Extract<Status, { readonly kind: "ready" }>["remote"]>;
type Forge = Exclude<RepoState["forge"], { readonly kind: "pending" }>;

export type RepoSession = Pick<
  ThreadSession,
  | "repo"
  | "changes"
  | "branches"
  | "createBranch"
  | "checkoutBranch"
  | "pullBranch"
  | "publish"
  | "linkPull"
  | "unlinkPull"
  | "watchPull"
  | "checkLog"
>;

export interface RepoTimers {
  readonly set: (run: () => void, ms: number) => unknown;
}

export interface BranchSeed {
  readonly name: string;
  readonly remote: Pick<Remote, "ahead" | "behind"> | null;
}

export interface RepoProject {
  readonly root: string;
  readonly forge: Forge;
  readonly head: string;
  readonly branches: readonly BranchSeed[];
}

export interface PullSeed {
  readonly number: number;
  readonly state: RepoPull["state"];
  readonly checks: readonly (readonly [name: string, state: CheckState])[];
  readonly comments: number;
  readonly watching: boolean;
}

export interface RepoSeed {
  readonly committed?: boolean;
  readonly pushed?: boolean;
  readonly pulls?: readonly PullSeed[];
  readonly publishing?: PublishProgress["steps"];
}

export interface RepoThread {
  readonly id: string;
  readonly projectId: string;
  readonly title: string;
  readonly branch?: string;
  readonly base?: string;
  readonly repo?: RepoSeed;
}

export interface RepoHost {
  readonly timers: RepoTimers;
  readonly pace: number;
  readonly project: (projectId: string) => RepoProject | null;
  readonly threads: () => readonly RepoThread[];
  readonly rounds: (threadId: string) => ReadonlyMap<string, readonly DiffFile[]>;
  readonly round: (threadId: string, roundId: string) => readonly DiffFile[];
  readonly moved: (threadId: string, branch: string) => void;
}

export interface SampleRepos {
  readonly session: (threadId: string) => RepoSession;
  readonly touched: (threadId: string) => void;
  readonly removed: (threadId: string) => void;
  readonly branches: (projectId: string) => ProjectBranches;
}

export const unversioned: RepoState = {
  status: { kind: "none" },
  base: null,
  owned: false,
  forge: { kind: "unavailable", reason: "rootUnavailable" },
  pulls: [],
  publishing: null,
};

interface Site {
  readonly projectId: string;
  readonly root: string;
  readonly forge: Forge;
  readonly trunk: string;
  readonly branches: Map<string, Remote | null>;
  readonly worktrees: Map<string, string>;
  head: string;
  number: number;
}

interface Desk {
  readonly threadId: string;
  readonly site: Site | null;
  readonly owned: boolean;
  readonly base: string | null;
  readonly committed: Map<string, DiffFile>;
  readonly store: Store<RepoState>;
  head: string;
  pulls: readonly RepoPull[];
  publishing: PublishProgress | null;
  publications: number;
}

type Core = Omit<Desk, "store">;

const firstPull = 128;
const readDelay = 140;
const checkNames = ["build", "test", "lint"] as const;

const pullTitles = [
  "Tighten the reconnect backoff",
  "Keep fractional tokens when the bucket refills",
  "Read settings through the migration steps",
  "Trim the cold start by opening the store lazily",
  "Report retry budgets per endpoint",
  "Split the release workflow into stages",
] as const;

const failureLog = `Run cargo test --workspace --locked
   Compiling atlas-client v0.4.2 (/home/runner/work/atlas/atlas)
    Finished \`test\` profile [unoptimized + debuginfo] target(s) in 1m 42s
     Running tests/reconnect.rs (target/debug/deps/reconnect-5b1f0c2e9a7d4e10)

running 6 tests
test resumes_from_the_cursor ... ok
test backs_off_between_attempts ... FAILED
test gives_up_on_a_revoked_device ... ok
test wakes_after_sleep ... ok

---- backs_off_between_attempts stdout ----
thread 'backs_off_between_attempts' panicked at tests/reconnect.rs:71:5:
assertion \`left == right\` failed
  left: 250ms
 right: 500ms

test result: FAILED. 5 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.61s
error: test failed, to rerun pass \`--test reconnect\`
Error: Process completed with exit code 101.`;

const waiting: StepState = { kind: "waiting" };

function refuse(key: string, args: Readonly<Record<string, string | number>> = {}): Promise<never> {
  return Promise.reject(new Refusal(key, args));
}

function validName(name: string): boolean {
  return branchChoices([], name, null).create === name;
}

function tracking(branch: string, ahead = 0, behind = 0): Remote {
  return { upstream: `origin/${branch}`, ahead, behind };
}

function sameRemote(first: Remote | null, second: Remote | null): boolean {
  return (
    first === second ||
    (first !== null &&
      second !== null &&
      first.upstream === second.upstream &&
      first.ahead === second.ahead &&
      first.behind === second.behind)
  );
}

function checkOf(repository: string, pull: number, name: string, state: CheckState): PullCheck {
  return {
    id: `${String(pull)}-${name}`,
    name,
    url: `https://github.com/${repository}/pull/${String(pull)}/checks?check=${name}`,
    state,
  };
}

function locatorOf(
  locator: string,
): { readonly number: number; readonly place: string | null } | null {
  const text = locator.trim();
  const plain = /^#?(\d{1,9})$/.exec(text);
  const linked = /^https?:\/\/([^/\s]+\/[^/\s]+\/[^/\s]+)\/pull\/(\d{1,9})(?:[/?#]\S*)?$/.exec(
    text,
  );
  const number = Number(plain?.[1] ?? linked?.[2] ?? 0);
  return number > 0 ? { number, place: linked?.[1] ?? null } : null;
}

export function sampleRepos(host: RepoHost): SampleRepos {
  const beat = Math.max(1, Math.round(host.pace * 1.2));
  const sites = new Map<string, Site>();
  const desks = new Map<string, Desk>();
  const sessions = new Map<string, RepoSession>();

  const later = <T>(value: () => T): Promise<T> =>
    new Promise((done) => {
      host.timers.set(() => {
        done(value());
      }, readDelay);
    });

  const enroll = (site: Site): Site => {
    for (const thread of host.threads()) {
      const { branch } = thread;
      if (
        thread.projectId !== site.projectId ||
        branch === undefined ||
        site.worktrees.has(thread.id)
      ) {
        continue;
      }
      const parent = site.root.slice(0, Math.max(0, site.root.lastIndexOf("/")));
      site.worktrees.set(thread.id, `${parent}/.kraka/worktrees/${branch.replaceAll("/", "-")}`);
      if (!site.branches.has(branch)) {
        site.branches.set(branch, thread.repo?.pushed === true ? tracking(branch) : null);
      }
    }
    return site;
  };

  const siteOf = (projectId: string): Site | null => {
    const held = sites.get(projectId);
    if (held !== undefined) {
      return enroll(held);
    }
    const project = host.project(projectId);
    if (project === null) {
      return null;
    }
    const site: Site = {
      projectId,
      root: project.root,
      forge: project.forge,
      trunk: project.head,
      branches: new Map(
        project.branches.map((branch) => [
          branch.name,
          branch.remote === null
            ? null
            : tracking(branch.name, branch.remote.ahead, branch.remote.behind),
        ]),
      ),
      worktrees: new Map(),
      head: project.head,
      number: firstPull,
    };
    sites.set(projectId, site);
    return enroll(site);
  };

  const places = (site: Site): ReadonlyMap<string, string> => {
    const held = new Map([[site.head, site.root]]);
    for (const thread of host.threads()) {
      const path = site.worktrees.get(thread.id);
      if (
        thread.projectId === site.projectId &&
        thread.branch !== undefined &&
        path !== undefined
      ) {
        held.set(thread.branch, path);
      }
    }
    return held;
  };

  const listed = (site: Site): readonly RepoBranch[] => {
    const held = places(site);
    return [...site.branches].map(([name, remote]) => ({
      name,
      upstream: remote?.upstream ?? null,
      checkout: held.get(name) ?? null,
    }));
  };

  const changed = (desk: Core): readonly DiffFile[] => {
    const newest = new Map<string, DiffFile>();
    for (const files of host.rounds(desk.threadId).values()) {
      for (const file of files) {
        newest.set(file.path, file);
      }
    }
    return [...newest.values()].sort((first, second) => (first.path < second.path ? -1 : 1));
  };

  const uncommitted = (desk: Core): readonly DiffFile[] =>
    changed(desk).filter((file) => desk.committed.get(file.path) !== file);

  const headOf = (desk: Core): string =>
    desk.owned || desk.site === null ? desk.head : desk.site.head;

  const statusOf = (desk: Core, before: Status | null): Status => {
    const { site } = desk;
    if (site === null) {
      return before ?? unversioned.status;
    }
    const name = headOf(desk);
    const files = uncommitted(desk);
    const dirty = { files: files.length, ...changeTotals(files) };
    const remote = site.branches.get(name) ?? null;
    if (
      before?.kind === "ready" &&
      before.head.kind === "branch" &&
      before.head.name === name &&
      before.dirty.files === dirty.files &&
      before.dirty.added === dirty.added &&
      before.dirty.removed === dirty.removed &&
      sameRemote(before.remote, remote)
    ) {
      return before;
    }
    return { kind: "ready", head: { kind: "branch", name }, dirty, remote };
  };

  const refresh = (desk: Desk): void => {
    const before = desk.store.get();
    const status = statusOf(desk, before.status);
    if (
      status !== before.status ||
      desk.pulls !== before.pulls ||
      desk.publishing !== before.publishing
    ) {
      desk.store.set({ ...before, status, pulls: desk.pulls, publishing: desk.publishing });
    }
  };

  const refreshSite = (site: Site): void => {
    for (const desk of desks.values()) {
      if (desk.site === site) {
        refresh(desk);
      }
    }
  };

  const seededPulls = (desk: Core, thread: RepoThread): readonly RepoPull[] => {
    const { site } = desk;
    if (site === null || site.forge.kind !== "ready") {
      return [];
    }
    const { repository } = site.forge;
    const files = changed(desk);
    return (thread.repo?.pulls ?? []).map((seed) => ({
      number: seed.number,
      repository,
      url: `https://github.com/${repository}/pull/${String(seed.number)}`,
      title: thread.title,
      state: seed.state,
      draft: false,
      source: headOf(desk),
      target: desk.base ?? site.trunk,
      files: files.length,
      ...changeTotals(files),
      comments: seed.comments,
      checks: {
        list: seed.checks.map(([name, state]) => checkOf(repository, seed.number, name, state)),
        complete: true,
      },
      watching: seed.watching,
    }));
  };

  const deskOf = (threadId: string): Desk => {
    const held = desks.get(threadId);
    if (held !== undefined) {
      return held;
    }
    const thread = host.threads().find((known) => known.id === threadId);
    const site = thread === undefined ? null : siteOf(thread.projectId);
    const branch = site === null ? undefined : thread?.branch;
    const core: Core = {
      threadId,
      site,
      owned: branch !== undefined,
      base: site === null || branch === undefined ? null : (thread?.base ?? site.trunk),
      committed: new Map(),
      head: branch ?? "",
      pulls: [],
      publishing: null,
      publications: 0,
    };
    const facts = thread?.repo;
    if (facts?.committed === true) {
      for (const file of changed(core)) {
        core.committed.set(file.path, file);
      }
    }
    const pulls = thread === undefined ? [] : seededPulls(core, thread);
    const publishing =
      site === null || facts?.publishing === undefined
        ? null
        : { id: `${threadId}-pub0`, steps: facts.publishing, pull: null };
    const desk: Desk = {
      ...core,
      pulls,
      publishing,
      store: new Store<RepoState>(
        site === null
          ? unversioned
          : {
              status: statusOf(core, null),
              base: core.base,
              owned: core.owned,
              forge: site.forge,
              pulls,
              publishing,
            },
      ),
    };
    desks.set(threadId, desk);
    return desk;
  };

  const alive = (desk: Desk): boolean => desks.get(desk.threadId) === desk;

  const changes = (desk: Desk, scope: ChangeScope): Promise<ChangeSet> => {
    if (scope.kind === "round") {
      return later(() => ({
        files: host.round(desk.threadId, scope.roundId),
        truncated: false,
      }));
    }
    const { site } = desk;
    if (site === null) {
      return refuse("err.git.repositoryUnavailable");
    }
    if (scope.kind === "branch" && !enroll(site).branches.has(scope.base)) {
      return refuse("err.git.invalidRef");
    }
    return later(() => ({
      files: scope.kind === "branch" ? changed(desk) : uncommitted(desk),
      truncated: false,
    }));
  };

  const move = (desk: Desk, site: Site, name: string): void => {
    if (desk.owned) {
      desk.head = name;
      host.moved(desk.threadId, name);
    } else {
      site.head = name;
    }
    refreshSite(site);
  };

  const createBranch = (desk: Desk, name: string): Promise<void> => {
    const { site } = desk;
    if (site === null) {
      return refuse("err.git.repositoryUnavailable");
    }
    if (!validName(name)) {
      return refuse("err.git.invalidRef");
    }
    if (enroll(site).branches.has(name)) {
      return refuse("err.git.branchExists");
    }
    site.branches.set(name, null);
    move(desk, site, name);
    return Promise.resolve();
  };

  const checkoutBranch = (desk: Desk, name: string): Promise<void> => {
    const { site } = desk;
    if (site === null) {
      return refuse("err.git.repositoryUnavailable");
    }
    const here = headOf(desk);
    const taken = places(enroll(site)).has(name) && name !== here;
    if (!site.branches.has(name) || taken) {
      return refuse("err.git.branchUnavailable");
    }
    if (name === here) {
      return Promise.resolve();
    }
    if (uncommitted(desk).length > 0) {
      return refuse("err.git.localChanges");
    }
    move(desk, site, name);
    return Promise.resolve();
  };

  const pullBranch = (desk: Desk): Promise<void> => {
    const { site } = desk;
    if (site === null) {
      return refuse("err.git.repositoryUnavailable");
    }
    const name = headOf(desk);
    const remote = site.branches.get(name) ?? null;
    if (remote === null) {
      return refuse("err.git.upstreamUnavailable");
    }
    if (uncommitted(desk).length > 0) {
      return refuse("err.git.localChanges");
    }
    if (remote.ahead > 0 && remote.behind > 0) {
      return refuse("err.git.notFastForward");
    }
    site.branches.set(name, { ...remote, behind: 0 });
    refreshSite(site);
    return Promise.resolve();
  };

  const mark = (desk: Desk, step: PublishStep, state: StepState): void => {
    if (desk.publishing !== null) {
      desk.publishing = {
        ...desk.publishing,
        steps: { ...desk.publishing.steps, [step]: state },
      };
      refresh(desk);
    }
  };

  const setCheck = (desk: Desk, pull: number, checkId: string, state: CheckState): void => {
    if (!alive(desk)) {
      return;
    }
    desk.pulls = desk.pulls.map((held) =>
      held.number !== pull || held.checks === null
        ? held
        : {
            ...held,
            checks: {
              ...held.checks,
              list: held.checks.list.map((check) =>
                check.id === checkId ? { ...check, state } : check,
              ),
            },
          },
    );
    refresh(desk);
  };

  const pullNumbers = (site: Site): ReadonlySet<number> => {
    const used = new Set<number>();
    for (const thread of host.threads()) {
      if (thread.projectId === site.projectId) {
        for (const pull of thread.repo?.pulls ?? []) {
          used.add(pull.number);
        }
      }
    }
    for (const desk of desks.values()) {
      if (desk.site === site) {
        for (const pull of desk.pulls) {
          used.add(pull.number);
        }
      }
    }
    return used;
  };

  const openPullRequest = (desk: Desk, site: Site, title: string): string | null => {
    if (site.forge.kind !== "ready") {
      return site.forge.reason;
    }
    const { repository } = site.forge;
    const source = headOf(desk);
    if ((site.branches.get(source) ?? null) === null) {
      return "the branch has not been pushed";
    }
    const open = desk.pulls.find((pull) => pull.state === "open" && pull.source === source);
    if (open !== undefined) {
      return `a pull request for ${source} already exists (#${String(open.number)})`;
    }
    const used = pullNumbers(site);
    while (used.has(site.number)) {
      site.number += 1;
    }
    const number = site.number;
    site.number += 1;
    const files = changed(desk);
    const checks = checkNames.map((name) => checkOf(repository, number, name, "pending"));
    desk.pulls = [
      ...desk.pulls,
      {
        number,
        repository,
        url: `https://github.com/${repository}/pull/${String(number)}`,
        title,
        state: "open",
        draft: false,
        source,
        target: desk.base ?? site.trunk,
        files: files.length,
        ...changeTotals(files),
        comments: 0,
        checks: { list: checks, complete: true },
        watching: false,
      },
    ];
    if (desk.publishing !== null) {
      desk.publishing = { ...desk.publishing, pull: number };
    }
    checks.forEach((check, index) => {
      host.timers.set(
        () => {
          setCheck(desk, number, check.id, "passed");
        },
        beat * 2 * (index + 1),
      );
    });
    return null;
  };

  const skipOf = (
    desk: Desk,
    step: PublishStep,
    draft: PublishDraft,
  ): "omitted" | "noChanges" | null => {
    switch (step) {
      case "branch":
        return "omitted";
      case "commit": {
        if (draft.paths.length === 0) {
          return "omitted";
        }
        const dirty = new Set(uncommitted(desk).map((file) => file.path));
        return draft.paths.some((path) => dirty.has(path)) ? null : "noChanges";
      }
      case "push":
        return draft.push ? null : "omitted";
      case "pull":
        return draft.pull === null ? "omitted" : null;
    }
  };

  const perform = (
    desk: Desk,
    site: Site,
    step: PublishStep,
    draft: PublishDraft,
  ): string | null => {
    const name = headOf(desk);
    const remote = site.branches.get(name) ?? null;
    switch (step) {
      case "branch":
        return null;
      case "commit": {
        const wanted = new Set(draft.paths);
        for (const file of uncommitted(desk)) {
          if (wanted.has(file.path)) {
            desk.committed.set(file.path, file);
          }
        }
        if (remote !== null) {
          site.branches.set(name, { ...remote, ahead: remote.ahead + 1 });
        }
        return null;
      }
      case "push":
        if (remote !== null && remote.behind > 0) {
          return "rejected (non-fast-forward)";
        }
        site.branches.set(name, tracking(name));
        return null;
      case "pull":
        return openPullRequest(desk, site, draft.pull?.title.trim() ?? "");
    }
  };

  const proceed = (desk: Desk, site: Site, id: string, draft: PublishDraft, from: number): void => {
    for (const step of publishSteps.slice(from)) {
      const skipped = skipOf(desk, step, draft);
      if (skipped !== null) {
        mark(desk, step, { kind: "skipped", reason: skipped });
        continue;
      }
      mark(desk, step, { kind: "running" });
      host.timers.set(() => {
        if (!alive(desk) || desk.publishing?.id !== id) {
          return;
        }
        const failure = perform(desk, site, step, draft);
        mark(desk, step, failure === null ? { kind: "done" } : { kind: "failed", reason: failure });
        if (failure === null) {
          proceed(desk, site, id, draft, publishSteps.indexOf(step) + 1);
        }
      }, beat);
      return;
    }
  };

  const publish = (desk: Desk, draft: PublishDraft): Promise<void> => {
    const { site } = desk;
    if (site === null) {
      return refuse("err.git.repositoryUnavailable");
    }
    if (!desk.owned) {
      return refuse("err.forge.shared");
    }
    if (desk.publishing !== null && publishOutcome(desk.publishing) === "running") {
      return refuse("err.forge.busy");
    }
    const flaw =
      draft.paths.length > 0 && draft.message.trim() === ""
        ? "message"
        : draft.pull !== null && draft.pull.title.trim() === ""
          ? "pull.title"
          : draft.paths.length === 0 && !draft.push && draft.pull === null
            ? "paths"
            : null;
    if (flaw !== null) {
      return refuse("err.proto.invalid_params", { path: flaw });
    }
    if ((draft.push || draft.pull !== null) && site.forge.kind !== "ready") {
      return refuse(`err.forge.${site.forge.reason}`);
    }
    desk.publications += 1;
    const id = `${desk.threadId}-pub${String(desk.publications)}`;
    desk.publishing = {
      id,
      steps: { branch: waiting, commit: waiting, push: waiting, pull: waiting },
      pull: null,
    };
    proceed(desk, enroll(site), id, draft, 0);
    return Promise.resolve();
  };

  const linkPull = (desk: Desk, locator: string): Promise<void> => {
    const { site } = desk;
    if (site === null) {
      return refuse("err.git.repositoryUnavailable");
    }
    const found = locatorOf(locator);
    if (found === null) {
      return refuse("err.forge.invalidLocator");
    }
    if (site.forge.kind !== "ready") {
      return refuse(`err.forge.${site.forge.reason}`);
    }
    const { repository } = site.forge;
    if (found.place !== null && found.place !== `github.com/${repository}`) {
      return refuse("err.forge.foreignLocator");
    }
    const { number } = found;
    if (desk.pulls.some((pull) => pull.number === number)) {
      return Promise.resolve();
    }
    const title = pullTitles[number % pullTitles.length] ?? "";
    desk.pulls = [
      ...desk.pulls,
      {
        number,
        repository,
        url: `https://github.com/${repository}/pull/${String(number)}`,
        title,
        state: "open",
        draft: false,
        source: `kraka/${title.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-")}`,
        target: desk.base ?? site.trunk,
        files: 1 + (number % 7),
        added: 12 + ((number * 37) % 180),
        removed: (number * 13) % 60,
        comments: number % 5,
        checks: {
          list: checkNames.map((name) => checkOf(repository, number, name, "passed")),
          complete: true,
        },
        watching: false,
      },
    ];
    refresh(desk);
    return Promise.resolve();
  };

  const pullOf = (desk: Desk, number: number): RepoPull | undefined =>
    desk.site === null ? undefined : desk.pulls.find((pull) => pull.number === number);

  const unlinkPull = (desk: Desk, number: number): Promise<void> => {
    if (desk.site === null) {
      return refuse("err.git.repositoryUnavailable");
    }
    if (pullOf(desk, number) === undefined) {
      return refuse("err.forge.notVisible");
    }
    desk.pulls = desk.pulls.filter((pull) => pull.number !== number);
    refresh(desk);
    return Promise.resolve();
  };

  const watchPull = (desk: Desk, number: number, watching: boolean): Promise<void> => {
    if (desk.site === null) {
      return refuse("err.git.repositoryUnavailable");
    }
    const held = pullOf(desk, number);
    if (held === undefined) {
      return refuse("err.forge.notVisible");
    }
    if (held.watching !== watching) {
      desk.pulls = desk.pulls.map((pull) => (pull === held ? { ...pull, watching } : pull));
      refresh(desk);
    }
    return Promise.resolve();
  };

  const checkLog = (desk: Desk, number: number, checkId: string): Promise<string> => {
    if (desk.site === null) {
      return refuse("err.git.repositoryUnavailable");
    }
    const check = pullOf(desk, number)?.checks?.list.find((held) => held.id === checkId);
    if (check === undefined) {
      return refuse("err.forge.notVisible");
    }
    return later(() =>
      check.state === "failed"
        ? failureLog
        : `${check.name}: ${check.state}\nThis check has no failure log.`,
    );
  };

  return {
    session: (threadId) => {
      const held = sessions.get(threadId);
      if (held !== undefined) {
        return held;
      }
      const desk = deskOf(threadId);
      const session: RepoSession = {
        repo: desk.store,
        changes: (scope) => changes(desk, scope),
        branches: () =>
          desk.site === null
            ? refuse("err.git.repositoryUnavailable")
            : Promise.resolve(listed(enroll(desk.site))),
        createBranch: (name) => createBranch(desk, name),
        checkoutBranch: (name) => checkoutBranch(desk, name),
        pullBranch: () => pullBranch(desk),
        publish: (draft) => publish(desk, draft),
        linkPull: (locator) => linkPull(desk, locator),
        unlinkPull: (number) => unlinkPull(desk, number),
        watchPull: (number, watching) => watchPull(desk, number, watching),
        checkLog: (number, checkId) => checkLog(desk, number, checkId),
      };
      sessions.set(threadId, session);
      return session;
    },
    touched: (threadId) => {
      const desk = desks.get(threadId);
      if (desk !== undefined) {
        refresh(desk);
      }
    },
    removed: (threadId) => {
      desks.delete(threadId);
      sessions.delete(threadId);
    },
    branches: (projectId) => {
      const site = siteOf(projectId);
      return site === null
        ? { head: null, branches: [] }
        : { head: { kind: "branch", name: site.head }, branches: listed(site) };
    },
  };
}

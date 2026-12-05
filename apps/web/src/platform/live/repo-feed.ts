import {
  type ChangeScope,
  type ChangeSet,
  type PublishDraft,
  type PublishProgress,
  Refusal,
  type RepoBranch,
  type RepoPull,
  type RepoState,
  type RepoStatus,
  type ThreadFacts,
  branchChoices,
  emptyRepo,
  publishOutcome,
} from "@kraka/interface-core";
import {
  type DiffRequest,
  type DiffResult,
  type ForgeRepository,
  type GitStatus,
  type Thread,
  type ThreadId,
  ThreadIdSchema,
  type ThreadPullLink,
  ProjectIdSchema,
  canonicalJson,
} from "@kraka/protocol";
import * as v from "valibot";
import { Store } from "../../lib/store";
import type { Readable, ThreadSession } from "../contract";
import { type ThreadTarget, holdCheckout } from "./checkout-targets";
import type { EnvironmentLink, ThreadFeed } from "./link";
import { refusalOf, scopeProblem } from "./refusals";
import { type Answer, accepted, ask, refuse } from "./repo-ask";
import { baseOf, preparingOf, publicationsOf, roundDiffOf, threadRowOf } from "./repo-cache";
import {
  changeSetOf,
  forgeStateOf,
  publishProgressOf,
  pullChecksOf,
  pullLocatorOf,
  repoBranchesOf,
  repoPullOf,
  repoStatusOf,
  sameStatus,
  withDetail,
} from "./repo-projection";

export type RepoMember =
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
  | "checkLog";

export type RepoSession = Pick<ThreadSession, RepoMember> & { readonly close: () => void };

type Changed = Extract<DiffResult, { kind: "changed" }>;
type Forge = RepoState["forge"];

const diffPages = 4;
const pending: RepoStatus = { kind: "pending" };

interface Forged {
  readonly projectId: string;
  done: Promise<void>;
  repository: ForgeRepository | null;
  state: Forge;
}

function targetOf(thread: Thread): ThreadTarget | null {
  const binding = thread.directory;
  return binding === undefined
    ? null
    : {
        kind: "thread",
        threadId: thread.id,
        directoryId: binding.directoryId,
        generation: binding.generation,
      };
}

function localDiff(
  thread: Thread,
  scope: Exclude<ChangeScope, { kind: "round" }>,
): DiffRequest | null {
  const kind =
    scope.kind === "branch"
      ? ({ kind: "branch", baseRef: scope.base } as const)
      : ({ kind: "workingTree" } as const);
  if (thread.worktreeId !== null) {
    return { threadId: thread.id, worktreeId: thread.worktreeId, ...kind };
  }
  const binding = thread.directory;
  return binding?.kind === "projectRoot"
    ? {
        threadId: thread.id,
        directoryId: binding.directoryId,
        generation: binding.generation,
        ...kind,
      }
    : null;
}

export function repoSession(
  link: EnvironmentLink,
  threadId: string,
  facts: Readable<ThreadFacts | null>,
): RepoSession {
  const parsed = v.safeParse(ThreadIdSchema, threadId);
  const id: ThreadId | null = parsed.success ? parsed.output : null;
  const store = new Store<RepoState>(emptyRepo);
  let closed = false;
  let holds = 0;
  let observers = 0;
  let feed: ThreadFeed | null = null;
  let feedListeners: (() => void)[] = [];
  let factsListener: (() => void) | null = null;
  let watched: string | null = null;
  let stopWatch: (() => void) | null = null;
  let releaseCheckout: (() => void) | null = null;
  let status: RepoStatus = pending;
  let forged: Forged | null = null;
  let links: readonly ThreadPullLink[] | null = null;
  let pulls: readonly RepoPull[] = [];
  let pullsRead = 0;
  let publishId: string | null = null;
  let publishing: PublishProgress | null = null;
  let settledPublication: string | null = null;
  const waiters = new Set<() => void>();

  const cache = () => feed?.cache.get() ?? null;

  const thread = (): Thread | null => {
    const held = cache();
    return held === null ? null : threadRowOf(held, threadId);
  };

  const consistent = (row: Thread | null): Thread | null => {
    const known = facts.get();
    return row === null ||
      known === null ||
      known.projectId !== row.projectId ||
      known.worktreeId !== row.worktreeId
      ? null
      : row;
  };

  const shownStatus = (): RepoStatus => {
    const row = thread();
    const held = cache();
    if (facts.get() === null || row === null || held === null) {
      return pending;
    }
    if (consistent(row) === null) {
      return pending;
    }
    if (row.directory === undefined) {
      return preparingOf(held, threadId) ? pending : { kind: "none" };
    }
    return status;
  };

  const shownPublishing = (): PublishProgress | null => {
    const held = cache();
    if (held === null) {
      return publishing;
    }
    const all = publicationsOf(held, threadId).map(publishProgressOf);
    const tracked = publishId === null ? undefined : all.find((each) => each.id === publishId);
    const running = all.find((each) => publishOutcome(each) === "running");
    return tracked ?? running ?? publishing;
  };

  const publish = (): void => {
    if (closed) {
      return;
    }
    const known = facts.get();
    if (known === null) {
      store.set(emptyRepo);
      return;
    }
    const held = cache();
    const before = store.get();
    const nextStatus = shownStatus();
    const progress = shownPublishing();
    publishing = progress;
    const next: RepoState = {
      status: sameStatus(before.status, nextStatus) ? before.status : nextStatus,
      base: held === null ? before.base : baseOf(held, threadId),
      owned: known.worktreeId !== null,
      forge: forged?.projectId === known.projectId ? forged.state : { kind: "pending" },
      pulls,
      publishing: progress,
    };
    if (
      next.status !== before.status ||
      next.base !== before.base ||
      next.owned !== before.owned ||
      canonicalJson(next.forge) !== canonicalJson(before.forge) ||
      next.pulls !== before.pulls ||
      canonicalJson(next.publishing) !== canonicalJson(before.publishing)
    ) {
      store.set(next);
    }
    if (
      progress !== null &&
      progress.id === publishId &&
      settledPublication !== progress.id &&
      publishOutcome(progress) !== "running"
    ) {
      settledPublication = progress.id;
      if (observers > 0) {
        void readPulls();
      }
    }
  };

  const openFeed = (): void => {
    if (feed !== null || id === null) {
      return;
    }
    const opened = link.openThread(id);
    feed = opened;
    feedListeners = [opened.cache.subscribe(sync), opened.scope.subscribe(sync)];
  };

  const closeFeed = (): void => {
    for (const stop of feedListeners) {
      stop();
    }
    feedListeners = [];
    feed?.close();
    feed = null;
  };

  const hold = (): (() => void) => {
    holds += 1;
    openFeed();
    let released = false;
    return () => {
      if (released) {
        return;
      }
      released = true;
      holds -= 1;
      if (holds === 0) {
        closeFeed();
      }
    };
  };

  const watch = (target: ThreadTarget | null): void => {
    const key = target === null ? null : canonicalJson(target);
    if (key === watched) {
      return;
    }
    stopWatch?.();
    stopWatch = null;
    releaseCheckout?.();
    releaseCheckout = null;
    watched = key;
    status = pending;
    if (target === null) {
      return;
    }
    const row = thread();
    if (row?.worktreeId !== null && row?.worktreeId !== undefined) {
      releaseCheckout = holdCheckout(link, row.worktreeId, target);
    }
    stopWatch = link.watchGit(
      { target, granularity: "detailed" },
      (snapshot: GitStatus) => {
        if (watched !== key || canonicalJson(snapshot.target) !== key) {
          return;
        }
        status = repoStatusOf(snapshot, status);
        publish();
      },
      (receipt) => {
        if (watched !== key) {
          return;
        }
        status = {
          kind: "unavailable",
          problem: refusalOf(receipt)?.key ?? "err.proto.unavailable",
        };
        publish();
      },
    );
  };

  const loadForge = (projectId: string): Forged => {
    if (forged?.projectId === projectId) {
      return forged;
    }
    const entry: Forged = {
      projectId,
      repository: null,
      state: { kind: "pending" },
      done: Promise.resolve(),
    };
    forged = entry;
    const run = async (): Promise<void> => {
      const project = v.safeParse(ProjectIdSchema, projectId);
      if (!project.success) {
        entry.state = { kind: "unavailable", reason: "rootUnavailable" };
        return;
      }
      try {
        const found = await ask(
          link,
          "project.repositorySource",
          { projectId: project.output },
          "repositorySource",
        );
        const { source } = found;
        if (source.status.kind === "unavailable") {
          entry.state = forgeStateOf(source, null);
          return;
        }
        entry.repository = source.status.repository;
        const account = await ask(
          link,
          "forge.account",
          { host: source.status.repository.host },
          "forgeAccount",
        );
        entry.state = forgeStateOf(source, account.account);
      } catch {
        entry.state = { kind: "unavailable", reason: "unexpectedResponse" };
      }
    };
    entry.done = run().then(() => {
      if (forged === entry) {
        publish();
      }
    });
    return entry;
  };

  const readLinks = async (): Promise<readonly ThreadPullLink[]> => {
    if (id === null) {
      throw new Refusal("local.client.scope_removed");
    }
    const found = await ask(link, "forge.links", { threadId: id }, "forgeLinks");
    const sorted = [...found.links.links].sort(
      (first, second) => first.stackPosition - second.stackPosition,
    );
    links = sorted;
    return sorted;
  };

  const patchPull = (read: number, number: number, change: (pull: RepoPull) => RepoPull) => {
    if (read !== pullsRead || closed) {
      return;
    }
    pulls = pulls.map((pull) => (pull.number === number ? change(pull) : pull));
    publish();
  };

  const enrich = async (read: number, held: ThreadPullLink): Promise<void> => {
    const number = held.pull.number;
    const lookup = ask(
      link,
      "forge.pull",
      { projectId: held.projectId, locator: { kind: "url", url: held.url } },
      "forgePull",
    ).then(async (found) => {
      if (found.pull.kind !== "found") {
        return;
      }
      const { detail } = found.pull;
      patchPull(read, number, (pull) => withDetail(pull, detail));
      const checks = await ask(
        link,
        "forge.pullChecks",
        { projectId: held.projectId, pull: held.pull, headOid: detail.headOid },
        "forgePullChecks",
      );
      const shown = pullChecksOf(checks.checks);
      if (shown !== null) {
        patchPull(read, number, (pull) => ({ ...pull, checks: shown }));
      }
    });
    const watching = ask(
      link,
      "forge.watchStatus",
      { threadId: held.threadId, pull: held.pull },
      "forgeWatch",
    ).then((found) => {
      patchPull(read, number, (pull) => ({
        ...pull,
        watching: found.view.state.kind === "active",
      }));
    });
    await Promise.allSettled([lookup, watching]);
  };

  const readPulls = async (): Promise<void> => {
    pullsRead += 1;
    const read = pullsRead;
    try {
      const found = await readLinks();
      if (read !== pullsRead || closed) {
        return;
      }
      const before = new Map(pulls.map((pull) => [pull.number, pull]));
      pulls = found.map((held) => repoPullOf(held, before.get(held.pull.number) ?? null));
      publish();
      await Promise.allSettled(found.map((held) => enrich(read, held)));
    } catch {
      return;
    }
  };

  function sync(): void {
    if (closed) {
      return;
    }
    const row = consistent(thread());
    watch(observers > 0 && row !== null ? targetOf(row) : null);
    const known = facts.get();
    if (observers > 0 && known !== null && forged?.projectId !== known.projectId) {
      loadForge(known.projectId);
    }
    publish();
  }

  let releaseObserved: (() => void) | null = null;

  const start = (): void => {
    releaseObserved = hold();
    factsListener = facts.subscribe(sync);
    sync();
    void readPulls();
  };

  const stop = (): void => {
    factsListener?.();
    factsListener = null;
    watch(null);
    releaseObserved?.();
    releaseObserved = null;
  };

  const repo: Readable<RepoState> = {
    get: store.get,
    subscribe: (listener) => {
      const off = store.subscribe(listener);
      if (closed) {
        return off;
      }
      observers += 1;
      if (observers === 1) {
        start();
      }
      let done = false;
      return () => {
        off();
        if (done) {
          return;
        }
        done = true;
        observers -= 1;
        if (observers === 0 && !closed) {
          stop();
        }
      };
    },
  };

  const settledThread = async (): Promise<Thread> => {
    const release = hold();
    try {
      return await new Promise<Thread>((resolve, reject) => {
        const current = feed;
        if (current === null) {
          reject(new Refusal("local.client.scope_removed"));
          return;
        }
        const stops: (() => void)[] = [];
        const abandon = (): void => {
          finish();
          reject(new Refusal("local.client.scope_removed"));
        };
        const finish = (): void => {
          waiters.delete(abandon);
          for (const off of stops) {
            off();
          }
        };
        waiters.add(abandon);
        const check = (): void => {
          const row = threadRowOf(current.cache.get(), threadId);
          if (row !== null) {
            finish();
            resolve(row);
            return;
          }
          const scope = current.scope.get();
          if (scope.phase === "refused" || scope.phase === "stale") {
            finish();
            reject(new Refusal(scopeProblem(scope.problem) ?? "local.client.offline"));
          }
        };
        stops.push(current.cache.subscribe(check), current.scope.subscribe(check));
        check();
      });
    } finally {
      release();
    }
  };

  const checkoutTarget = async (): Promise<ThreadTarget> => {
    const target = targetOf(await settledThread());
    if (target === null) {
      throw new Refusal("err.git.repositoryUnavailable");
    }
    return target;
  };

  const reread = async (target: ThreadTarget): Promise<void> => {
    if (watched !== canonicalJson(target)) {
      return;
    }
    try {
      const found = await ask(
        link,
        "git.readStatus",
        { target, granularity: "detailed" },
        "gitStatus",
      );
      if (watched === canonicalJson(found.snapshot.target)) {
        status = repoStatusOf(found.snapshot, status);
        publish();
      }
    } catch {
      return;
    }
  };

  const guarded = <A extends unknown[], T>(run: (...args: A) => Promise<T>) => {
    return (...args: A): Promise<T> => {
      return closed ? refuse("local.client.scope_removed") : run(...args);
    };
  };

  const branches = async (): Promise<readonly RepoBranch[]> => {
    const target = await checkoutTarget();
    const found = await ask(link, "git.listBranches", { target }, "branchesListed");
    return repoBranchesOf(found.locations.branches);
  };

  const createBranch = async (name: string): Promise<void> => {
    if (branchChoices([], name, null).create !== name) {
      throw new Refusal("err.git.invalidRef");
    }
    const target = await checkoutTarget();
    await ask(link, "git.createBranch", { target, name, switchTo: true }, "branchCreated");
    await reread(target);
  };

  const currentHead = (): string | null =>
    status.kind === "ready" && status.head.kind === "branch" ? status.head.name : null;

  const checkoutBranch = async (name: string): Promise<void> => {
    const target = await checkoutTarget();
    if (watched === canonicalJson(target) && currentHead() === name) {
      return;
    }
    await ask(link, "git.checkoutBranch", { target, name }, "branchCheckedOut");
    await reread(target);
  };

  const pullBranch = async (): Promise<void> => {
    const target = await checkoutTarget();
    await ask(link, "git.pullFastForward", { target }, "fastForwardPulled");
    await reread(target);
  };

  const readDiff = async (query: DiffRequest): Promise<ChangeSet> => {
    const pages: Changed[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < diffPages; page += 1) {
      const found: Answer<"checkpointDiff"> = await ask(
        link,
        "checkpoint.diff",
        { query, cursor },
        "checkpointDiff",
      );
      const diff: DiffResult = found.diff;
      if (diff.kind === "unavailable") {
        throw new Refusal(
          diff.reason === "invalidated"
            ? "err.generic.retryable"
            : "err.workspace.change_not_found",
        );
      }
      if (diff.kind === "empty") {
        return changeSetOf(pages, false);
      }
      pages.push(diff);
      cursor = diff.next;
      if (cursor === null) {
        return changeSetOf(pages, false);
      }
    }
    return changeSetOf(pages, true);
  };

  const changes = async (scope: ChangeScope): Promise<ChangeSet> => {
    const release = hold();
    try {
      const row = await settledThread();
      if (scope.kind === "round") {
        const held = cache();
        const query = held === null ? null : roundDiffOf(held, row, scope.roundId);
        if (query === null) {
          throw new Refusal("err.workspace.change_not_found");
        }
        return await readDiff(query);
      }
      const query = localDiff(row, scope);
      if (query === null) {
        throw new Refusal("err.git.repositoryUnavailable");
      }
      return await readDiff(query);
    } finally {
      release();
    }
  };

  const ownHead = async (target: ThreadTarget): Promise<string> => {
    const known = watched === canonicalJson(target) ? currentHead() : null;
    if (known !== null) {
      return known;
    }
    const found = await ask(link, "git.readStatus", { target, granularity: "branch" }, "gitStatus");
    const read = found.snapshot;
    if (read.kind === "notRepository") {
      throw new Refusal("err.git.repositoryUnavailable");
    }
    if ((read.kind === "branch" || read.kind === "detailed") && read.head.kind === "branch") {
      return read.head.name;
    }
    throw new Refusal(
      read.kind === "invalidated" ? "err.generic.retryable" : "err.git.detached_head",
    );
  };

  const draftFlaw = (draft: PublishDraft): string | null => {
    if (draft.paths.length > 0 && draft.message.trim() === "") {
      return "message";
    }
    if (draft.pull !== null && draft.pull.title.trim() === "") {
      return "pull.title";
    }
    return draft.paths.length === 0 && !draft.push && draft.pull === null ? "paths" : null;
  };

  const publishDraft = async (draft: PublishDraft): Promise<void> => {
    const release = hold();
    try {
      const row = await settledThread();
      const target = targetOf(row);
      if (target === null) {
        throw new Refusal("err.git.repositoryUnavailable");
      }
      if (row.worktreeId === null || id === null) {
        throw new Refusal("err.forge.shared");
      }
      const running = shownPublishing();
      if (running !== null && publishOutcome(running) === "running") {
        throw new Refusal("err.forge.busy");
      }
      const flaw = draftFlaw(draft);
      if (flaw !== null) {
        throw new Refusal("err.proto.invalid_params", { path: flaw });
      }
      const forge = loadForge(row.projectId);
      await forge.done;
      const repository = forge.repository;
      if (forge.state.kind === "unavailable") {
        throw new Refusal(`err.forge.${forge.state.reason}`);
      }
      if (repository === null) {
        throw new Refusal("err.forge.unexpectedResponse");
      }
      const head = await ownHead(target);
      const held = cache();
      const base = (held === null ? null : baseOf(held, threadId)) ?? head;
      const [first, ...rest] = draft.paths;
      const found = await ask(
        link,
        "forge.publish",
        {
          threadId: id,
          projectId: row.projectId,
          worktreeId: row.worktreeId,
          source: { repository, name: head },
          target: { repository, name: base },
          createBranch: false,
          commit:
            first === undefined ? null : { paths: [first, ...rest], message: draft.message.trim() },
          push: draft.push,
          pullRequest:
            draft.pull === null ? null : { title: draft.pull.title.trim(), body: draft.pull.body },
        },
        "forgeOperation",
      );
      const progress = publishProgressOf(found.operation);
      publishId = progress.id;
      publishing = progress;
      publish();
    } finally {
      release();
    }
  };

  const heldLink = async (number: number): Promise<ThreadPullLink> => {
    const known = links ?? (await readLinks());
    const found = known.find((held) => held.pull.number === number);
    if (found === undefined) {
      throw new Refusal("err.forge.notVisible");
    }
    return found;
  };

  const linkPull = async (locator: string): Promise<void> => {
    const parsedLocator = pullLocatorOf(locator);
    if (parsedLocator === null) {
      throw new Refusal("err.forge.invalidLocator");
    }
    const row = await settledThread();
    const found = await ask(
      link,
      "forge.pull",
      { projectId: row.projectId, locator: parsedLocator },
      "forgePull",
    );
    const lookup = found.pull;
    switch (lookup.kind) {
      case "invalidLocator":
        throw new Refusal("err.forge.invalidLocator");
      case "foreignLocator":
        throw new Refusal("err.forge.foreignLocator");
      case "unavailable":
        throw new Refusal(`err.forge.${lookup.reason}`);
      case "found":
        break;
    }
    const known = links ?? (await readLinks());
    const pull = lookup.detail.pull;
    if (
      known.some(
        (held) =>
          held.pull.number === pull.number && held.pull.repository.id === pull.repository.id,
      )
    ) {
      return;
    }
    await accepted(link, "forge.linkPulls", { threadId: row.id, pulls: [pull] });
    await readPulls();
  };

  const unlinkPull = async (number: number): Promise<void> => {
    const held = await heldLink(number);
    await accepted(link, "forge.unlinkPulls", {
      threadId: held.threadId,
      selector: { kind: "keys", pulls: [held.pull] },
    });
    pulls = pulls.filter((pull) => pull.number !== number);
    links = (links ?? []).filter((each) => each !== held);
    publish();
    void readPulls();
  };

  const watchPull = async (number: number, watching: boolean): Promise<void> => {
    const held = await heldLink(number);
    if (pulls.find((pull) => pull.number === number)?.watching === watching) {
      return;
    }
    const result = await accepted(link, watching ? "forge.watch" : "forge.stopWatch", {
      threadId: held.threadId,
      pull: held.pull,
    });
    const active = result.kind === "forgeWatch" ? result.view.state.kind === "active" : watching;
    pulls = pulls.map((pull) => (pull.number === number ? { ...pull, watching: active } : pull));
    publish();
  };

  const checkLog = async (number: number, checkId: string): Promise<string> => {
    const held = await heldLink(number);
    const found = await ask(
      link,
      "forge.failedLog",
      { threadId: held.threadId, pull: held.pull, runId: checkId },
      "forgeFailedLog",
    );
    const { log } = found;
    switch (log.kind) {
      case "logTail":
        return log.text;
      case "logUnavailable":
        throw new Refusal(`err.forge.${log.reason}`);
      case "unavailable":
        throw new Refusal(`err.forge.${log.reason}`);
      default:
        throw new Refusal("err.forge.notVisible");
    }
  };

  return {
    repo,
    changes: guarded(changes),
    branches: guarded(branches),
    createBranch: guarded(createBranch),
    checkoutBranch: guarded(checkoutBranch),
    pullBranch: guarded(pullBranch),
    publish: guarded(publishDraft),
    linkPull: guarded(linkPull),
    unlinkPull: guarded(unlinkPull),
    watchPull: guarded(watchPull),
    checkLog: guarded(checkLog),
    close: () => {
      if (closed) {
        return;
      }
      stop();
      closed = true;
      pullsRead += 1;
      holds = 0;
      for (const abandon of [...waiters]) {
        abandon();
      }
      closeFeed();
    },
  };
}

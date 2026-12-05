import type {
  ChangeSet,
  CheckState,
  PublishProgress,
  PullCheck,
  PullChecks,
  RepoBranch,
  RepoPull,
  RepoState,
  RepoStatus,
  StepState,
} from "@kraka/interface-core";
import type {
  BranchView,
  DiffResult,
  FileChange,
  ForgeAccountView,
  ForgeCheck,
  ForgeProgress,
  ForgePullChecks,
  ForgePullDetail,
  ForgePullLocator,
  GitStatus,
  RepositorySource,
  ThreadPullLink,
} from "@kraka/protocol";
import { projectDiff } from "../thread-projection";

type Changed = Extract<DiffResult, { kind: "changed" }>;
type ForgeState = RepoState["forge"];
type RepoHead = Extract<RepoStatus, { kind: "ready" }>["head"];

const heads = "refs/heads/";
const remotes = "refs/remotes/";

function strip(name: string, prefix: string): string {
  return name.startsWith(prefix) ? name.slice(prefix.length) : name;
}

export function repoStatusOf(snapshot: GitStatus, before: RepoStatus): RepoStatus {
  switch (snapshot.kind) {
    case "notRepository":
      return { kind: "none" };
    case "invalidated":
      return before.kind === "ready" ? before : { kind: "pending" };
    case "branch":
      return {
        kind: "ready",
        head: headOf(snapshot.head),
        dirty: before.kind === "ready" ? before.dirty : { files: 0, added: 0, removed: 0 },
        remote: before.kind === "ready" ? before.remote : null,
      };
    case "detailed": {
      const paths = new Set<string>(snapshot.untracked);
      let added = 0;
      let removed = 0;
      for (const change of [...snapshot.staged, ...snapshot.unstaged]) {
        paths.add(change.path);
        added += change.insertions ?? 0;
        removed += change.deletions ?? 0;
      }
      return {
        kind: "ready",
        head: headOf(snapshot.head),
        dirty: { files: paths.size, added, removed },
        remote:
          snapshot.remote.kind !== "unverified"
            ? {
                upstream: strip(snapshot.remote.upstream, remotes),
                ahead: snapshot.remote.ahead,
                behind: snapshot.remote.behind,
              }
            : null,
      };
    }
  }
}

function headOf(head: Extract<GitStatus, { kind: "branch" }>["head"]): RepoHead {
  return head.kind === "branch"
    ? { kind: "branch", name: strip(head.name, heads) }
    : { kind: "detached", tip: head.tip };
}

export function sameStatus(first: RepoStatus, second: RepoStatus): boolean {
  return JSON.stringify(first) === JSON.stringify(second);
}

export function repoBranchOf(view: BranchView): RepoBranch | null {
  if (view.ref === null || !view.ref.startsWith(heads)) {
    return null;
  }
  return {
    name: view.ref.slice(heads.length),
    upstream: view.upstream === null ? null : strip(view.upstream, remotes),
    checkout: view.checkoutDirectory,
  };
}

export function repoBranchesOf(views: readonly BranchView[]): readonly RepoBranch[] {
  const seen = new Set<string>();
  const branches: RepoBranch[] = [];
  for (const view of views) {
    const branch = repoBranchOf(view);
    if (branch !== null && !seen.has(branch.name)) {
      seen.add(branch.name);
      branches.push(branch);
    }
  }
  return branches;
}

export function forgeStateOf(
  source: RepositorySource,
  account: ForgeAccountView | null,
): ForgeState {
  if (source.status.kind === "unavailable") {
    return { kind: "unavailable", reason: source.status.reason };
  }
  if (account === null) {
    return { kind: "pending" };
  }
  if (account.status.kind === "unavailable") {
    return { kind: "unavailable", reason: account.status.reason };
  }
  const repository =
    source.remote === null
      ? source.status.repository.id
      : `${source.remote.owner}/${source.remote.repository}`;
  return { kind: "ready", repository, account: account.status.account.login };
}

function runState(check: Extract<ForgeCheck, { kind: "run" }>): CheckState {
  if (check.status === "completed") {
    switch (check.conclusion) {
      case "success":
      case "neutral":
      case "skipped":
        return "passed";
      case "failure":
      case "timedOut":
      case "cancelled":
      case "actionRequired":
        return "failed";
      default:
        return "other";
    }
  }
  switch (check.status) {
    case "queued":
    case "inProgress":
    case "pending":
      return "pending";
    case "waiting":
      return "waiting";
    default:
      return "other";
  }
}

export function checkStateOf(check: ForgeCheck): CheckState {
  switch (check.kind) {
    case "run":
      return runState(check);
    case "status":
      return check.state === "success"
        ? "passed"
        : check.state === "pending"
          ? "pending"
          : "failed";
    case "awaitingApproval":
      return "waiting";
    case "placeholder":
      return "pending";
  }
}

export function pullChecksOf(read: ForgePullChecks): PullChecks | null {
  if (read.kind !== "checks") {
    return null;
  }
  const list: PullCheck[] = read.checks.map((check) => ({
    id: check.id,
    name: check.name,
    url: check.url,
    state: checkStateOf(check),
  }));
  const complete = Object.values(read.sources).every((coverage) => coverage === "complete");
  return { list, complete };
}

export function repoPullOf(link: ThreadPullLink, before: RepoPull | null): RepoPull {
  return {
    number: link.pull.number,
    repository: link.repositoryName,
    url: link.url,
    title: link.title,
    state: link.lastState,
    draft: before?.draft ?? false,
    source: link.source.name,
    target: link.target.name,
    files: before?.files ?? null,
    added: before?.added ?? null,
    removed: before?.removed ?? null,
    comments: before?.comments ?? null,
    checks: before?.checks ?? null,
    watching: before?.watching ?? false,
  };
}

export function withDetail(pull: RepoPull, detail: ForgePullDetail): RepoPull {
  return {
    ...pull,
    title: detail.title,
    url: detail.url,
    state: detail.state,
    draft: detail.draft,
    files: detail.counts.changedFiles,
    added: detail.counts.additions,
    removed: detail.counts.deletions,
    comments: detail.counts.comments,
  };
}

function stepOf(
  step: ForgeProgress["steps"]["branch" | "commit" | "push" | "pullRequest"],
): StepState {
  switch (step.kind) {
    case "waiting":
      return { kind: "waiting" };
    case "issued":
      return { kind: "running" };
    case "verify":
      return { kind: "verifying" };
    case "done":
      return { kind: "done" };
    case "failed":
      return { kind: "failed", reason: step.reason };
    case "skipped":
      return { kind: "skipped", reason: step.reason };
  }
}

export function publishProgressOf(progress: ForgeProgress): PublishProgress {
  const pull = progress.steps.pullRequest;
  return {
    id: progress.commandId,
    steps: {
      branch: stepOf(progress.steps.branch),
      commit: stepOf(progress.steps.commit),
      push: stepOf(progress.steps.push),
      pull: stepOf(pull),
    },
    pull: pull.kind === "done" ? pull.proof.number : null,
  };
}

export function pullLocatorOf(text: string): ForgePullLocator | null {
  const trimmed = text.trim();
  const plain = /^#?(\d{1,9})$/.exec(trimmed);
  if (plain?.[1] !== undefined) {
    const number = Number(plain[1]);
    return number > 0 ? { kind: "number", number } : null;
  }
  return /^https?:\/\/\S+$/.test(trimmed) && trimmed.length <= 2048
    ? { kind: "url", url: trimmed }
    : null;
}

export function changeSetOf(pages: readonly Changed[], more: boolean): ChangeSet {
  const [first] = pages;
  if (first === undefined) {
    return { files: [], truncated: more };
  }
  const seen = new Set<string>();
  const files: FileChange[] = [];
  for (const page of pages) {
    for (const file of page.files) {
      if (!seen.has(file.path)) {
        seen.add(file.path);
        files.push(file);
      }
    }
  }
  const [head, ...rest] = files;
  if (head === undefined) {
    return { files: [], truncated: more };
  }
  const merged: Changed = {
    ...first,
    files: [head, ...rest],
    patch: pages.map((page) => page.patch).join(""),
    next: null,
  };
  const last = pages.at(-1);
  return {
    files: projectDiff(merged),
    truncated: more || last?.truncated === true,
  };
}

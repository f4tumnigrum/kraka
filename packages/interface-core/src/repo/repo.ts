import type { DiffFile } from "../timeline/thread";

export type RepoHead =
  | { readonly kind: "branch"; readonly name: string }
  | { readonly kind: "detached"; readonly tip: string };

export interface RepoDirty {
  readonly files: number;
  readonly added: number;
  readonly removed: number;
}

export interface RepoRemote {
  readonly upstream: string;
  readonly ahead: number;
  readonly behind: number;
}

export type RepoStatus =
  | { readonly kind: "pending" }
  | { readonly kind: "none" }
  | { readonly kind: "unavailable"; readonly problem: string }
  | {
      readonly kind: "ready";
      readonly head: RepoHead;
      readonly dirty: RepoDirty;
      readonly remote: RepoRemote | null;
    };

export const forgeProblems = [
  "hostNotConfigured",
  "toolMissing",
  "notLoggedIn",
  "loginExpired",
  "forbidden",
  "rateLimited",
  "notVisible",
  "unreachable",
  "unexpectedResponse",
  "rootUnavailable",
  "noRemote",
  "unsupportedRemote",
] as const;

export type ForgeProblem = (typeof forgeProblems)[number];

export type ForgeState =
  | { readonly kind: "pending" }
  | { readonly kind: "ready"; readonly repository: string; readonly account: string }
  | { readonly kind: "unavailable"; readonly reason: ForgeProblem };

export type PullState = "open" | "closed" | "merged" | "unknown";

export const checkStates = ["failed", "pending", "waiting", "passed", "other"] as const;

export type CheckState = (typeof checkStates)[number];

export interface PullCheck {
  readonly id: string;
  readonly name: string;
  readonly url: string | null;
  readonly state: CheckState;
}

export interface PullChecks {
  readonly list: readonly PullCheck[];
  readonly complete: boolean;
}

export interface RepoPull {
  readonly number: number;
  readonly repository: string;
  readonly url: string;
  readonly title: string;
  readonly state: PullState;
  readonly draft: boolean;
  readonly source: string;
  readonly target: string;
  readonly files: number | null;
  readonly added: number | null;
  readonly removed: number | null;
  readonly comments: number | null;
  readonly checks: PullChecks | null;
  readonly watching: boolean;
}

export const publishSteps = ["branch", "commit", "push", "pull"] as const;

export type PublishStep = (typeof publishSteps)[number];

export type StepState =
  | { readonly kind: "waiting" | "running" | "verifying" | "done" }
  | { readonly kind: "failed"; readonly reason: string }
  | { readonly kind: "skipped"; readonly reason: "omitted" | "noChanges" };

export interface PublishProgress {
  readonly id: string;
  readonly steps: Readonly<Record<PublishStep, StepState>>;
  readonly pull: number | null;
}

export interface RepoState {
  readonly status: RepoStatus;
  readonly base: string | null;
  readonly owned: boolean;
  readonly forge: ForgeState;
  readonly pulls: readonly RepoPull[];
  readonly publishing: PublishProgress | null;
}

export const emptyRepo: RepoState = {
  status: { kind: "pending" },
  base: null,
  owned: false,
  forge: { kind: "pending" },
  pulls: [],
  publishing: null,
};

export interface RepoBranch {
  readonly name: string;
  readonly upstream: string | null;
  readonly checkout: string | null;
}

export interface ProjectBranches {
  readonly head: RepoHead | null;
  readonly branches: readonly RepoBranch[];
}

export type ChangeScope =
  | { readonly kind: "workingTree" }
  | { readonly kind: "branch"; readonly base: string }
  | { readonly kind: "round"; readonly roundId: string };

export interface ChangeSet {
  readonly files: readonly DiffFile[];
  readonly truncated: boolean;
}

export interface PublishDraft {
  readonly paths: readonly string[];
  readonly message: string;
  readonly push: boolean;
  readonly pull: { readonly title: string; readonly body: string } | null;
}

export function headName(status: RepoStatus): string | null {
  return status.kind === "ready" && status.head.kind === "branch" ? status.head.name : null;
}

export function changeTotals(files: readonly Pick<DiffFile, "added" | "removed">[]): {
  readonly added: number;
  readonly removed: number;
} {
  return files.reduce(
    (sum, file) => ({ added: sum.added + file.added, removed: sum.removed + file.removed }),
    { added: 0, removed: 0 },
  );
}

export function checkCounts(checks: PullChecks): Readonly<Record<CheckState, number>> {
  const counts: Record<CheckState, number> = {
    failed: 0,
    pending: 0,
    waiting: 0,
    passed: 0,
    other: 0,
  };
  for (const check of checks.list) {
    counts[check.state] += 1;
  }
  return counts;
}

export function checksVerdict(checks: PullChecks | null): CheckState | null {
  if (checks === null || checks.list.length === 0) {
    return null;
  }
  const counts = checkCounts(checks);
  return checkStates.find((state) => counts[state] > 0) ?? null;
}

export function openPull(pulls: readonly RepoPull[]): RepoPull | null {
  return pulls.find((pull) => pull.state === "open") ?? null;
}

export function shownPull(pulls: readonly RepoPull[]): RepoPull | null {
  return openPull(pulls) ?? pulls.at(-1) ?? null;
}

export type PublishBarrier = "pending" | "none" | "detached" | "shared" | ForgeProblem;

export function commitBarrier(state: RepoState): PublishBarrier | null {
  if (state.status.kind === "pending") {
    return "pending";
  }
  if (state.status.kind === "none" || state.status.kind === "unavailable") {
    return "none";
  }
  if (state.status.head.kind === "detached") {
    return "detached";
  }
  return state.owned ? null : "shared";
}

export function remoteBarrier(state: RepoState): PublishBarrier | null {
  const local = commitBarrier(state);
  if (local !== null) {
    return local;
  }
  if (state.forge.kind === "pending") {
    return "pending";
  }
  return state.forge.kind === "unavailable" ? state.forge.reason : null;
}

export interface PublishChoice {
  readonly commit: boolean;
  readonly push: boolean;
  readonly pull: boolean;
}

export function publishDefaults(state: RepoState): PublishChoice {
  const { status } = state;
  if (status.kind !== "ready" || commitBarrier(state) !== null) {
    return { commit: false, push: false, pull: false };
  }
  const commit = status.dirty.files > 0;
  const remote = remoteBarrier(state) === null;
  const unpushed = status.remote === null || status.remote.ahead > 0;
  const push = remote && (commit || unpushed);
  const name = headName(status);
  const pull =
    remote && openPull(state.pulls) === null && name !== null && name !== state.base && push;
  return { commit, push, pull };
}

export type PublishAction =
  | "commit"
  | "commitPush"
  | "commitPushPull"
  | "push"
  | "pushPull"
  | "pull";

export function publishAction(choice: PublishChoice): PublishAction | null {
  if (choice.commit) {
    return choice.pull ? "commitPushPull" : choice.push ? "commitPush" : "commit";
  }
  if (choice.push) {
    return choice.pull ? "pushPull" : "push";
  }
  return choice.pull ? "pull" : null;
}

export type DraftProblem = "message" | "paths" | "title";

export function draftProblem(choice: PublishChoice, draft: PublishDraft): DraftProblem | null {
  if (choice.commit && draft.paths.length === 0) {
    return "paths";
  }
  if (choice.commit && draft.message.trim() === "") {
    return "message";
  }
  return choice.pull && (draft.pull === null || draft.pull.title.trim() === "") ? "title" : null;
}

export type PublishOutcome = "running" | "done" | "failed";

export function publishOutcome(progress: PublishProgress): PublishOutcome {
  const states = publishSteps.map((step) => progress.steps[step].kind);
  if (states.includes("failed")) {
    return "failed";
  }
  return states.every((kind) => kind === "done" || kind === "skipped") ? "done" : "running";
}

const refName = /^(?![-/.])(?!.*(?:\.\.|\/\/|@\{|\/\.))[^\s~^:?*[\\]+(?<![/.])$/;

function printable(name: string): boolean {
  for (const char of name) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 32 || code === 127) {
      return false;
    }
  }
  return true;
}

export function validBranchName(name: string): boolean {
  return name.length <= 200 && printable(name) && refName.test(name) && !name.endsWith(".lock");
}

export interface BranchChoices {
  readonly listed: readonly RepoBranch[];
  readonly create: string | null;
}

export function branchChoices(
  branches: readonly RepoBranch[],
  query: string,
  current: string | null,
): BranchChoices {
  const needle = query.trim();
  const lower = needle.toLowerCase();
  const listed = branches
    .filter((branch) => lower === "" || branch.name.toLowerCase().includes(lower))
    .sort(
      (first, second) =>
        Number(second.name === current) - Number(first.name === current) ||
        Number(!first.name.toLowerCase().startsWith(lower)) -
          Number(!second.name.toLowerCase().startsWith(lower)) ||
        first.name.localeCompare(second.name),
    );
  const taken = branches.some((branch) => branch.name === needle);
  return { listed, create: needle !== "" && !taken && validBranchName(needle) ? needle : null };
}

export type RepoSignal =
  | { readonly kind: "publishing" | "publishFailed" | "idle" }
  | { readonly kind: "checks"; readonly pull: number; readonly verdict: CheckState }
  | { readonly kind: "act"; readonly action: PublishAction }
  | { readonly kind: "dirty"; readonly files: number }
  | { readonly kind: "behind"; readonly commits: number }
  | { readonly kind: "pull"; readonly pull: number; readonly state: PullState };

export function repoSignal(state: RepoState): RepoSignal {
  const { status } = state;
  if (status.kind !== "ready") {
    return { kind: "idle" };
  }
  const outcome = state.publishing === null ? null : publishOutcome(state.publishing);
  if (outcome === "running") {
    return { kind: "publishing" };
  }
  if (outcome === "failed") {
    return { kind: "publishFailed" };
  }
  const pull = shownPull(state.pulls);
  const verdict = pull === null || pull.state !== "open" ? null : checksVerdict(pull.checks);
  if (pull !== null && verdict === "failed") {
    return { kind: "checks", pull: pull.number, verdict };
  }
  const action = commitBarrier(state) === null ? publishAction(publishDefaults(state)) : null;
  if (action !== null) {
    return { kind: "act", action };
  }
  if (status.dirty.files > 0) {
    return { kind: "dirty", files: status.dirty.files };
  }
  if (pull !== null && (verdict === "pending" || verdict === "waiting")) {
    return { kind: "checks", pull: pull.number, verdict };
  }
  if (status.remote !== null && status.remote.behind > 0) {
    return { kind: "behind", commits: status.remote.behind };
  }
  return pull === null ? { kind: "idle" } : { kind: "pull", pull: pull.number, state: pull.state };
}

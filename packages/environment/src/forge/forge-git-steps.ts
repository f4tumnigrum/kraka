import { join } from "node:path";
import * as v from "valibot";
import {
  GitObjectIdSchema,
  WorkspaceRelativePathSchema,
  type ForgeProof,
  type ForgePublish,
  type ForgeRepository,
  type GitObjectId,
} from "@kraka/protocol";
import type { CheckoutLease } from "../git/branch-operations";
import { readPublicationPreflight } from "./forge-publication-preflight";
import {
  FrozenPublicationSchema,
  sameForgeRepository,
  type FrozenPublication,
  type PublicationDispatch,
} from "./forge";
import { gitPath } from "../git/git-process";
import { privateHooks } from "../git/private-git";
import { createPreflightScratch, releasePreflightScratch } from "./publication-scratch";

/** One Git step, from the first child to the last readback of that attempt. */
export const GIT_STEP_DEADLINE_MS = 120_000;
const REMOTE_READ_MS = 30_000;
const none = Buffer.alloc(0);
type Git = CheckoutLease["lease"];
type GitDispatch = Exclude<PublicationDispatch, { action: "createPullRequest" }>;
type GitProof = Exclude<ForgeProof, { step: "pullRequest" }>;
export type GitOutcome =
  | { kind: "proof"; proof: GitProof }
  /** This attempt was refused and the named target was read unchanged afterwards. */
  | { kind: "refused"; reason: string }
  | { kind: "lost"; reason: string };

function oid(value: string | null | undefined) {
  const parsed = v.safeParse(GitObjectIdSchema, value?.trim());
  return parsed.success ? parsed.output : null;
}
async function text(git: Git, args: string[], timeout?: number) {
  const result = await git.git(args, {}, none, timeout);
  return result.exitCode === 0 ? result.stdout.toString().replace(/\r?\n$/, "") : null;
}
/** Null means Git confirmed the ref is absent. Undefined means it could not be read. */
async function refOid(git: Git, ref: string) {
  const found = await git.git(["show-ref", "--verify", "--quiet", ref]);
  if (found.exitCode === 1) return null;
  if (found.exitCode !== 0) return undefined;
  return oid(await text(git, ["rev-parse", "--verify", ref + "^{commit}"])) ?? undefined;
}
async function checkedOut(git: Git) {
  const symbolic = await git.git(["symbolic-ref", "--quiet", "HEAD"]);
  return {
    symbolic: symbolic.exitCode === 0 ? symbolic.stdout.toString().trim() : null,
    head: oid(await text(git, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"])),
  };
}
async function pushRemote(git: Git) {
  const names = await text(git, ["remote"]);
  if (names === null) return null;
  const name = names.split(/\r?\n/).includes("upstream") ? "upstream" : "origin";
  const url = await text(git, ["remote", "get-url", "--push", "--all", name]);
  return url ? { name, url } : null;
}
/** Reads the full ref from the push remote. Null means the read gave no answer. */
async function remoteTip(git: Git, url: string, ref: string) {
  const listed = await git.git(
    ["ls-remote", "--exit-code", "--refs", "--", url, ref],
    {},
    none,
    REMOTE_READ_MS,
  );
  if (listed.exitCode === 2) return { tip: null };
  if (listed.exitCode !== 0) return null;
  for (const line of listed.stdout.toString().split(/\r?\n/)) {
    const [raw, found] = line.split("\t");
    const tip = oid(raw);
    if (found === ref && tip) return { tip };
  }
  return null;
}
async function person(git: Git, name: "GIT_AUTHOR_IDENT" | "GIT_COMMITTER_IDENT") {
  const found = /^(.*) <([^<>]*)> (\d+ [+-]\d{4})$/.exec((await text(git, ["var", name])) ?? "");
  const [, who, email, timestamp] = found ?? [];
  return who !== undefined && email !== undefined && timestamp !== undefined
    ? { name: who, email, timestamp }
    : null;
}
/** The exact commit bytes. The frozen commit ID is their hash, so a retry recreates the same object. */
export function commitObject(
  intent: Pick<FrozenPublication, "parent" | "selectedTree" | "author" | "committer">,
  message: string,
) {
  const line = (p: FrozenPublication["author"]) => `${p.name} <${p.email}> ${p.timestamp}`;
  return Buffer.from(
    `tree ${intent.selectedTree}\nparent ${intent.parent}\nauthor ${line(intent.author)}\ncommitter ${line(intent.committer)}\n\n${message}${message.endsWith("\n") ? "" : "\n"}`,
  );
}
function worktreeOf(checkout: CheckoutLease) {
  const { binding } = checkout.binding;
  return binding.kind === "managedWorktree" ? binding.worktreeId : null;
}

export type Frozen =
  | { kind: "frozen"; intent: FrozenPublication }
  | { kind: "rejected"; reason: "crossRepository" | "invalidState" };
/** Pins the commit inputs under the checkout lease. Nothing in the repository is written. */
export async function freezePublication(
  checkout: CheckoutLease,
  request: ForgePublish,
  repository: ForgeRepository,
): Promise<Frozen> {
  const git = checkout.lease;
  const refused = { kind: "rejected", reason: "invalidState" } as const;
  const ref = "refs/heads/" + request.source.name;
  const existing = await refOid(git, ref);
  if (existing === undefined || (existing !== null) === request.createBranch) return refused;
  const parent = existing ?? checkout.head;
  if (!parent) return refused;
  const parentTree = oid(await text(git, ["rev-parse", "--verify", parent + "^{tree}"]));
  if (!parentTree) return refused;
  const draft = { parent, parentTree, selectedTree: parentTree, tip: parent };
  const unknown = { name: "", email: "", timestamp: "" };
  let seen: Awaited<ReturnType<typeof readPublicationPreflight>>;
  try {
    seen = await readPublicationPreflight({
      lease: checkout,
      step: request.commit ? "commit" : "branch",
      request,
      intent: { ...draft, author: unknown, committer: unknown, expectedRemoteTip: null },
    });
  } catch {
    return refused;
  }
  if (!sameForgeRepository(seen.branch.repository, repository))
    return { kind: "rejected", reason: "crossRepository" };
  const author = await person(git, "GIT_AUTHOR_IDENT"),
    committer = await person(git, "GIT_COMMITTER_IDENT");
  if (seen.step === "commit" && seen.selectedTree !== parentTree) {
    if (!author || !committer || !request.commit) return refused;
    draft.selectedTree = seen.selectedTree;
    const hashed = await git.git(
      ["hash-object", "-t", "commit", "--stdin"],
      {},
      commitObject({ ...draft, author, committer }, request.commit.message),
    );
    const tip = hashed.exitCode === 0 ? oid(hashed.stdout.toString()) : null;
    if (!tip) return refused;
    draft.tip = tip;
  }
  let expectedRemoteTip: GitObjectId | null = null;
  if (request.push) {
    const remote = await pushRemote(git);
    const read = remote && (await remoteTip(git, remote.url, ref));
    if (!read) return refused;
    expectedRemoteTip = read.tip;
  }
  const intent = v.safeParse(FrozenPublicationSchema, {
    ...draft,
    author: author ?? unknown,
    committer: committer ?? unknown,
    expectedRemoteTip,
  });
  return intent.success ? { kind: "frozen", intent: intent.output } : refused;
}

type Pinned = { request: ForgePublish; intent: FrozenPublication };
/** The ref actually checked out in this worktree, and the commit it started from. */
export async function readBranchProof(
  checkout: CheckoutLease,
  repository: ForgeRepository,
): Promise<Extract<ForgeProof, { step: "branch" }> | null> {
  const { symbolic, head } = await checkedOut(checkout.lease);
  const worktreeId = worktreeOf(checkout);
  if (!symbolic?.startsWith("refs/heads/") || !head || !worktreeId) return null;
  return {
    step: "branch",
    checkedOutRef: symbolic,
    branch: { repository, name: symbolic.slice("refs/heads/".length) },
    parent: head,
    worktreeId,
  };
}
/** Facts of the frozen commit as Git stores it, once it is part of the source branch. */
export async function readCommitProof(
  checkout: CheckoutLease,
  { request, intent }: Pinned,
  repository: ForgeRepository,
): Promise<Extract<ForgeProof, { step: "commit" }> | null> {
  const git = checkout.lease;
  const worktreeId = worktreeOf(checkout);
  const ref = "refs/heads/" + request.source.name;
  const inHistory = await git.git(["merge-base", "--is-ancestor", intent.tip, ref]);
  if (inHistory.exitCode !== 0 || !worktreeId) return null;
  const [commit, parent, ...more] = (
    (await text(git, ["rev-list", "--parents", "-n", "1", intent.tip])) ?? ""
  ).split(" ");
  const tree = oid(await text(git, ["rev-parse", "--verify", intent.tip + "^{tree}"]));
  const actualParent = oid(parent);
  if (oid(commit) !== intent.tip || !actualParent || more.length || !tree) return null;
  const changed = await git.git([
    "diff-tree",
    "-r",
    "--no-commit-id",
    "--name-only",
    "--no-renames",
    "-z",
    actualParent,
    intent.tip,
  ]);
  if (changed.exitCode !== 0) return null;
  const paths = v.safeParse(
    v.array(WorkspaceRelativePathSchema),
    changed.stdout.toString().split("\0").filter(Boolean),
  );
  if (!paths.success) return null;
  return {
    step: "commit",
    branch: { repository, name: request.source.name },
    worktreeId,
    parent: actualParent,
    tree,
    inBranchHistory: true,
    oid: intent.tip,
    paths: paths.output,
    // No turn baseline reaches this service, so no earlier edit is claimed.
    priorEdits: { kind: "unknown" },
  };
}
export async function readCheckoutFacts(checkout: CheckoutLease, request: ForgePublish) {
  return {
    ...(await checkedOut(checkout.lease)),
    ref: await refOid(checkout.lease, "refs/heads/" + request.source.name),
  };
}

async function commit(checkout: CheckoutLease, pinned: Pinned, repository: ForgeRepository) {
  const git = checkout.lease;
  const { request, intent } = pinned;
  if (!request.commit) return { kind: "refused", reason: "selectionMissing" } as const;
  const hooks = privateHooks(checkout.stateDirectory);
  const ref = "refs/heads/" + request.source.name;
  const selection = Buffer.from(request.commit.paths.join("\0") + "\0");
  // The same private scratch the preflight uses, so a directory left by a killed writer is swept with them.
  const tmp = createPreflightScratch(checkout.stateDirectory);
  try {
    const env = { GIT_INDEX_FILE: gitPath(join(tmp, "index")) };
    const steps: [string[], Buffer][] = [
      [["-c", "core.splitIndex=false", "read-tree", intent.parent], none],
      [
        [
          "-c",
          hooks,
          "-c",
          "core.splitIndex=false",
          "--literal-pathspecs",
          "add",
          "-A",
          "--pathspec-from-file=-",
          "--pathspec-file-nul",
        ],
        selection,
      ],
    ];
    for (const [args, input] of steps)
      if ((await git.git(args, env, input, GIT_STEP_DEADLINE_MS)).exitCode !== 0)
        return { kind: "refused", reason: "selectionUnreadable" } as const;
    const written = await git.git(["write-tree"], env);
    if (written.exitCode !== 0 || oid(written.stdout.toString()) !== intent.selectedTree)
      return { kind: "refused", reason: "selectionChanged" } as const;
  } finally {
    await releasePreflightScratch(tmp);
  }
  const stored = await git.git(
    ["hash-object", "-t", "commit", "-w", "--stdin"],
    {},
    commitObject(intent, request.commit.message),
  );
  if (stored.exitCode !== 0 || oid(stored.stdout.toString()) !== intent.tip)
    return { kind: "refused", reason: "commitNotStored" } as const;
  const moved = await git.git(
    ["-c", hooks, "update-ref", "-m", "kraka: publish", ref, intent.tip, intent.parent],
    {},
    none,
    GIT_STEP_DEADLINE_MS,
  );
  if (moved.exitCode !== 0) {
    const now = await refOid(git, ref);
    if (moved.exitCode !== null && now === intent.parent)
      return { kind: "refused", reason: "branchNotUpdated" } as const;
    if (now !== intent.tip) return { kind: "lost", reason: "commitUnconfirmed" } as const;
  }
  // The selected entries now match the new commit. Other staged work is left as it was.
  await git.git(
    ["--literal-pathspecs", "reset", "-q", "--pathspec-from-file=-", "--pathspec-file-nul"],
    {},
    selection,
    GIT_STEP_DEADLINE_MS,
  );
  const proof = await readCommitProof(checkout, pinned, repository);
  return proof
    ? ({ kind: "proof", proof } as const)
    : ({ kind: "lost", reason: "commitUnconfirmed" } as const);
}

/** Runs the one write this attempt was granted, then reads what Git actually holds. */
export async function runPublicationGit(
  checkout: CheckoutLease,
  pinned: Pinned,
  dispatch: GitDispatch,
  repository: ForgeRepository,
): Promise<GitOutcome> {
  const git = checkout.lease;
  switch (dispatch.action) {
    case "createBranchAndCheckout":
    case "checkoutExistingBranch": {
      const creating = dispatch.action === "createBranchAndCheckout";
      const { name } = dispatch.branch;
      const ref = "refs/heads/" + name;
      const before = await checkedOut(git);
      const ran = await git.git(
        [
          "-c",
          privateHooks(checkout.stateDirectory),
          "switch",
          ...(creating ? ["--create", name, dispatch.parent] : ["--", name]),
        ],
        {},
        none,
        GIT_STEP_DEADLINE_MS,
      );
      const proof = await readBranchProof(checkout, repository);
      if (ran.exitCode === 0 && proof?.checkedOutRef === ref && proof.parent === dispatch.parent)
        return { kind: "proof", proof };
      if (ran.exitCode === null) return { kind: "lost", reason: "timeout" };
      const after = await checkedOut(git);
      const unchanged =
        ran.exitCode !== 0 &&
        after.symbolic === before.symbolic &&
        after.head === before.head &&
        (!creating || (await refOid(git, ref)) === null);
      return unchanged
        ? { kind: "refused", reason: creating ? "branchNotCreated" : "checkoutRefused" }
        : { kind: "lost", reason: "branchUnconfirmed" };
    }
    case "commit":
      return commit(checkout, pinned, repository);
    case "push": {
      const ref = "refs/heads/" + dispatch.branch.name;
      const remote = await pushRemote(git);
      if (!remote) return { kind: "refused", reason: "remoteUnreadable" };
      const ran = await git.git(
        [
          "push",
          "--porcelain",
          `--force-with-lease=${ref}:${dispatch.expectedOld ?? ""}`,
          remote.name,
          `${dispatch.newTip}:${ref}`,
        ],
        {},
        none,
        GIT_STEP_DEADLINE_MS,
      );
      const read = await remoteTip(git, remote.url, ref);
      if (ran.exitCode === 0)
        return read?.tip === dispatch.newTip
          ? {
              kind: "proof",
              proof: {
                step: "push",
                branch: dispatch.branch,
                tip: dispatch.newTip,
                origin: "pushed",
              },
            }
          : { kind: "lost", reason: "remoteUnconfirmed" };
      if (ran.exitCode === null) return { kind: "lost", reason: "timeout" };
      // Git reports the fate of each ref on its own line. A refusal counts only for this ref.
      const rejection = ran.stdout
        .toString()
        .split(/\r?\n/)
        .map((line) => line.split("\t"))
        .find(([flag, refs]) => flag === "!" && refs?.endsWith(":" + ref));
      // The remote read supports the refusal: this attempt's commit is not what the ref holds.
      if (rejection && read && read.tip !== dispatch.newTip)
        return {
          kind: "refused",
          reason: /remote rejected/.test(rejection[2] ?? "") ? "remoteRejected" : "pushRejected",
        };
      return { kind: "lost", reason: "pushUnconfirmed" };
    }
  }
}

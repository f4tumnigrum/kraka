import { mkdirSync } from "node:fs";
import { join } from "node:path";
import * as v from "valibot";
import { GitObjectIdSchema, type ForgePublish, type GitObjectId } from "@kraka/protocol";
import type { CheckoutLease } from "../git/branch-operations";
import { gitAlternateDirectory, gitPath } from "../git/git-process";
import { head, oid, readText, symbolicHead, validateRef } from "../git/git-refs";
import { privateDirectory, privateHooks } from "../git/private-git";
import type { FrozenPublication, GitPreflight } from "./forge";
import { parseForgeRemote } from "./forge-account";
import { createPreflightScratch, releasePreflightScratch } from "./publication-scratch";

type GitStep = "branch" | "commit" | "push";

async function verifyPublicationCheckout(lease: CheckoutLease) {
  if (
    lease.lease.revalidate(lease.lease.key) !== "current" ||
    (await head(lease.lease)) !== lease.head ||
    (await symbolicHead(lease.lease)) !== lease.symbolicHead ||
    lease.lease.revalidate(lease.lease.key) !== "current"
  )
    throw Error("publication.checkoutChanged");
}

export async function readPublicationPreflight({
  lease,
  step,
  request,
  intent,
}: {
  lease: CheckoutLease;
  step: GitStep;
  request: ForgePublish;
  intent: FrozenPublication;
}): Promise<GitPreflight> {
  const git = lease.lease;
  if (
    lease.binding.binding.kind !== "managedWorktree" ||
    lease.binding.projectId !== request.projectId ||
    lease.threadId !== request.threadId ||
    lease.binding.binding.worktreeId !== request.worktreeId
  )
    throw Error("publication.worktreeMismatch");
  if (git.revalidate(git.key) !== "current") throw Error("publication.leaseLost");
  if (!(await validateRef(git, request.source.name))) throw Error("publication.invalidRef");
  const remotes = (await readText(git, "remote")).split(/\r?\n/);
  const remote = remotes.includes("upstream") ? "upstream" : "origin";
  const urls = await readText(
    git,
    "remote",
    "get-url",
    ...(step === "push" ? ["--push"] : []),
    "--all",
    remote,
  );
  const source = parseForgeRemote({ name: remote, url: urls });
  if (!source) throw Error("publication.repositoryUnreadable");
  const found = await lease.resolveRepository(source);
  if (found.kind !== "resolved") throw Error("publication.repositoryUnreadable");
  const symbolic = await symbolicHead(git);
  if (!symbolic?.startsWith("refs/heads/")) throw Error("publication.branchUnreadable");
  const actualBranch = { repository: found.repository, name: symbolic.slice("refs/heads/".length) };
  const ref = `refs/heads/${request.source.name}`;
  const exists = await git.git(["show-ref", "--verify", "--quiet", ref]);
  if (exists.exitCode !== 0 && exists.exitCode !== 1) throw Error("publication.refUnreadable");
  const refAbsent = exists.exitCode === 1;
  const refOid = refAbsent
    ? null
    : v.parse(GitObjectIdSchema, await readText(git, "rev-parse", "--verify", ref + "^{commit}"));
  const currentHead = await head(git);
  const currentSymbolicHead = await symbolicHead(git);
  if (step === "branch") {
    if (!currentHead) throw Error("publication.headUnavailable");
    await verifyPublicationCheckout(lease);
    // This step creates the requested ref, so the reading is about that ref in the repository
    // actually read. The checkout is still on the branch it had before the creation.
    return {
      step,
      branch: { repository: found.repository, name: request.source.name },
      worktreeId: lease.binding.binding.worktreeId,
      expectedBranchAbsent: refAbsent,
      checkoutParent: currentHead,
    };
  }
  if (step === "commit") {
    const selectedTree = await selectedTreeFor(lease, request, intent.parent);
    await verifyPublicationCheckout(lease);
    return {
      step,
      worktreeId: lease.binding.binding.worktreeId,
      branch: actualBranch,
      refOid,
      symbolicHead: currentSymbolicHead,
      head: currentHead,
      selectedTree,
    };
  }

  const localTip = refOid;
  if (!localTip) throw Error("publication.headUnavailable");
  const direct = await git.git(["ls-remote", "--exit-code", "--refs", "--", urls, ref]);
  let remoteTip: GitObjectId | null = null;
  if (direct.exitCode === 0) {
    const [rawOid, foundRef] = direct.stdout.toString().trimEnd().split("\t");
    if (foundRef !== ref) throw Error("publication.remoteUnreadable");
    remoteTip = v.parse(GitObjectIdSchema, rawOid);
  } else if (direct.exitCode !== 2) throw Error("publication.remoteUnreadable");
  let fastForward = remoteTip === null;
  if (remoteTip) {
    const ancestor = await git.git(["merge-base", "--is-ancestor", remoteTip, localTip]);
    if (ancestor.exitCode === 0) fastForward = true;
    else if (ancestor.exitCode === 1) fastForward = false;
    else throw Error("publication.ancestryUnreadable");
  }
  const currentRef = await git.git(["show-ref", "--verify", "--quiet", ref]);
  const currentOid =
    currentRef.exitCode === 0
      ? oid(await readText(git, "rev-parse", "--verify", ref + "^{commit}"))
      : null;
  if (currentOid !== refOid) throw Error("publication.checkoutChanged");
  await verifyPublicationCheckout(lease);
  return { step, branch: actualBranch, remoteTip, localTip, fastForward };
}

async function selectedTreeFor(
  checkout: CheckoutLease,
  request: ForgePublish,
  parent: GitObjectId,
): Promise<GitObjectId> {
  if (!request.commit) throw Error("publication.selectionMissing");
  const tmp = createPreflightScratch(checkout.stateDirectory);
  const index = join(tmp, "index");
  const objects = join(tmp, "objects");
  mkdirSync(objects, { recursive: true, mode: 0o700 });
  privateDirectory(objects);
  try {
    const objectPath = await readText(
      checkout.lease,
      "rev-parse",
      "--path-format=absolute",
      "--git-path",
      "objects",
    );
    const env = {
      GIT_INDEX_FILE: gitPath(index),
      GIT_OBJECT_DIRECTORY: gitPath(objects),
      GIT_ALTERNATE_OBJECT_DIRECTORIES: gitAlternateDirectory(objectPath),
      GIT_NO_REPLACE_OBJECTS: "1",
    };
    const readTree = await checkout.lease.git(
      ["-c", "core.splitIndex=false", "read-tree", parent],
      env,
    );
    if (readTree.exitCode !== 0) throw Error("publication.selectionUnreadable");
    const paths = request.commit.paths;
    const add = await checkout.lease.git(
      [
        "-c",
        privateHooks(checkout.stateDirectory),
        "-c",
        "core.splitIndex=false",
        "--literal-pathspecs",
        "add",
        "-A",
        "--pathspec-from-file=-",
        "--pathspec-file-nul",
      ],
      env,
      Buffer.from(paths.join("\0") + "\0"),
    );
    if (add.exitCode !== 0) throw Error("publication.selectionUnreadable");
    const written = await checkout.lease.git(["write-tree"], env);
    const selectedTree = written.exitCode === 0 ? oid(written.stdout.toString()) : null;
    if (!selectedTree) throw Error("publication.selectionUnreadable");

    return selectedTree;
  } finally {
    await releasePreflightScratch(tmp);
  }
}

import { mkdirSync } from "node:fs";
import { join, normalize } from "node:path";
import * as v from "valibot";
import {
  type BranchCreate,
  type BranchCheckout,
  type BranchPullFastForward,
  BranchViewSchema,
  BranchLocationsSchema,
  type BranchOperationRefusalSchema,
  CommandReceiptSchema,
  DirectoryRecordSchema,
  type ThreadId,
  GitObjectIdSchema,
  REQUEST_METHODS,
  WorkspaceTargetSchema,
  workspaceAuthorizationTarget,
  type BranchView,
  type CommandId,
  type CommandReceipt,
  type ForgePublish,
  type GitObjectId,
} from "@kraka/protocol";
import type { DirectoryLease } from "../checkpoint/directory-lease";
import { gitAlternateDirectory, gitPath } from "./git-process";
import type { FirstSendStore } from "../store/first-send-store";
import { readProject, readThread } from "../store/first-send-store";
import { checkCommand, recordCommand, type LocalActor } from "../store/command-receipts";
import type { FrozenPublication, ForgeLookupDriver } from "../forge/forge";
import { parseForgeRemote } from "../forge/forge-account";
import { privateDirectory, privateHooks } from "./private-git";
import { createPreflightScratch, releasePreflightScratch } from "../forge/publication-scratch";
import { readManaged, saveManaged } from "../worktree/worktree-storage";

type WorkspaceTargetValue = v.InferOutput<typeof WorkspaceTargetSchema>;
type WorkspaceTarget = WorkspaceTargetValue;
type ResolvedCheckout = {
  binding: v.InferOutput<typeof DirectoryRecordSchema>;
  directory: string;
};
export type CheckoutLease = {
  directory: string;
  repository: string;
  stateDirectory: string;
  binding: v.InferOutput<typeof DirectoryRecordSchema>;
  threadId: ThreadId | null;
  resolveRepository: ForgeLookupDriver["repository"];
  head: GitObjectId | null;
  symbolicHead: string | null;
  lease: DirectoryLease;
};
type GitStep = "branch" | "commit" | "push";
type PublicationPreflight = import("../forge/forge").GitPreflight;
type BranchCommand = { actor: LocalActor; commandId: CommandId; status?: StatusMutation };
type StatusMutation = {
  beginDirectoryMutation(directory: string): void;
  finishDirectoryMutation(directory: string, changed: boolean): void;
};

function rejected(commandId: CommandId, failure: unknown) {
  return v.parse(CommandReceiptSchema, { kind: "rejected", commandId, failure });
}

function receipt(commandId: CommandId, result: unknown): CommandReceipt {
  return v.parse(CommandReceiptSchema, { kind: "accepted", commandId, result });
}

function resolveCheckout(
  store: FirstSendStore,
  target: WorkspaceTargetValue,
): ResolvedCheckout | null {
  if (target.kind === "project") {
    const project = readProject(store.db, target.projectId);
    if (
      !project ||
      project.environmentId !== store.writer.environmentId ||
      !project.root ||
      project.root.directoryId !== target.directoryId ||
      project.root.generation !== target.generation
    )
      return null;
    const row = store.db
      .query<{ directory: string }, [string]>("SELECT directory FROM projects WHERE id=?")
      .get(project.id);
    if (!row) return null;
    const binding = v.parse(DirectoryRecordSchema, JSON.parse(row.directory));
    const directory = store.projectDirectory(project.id);
    return directory && binding.realPath === directory ? { binding, directory } : null;
  }

  const thread = readThread(store.db, target.threadId);
  const project = thread && readProject(store.db, thread.projectId);
  if (
    !thread ||
    !project ||
    project.environmentId !== store.writer.environmentId ||
    !thread.directory ||
    thread.directory.directoryId !== target.directoryId ||
    thread.directory.generation !== target.generation
  )
    return null;
  const directory = store.directory(thread);
  if (!directory) return null;
  if (thread.worktreeId) {
    const managed = readManaged(store.db, thread.worktreeId);
    return managed && managed.directory.realPath === directory
      ? { binding: managed.directory, directory }
      : null;
  }
  const row = store.db
    .query<{ directory: string }, [string]>("SELECT directory FROM projects WHERE id=?")
    .get(project.id);
  if (!row) return null;
  const binding = v.parse(DirectoryRecordSchema, JSON.parse(row.directory));
  return binding.realPath === directory ? { binding, directory } : null;
}

async function readText(lease: Pick<DirectoryLease, "git">, ...args: string[]) {
  const result = await lease.git(args);
  if (result.exitCode !== 0) throw Error("branch.observation", { cause: args[0] });
  return result.stdout.toString().replace(/\r?\n$/, "");
}

function oid(value: string) {
  const parsed = v.safeParse(GitObjectIdSchema, value.trim());
  return parsed.success ? parsed.output : null;
}

async function head(lease: Pick<DirectoryLease, "git">) {
  const result = await lease.git(["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]);
  if (result.exitCode === 1) return null;
  if (result.exitCode !== 0) throw Error("branch.observation", { cause: "HEAD" });
  const value = oid(result.stdout.toString());
  if (!value) throw Error("branch.observation", { cause: "HEAD oid" });
  return value;
}

async function symbolicHead(lease: Pick<DirectoryLease, "git">) {
  const result = await lease.git(["symbolic-ref", "--quiet", "HEAD"]);
  if (result.exitCode === 1) return null;
  if (result.exitCode !== 0) throw Error("branch.observation", { cause: "symbolic HEAD" });
  return result.stdout.toString().trim();
}

async function branchView(lease: DirectoryLease): Promise<BranchView> {
  const ref = await symbolicHead(lease);
  const tip = await head(lease);
  let upstream: string | null = null;
  if (ref?.startsWith("refs/heads/")) {
    const found = await readText(lease, "for-each-ref", "--format=%(upstream)", ref);
    upstream = found || null;
  }
  return v.parse(BranchViewSchema, {
    ref,
    tip,
    upstream,
    checkoutDirectory: lease.path,
  });
}

function ordinal(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}

export async function branchLocations(lease: Pick<DirectoryLease, "git" | "path">) {
  const localOutput = await readText(
    lease,
    "for-each-ref",
    "--format=%(refname)%00%(objectname)%00%(upstream)",
    "refs/heads",
  );
  const locals = new Map<string, { tip: GitObjectId | null; upstream: string | null }>();
  for (const line of localOutput.split("\n")) {
    if (!line) continue;
    const [ref, rawTip, rawUpstream] = line.split("\0");
    if (!ref || rawTip === undefined || rawUpstream === undefined) throw Error("branch.list");
    const tip = oid(rawTip);
    if (!tip) throw Error("branch.list");
    locals.set(ref, { tip, upstream: rawUpstream || null });
  }

  const worktreeOutput = await readText(lease, "worktree", "list", "--porcelain", "-z");
  const branches: BranchView[] = [];
  const inUse = new Set<string>();
  for (const record of worktreeOutput.split("\0\0")) {
    if (!record) continue;
    const fields = record.split("\0");
    if (fields.includes("bare")) continue;
    const path = fields.find((field) => field.startsWith("worktree "))?.slice(9);
    const tip = fields.find((field) => field.startsWith("HEAD "))?.slice(5);
    const ref = fields.find((field) => field.startsWith("branch "))?.slice(7) ?? null;
    if (!path || !tip || !oid(tip)) throw Error("branch.list");
    if (ref) inUse.add(ref);
    branches.push({
      ref,
      tip: /^0+$/.test(tip) ? null : oid(tip),
      upstream: ref ? (locals.get(ref)?.upstream ?? null) : null,
      checkoutDirectory: normalize(path),
    });
  }
  for (const [ref, local] of locals)
    if (!inUse.has(ref)) branches.push({ ref, ...local, checkoutDirectory: null });
  branches.sort(
    (a, b) =>
      ordinal(a.ref ?? "", b.ref ?? "") ||
      ordinal(a.checkoutDirectory ?? "", b.checkoutDirectory ?? ""),
  );
  return v.parse(BranchLocationsSchema, { branches });
}

async function validateRef(lease: Pick<DirectoryLease, "git">, name: string) {
  if (!name || name.includes("\0")) return null;
  const result = await lease.git(["check-ref-format", "--branch", name]);
  return result.exitCode === 0 && result.stdout.toString().replace(/\r?\n$/, "") === name
    ? name
    : null;
}
export async function validateBranchRef(lease: DirectoryLease, name: string) {
  return validateRef(lease, name);
}

function refused(
  commandId: CommandId,
  operation: "list" | "create" | "checkout" | "pull",
  reason: v.InferOutput<typeof BranchOperationRefusalSchema>["reason"],
) {
  return rejected(commandId, { kind: "gitRefused", operation, reason });
}

export async function createBranchInCheckout({
  lease,
  commandId,
  name: rawName,
  switchTo,
  hooks,
}: {
  lease: DirectoryLease;
  commandId: CommandId;
  name: string;
  switchTo: boolean;
  hooks: string;
}): Promise<CommandReceipt> {
  const name = await validateRef(lease, rawName);
  if (!name) return refused(commandId, "create", "invalidRef");
  const existing = await lease.git(["show-ref", "--verify", "--quiet", `refs/heads/${name}`]);
  if (existing.exitCode === 0) {
    if (switchTo && (await symbolicHead(lease)) === `refs/heads/${name}`)
      return receipt(commandId, { kind: "branchCreated", branch: await branchView(lease) });
    return refused(commandId, "create", "branchExists");
  }
  if (existing.exitCode !== 1) return refused(commandId, "create", "observationFailed");
  if (switchTo) {
    const created = await lease.git(["-c", hooks, "switch", "--create", name]);
    if (created.exitCode !== 0) return refused(commandId, "create", "branchUnavailable");
  } else {
    const current = await head(lease);
    if (!current) return refused(commandId, "create", "repositoryUnavailable");
    const created = await lease.git(["-c", hooks, "branch", "--", name, current]);
    if (created.exitCode !== 0) return refused(commandId, "create", "branchUnavailable");
  }
  const branch = switchTo
    ? await branchView(lease)
    : (await branchLocations(lease)).branches.find((item) => item.ref === `refs/heads/${name}`);
  return branch
    ? receipt(commandId, { kind: "branchCreated", branch })
    : refused(commandId, "create", "observationFailed");
}

export async function checkoutBranchInCheckout({
  lease,
  commandId,
  name: rawName,
  hooks,
}: {
  lease: DirectoryLease;
  commandId: CommandId;
  name: string;
  hooks: string;
}): Promise<CommandReceipt> {
  const name = await validateRef(lease, rawName);
  if (!name) return refused(commandId, "checkout", "invalidRef");
  const status = await lease.git(["status", "--porcelain=v2", "--branch", "-z"]);
  if (status.exitCode !== 0) return refused(commandId, "checkout", "observationFailed");
  const statusHeaders = status.stdout
    .toString()
    .split("\0")
    .filter((line) => line.startsWith("# "));
  const statusBranch = statusHeaders.find((line) => line.startsWith("# branch.head "))?.slice(14);
  const statusTip = statusHeaders.find((line) => line.startsWith("# branch.oid "))?.slice(13);
  const savedBranch = await symbolicHead(lease);
  const savedTip = await head(lease);
  if (
    !statusBranch ||
    !statusTip ||
    (savedBranch && statusBranch !== savedBranch.slice("refs/heads/".length)) ||
    (savedTip && statusTip !== savedTip) ||
    (statusTip === "(initial)" && savedTip !== null)
  )
    return refused(commandId, "checkout", "observationFailed");
  const local = await lease.git(["show-ref", "--verify", "--quiet", `refs/heads/${name}`]);
  const remote =
    local.exitCode === 1
      ? await lease.git(["show-ref", "--verify", "--quiet", `refs/remotes/${name}`])
      : null;
  const args =
    local.exitCode === 0
      ? ["switch", "--", name]
      : remote?.exitCode === 0
        ? ["switch", "--track", "--", name]
        : ["switch", "--", name];
  const switched = await lease.git(["-c", hooks, ...args]);
  if (switched.exitCode !== 0) {
    const message = switched.stderr.toString();
    const reason = /local changes|would be overwritten/i.test(message)
      ? "localChanges"
      : local.exitCode !== 0 && remote?.exitCode !== 0
        ? "branchUnavailable"
        : "observationFailed";
    return refused(commandId, "checkout", reason);
  }
  return receipt(commandId, { kind: "branchCheckedOut", branch: await branchView(lease) });
}

export async function pullFastForwardInCheckout({
  lease,
  commandId,
  hooks,
}: {
  lease: DirectoryLease;
  commandId: CommandId;
  hooks: string;
}): Promise<CommandReceipt> {
  const branch = await branchView(lease);
  if (!branch.ref || !branch.upstream) return refused(commandId, "pull", "upstreamUnavailable");
  const previousTip = branch.tip;
  const pulled = await lease.git(["-c", hooks, "pull", "--ff-only"], {}, Buffer.alloc(0), 300_000);
  if (pulled.exitCode !== 0) {
    const currentTip = await head(lease);
    const reason =
      currentTip !== previousTip
        ? "observationFailed"
        : /fast-forward|divergent/i.test(pulled.stderr.toString())
          ? "notFastForward"
          : "upstreamUnavailable";
    return refused(commandId, "pull", reason);
  }
  return receipt(commandId, {
    kind: "fastForwardPulled",
    previousTip,
    branch: await branchView(lease),
  });
}

function saveActualBranch(store: FirstSendStore, checkout: ResolvedCheckout, view: BranchView) {
  if (checkout.binding.binding.kind !== "managedWorktree" || !view.ref?.startsWith("refs/heads/"))
    return;
  const managed = readManaged(store.db, checkout.binding.binding.worktreeId);
  if (!managed || managed.claim.generation !== checkout.binding.binding.generation) return;
  managed.claim = { ...managed.claim, branch: view.ref.slice("refs/heads/".length) };
  saveManaged(store.db, managed);
}

async function withCheckoutLeaseForStore<T>(
  {
    store,
    actor,
    target,
    expectedGeneration,
    operationId,
  }: {
    store: FirstSendStore;
    actor: LocalActor;
    target: WorkspaceTarget;
    expectedGeneration: string;
    operationId: string;
  },
  operation: (checkout: CheckoutLease) => Promise<T>,
): Promise<T | null> {
  const authorizationTarget = workspaceAuthorizationTarget(target);
  if (
    actor.environmentId !== store.writer.environmentId ||
    !actor.allows("workspace.change", authorizationTarget)
  )
    return null;
  const resolved = resolveCheckout(store, target);
  if (!resolved || resolved.binding.binding.generation !== expectedGeneration) return null;
  const { binding } = resolved;
  const key = {
    environmentId: store.writer.environmentId,
    directoryId: binding.binding.directoryId,
    generation: binding.binding.generation,
    operationId,
  };
  return store.captures.writers.withDirectoryLease(key, async (lease) => {
    const current = resolveCheckout(store, target);
    if (
      !actor.allows("workspace.change", authorizationTarget) ||
      !current ||
      current.directory !== lease.path ||
      current.binding.binding.directoryId !== binding.binding.directoryId ||
      current.binding.binding.generation !== binding.binding.generation ||
      lease.revalidate(key) !== "current"
    )
      return null;
    const repository = await readText(lease, "rev-parse", "--show-toplevel");
    const currentHead = await head(lease);
    const currentSymbolicHead = await symbolicHead(lease);
    if (lease.revalidate(key) !== "current") return null;
    return operation({
      directory: lease.path,
      repository,
      stateDirectory: store.writer.stateDirectory,
      binding: current.binding,
      threadId: target.kind === "thread" ? target.threadId : null,
      resolveRepository: (remote) => store.services.forge.repository(remote),
      head: currentHead,
      symbolicHead: currentSymbolicHead,
      lease,
    });
  });
}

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
}): Promise<PublicationPreflight> {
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

export class BranchOperations {
  constructor(private readonly store: FirstSendStore) {}

  withCheckoutLease<T>(
    {
      actor,
      target,
      expectedGeneration,
    }: { actor: LocalActor; target: WorkspaceTarget; expectedGeneration: string },
    operation: (checkout: CheckoutLease) => Promise<T>,
  ) {
    return withCheckoutLeaseForStore(
      {
        store: this.store,
        actor,
        target,
        expectedGeneration,
        operationId: crypto.randomUUID(),
      },
      operation,
    );
  }

  readPublicationPreflight(input: {
    lease: CheckoutLease;
    step: GitStep;
    request: ForgePublish;
    intent: FrozenPublication;
  }) {
    return readPublicationPreflight(input);
  }

  async listBranches({
    actor,
    target,
    commandId,
  }: {
    actor: LocalActor;
    target: WorkspaceTarget;
    commandId: CommandId;
  }): Promise<CommandReceipt> {
    const parsed = v.parse(WorkspaceTargetSchema, target);
    const permission = workspaceAuthorizationTarget(parsed);
    if (
      actor.environmentId !== this.store.writer.environmentId ||
      !actor.allows("thread.view", permission)
    )
      return rejected(commandId, {
        kind: "missingPermission",
        permission: "thread.view",
        target: permission,
      });
    const checkout = resolveCheckout(this.store, parsed);
    if (!checkout) return rejected(commandId, { kind: "notFound" });
    try {
      const locations = await this.store.captures.writers.withDirectoryLease(
        {
          environmentId: this.store.writer.environmentId,
          directoryId: checkout.binding.binding.directoryId,
          generation: checkout.binding.binding.generation,
          operationId: commandId,
        },
        async (lease) =>
          resolveCheckout(this.store, target)?.directory === lease.path &&
          actor.allows("thread.view", permission)
            ? branchLocations(lease)
            : null,
      );
      if (!locations) return rejected(commandId, { kind: "invalidState" });
      return receipt(commandId, { kind: "branchesListed", locations });
    } catch {
      return refused(commandId, "list", "observationFailed");
    }
  }

  createBranch({ actor, commandId, status, ...payload }: BranchCommand & BranchCreate) {
    return this.mutate({
      actor,
      commandId,
      status,
      payload,
      operation: "create",
      method: REQUEST_METHODS.createBranch,
      run: ({ lease }) =>
        createBranchInCheckout({
          lease,
          commandId,
          name: payload.name,
          switchTo: payload.switchTo,
          hooks: privateHooks(this.store.writer.stateDirectory),
        }),
    });
  }
  checkoutBranch({ actor, commandId, status, ...payload }: BranchCommand & BranchCheckout) {
    return this.mutate({
      actor,
      commandId,
      status,
      payload,
      operation: "checkout",
      method: REQUEST_METHODS.checkoutBranch,
      run: ({ lease }) =>
        checkoutBranchInCheckout({
          lease,
          commandId,
          name: payload.name,
          hooks: privateHooks(this.store.writer.stateDirectory),
        }),
    });
  }
  pullFastForward({ actor, commandId, status, ...payload }: BranchCommand & BranchPullFastForward) {
    return this.mutate({
      actor,
      commandId,
      status,
      payload,
      operation: "pull",
      method: REQUEST_METHODS.pullFastForward,
      run: ({ lease }) =>
        pullFastForwardInCheckout({
          lease,
          commandId,
          hooks: privateHooks(this.store.writer.stateDirectory),
        }),
    });
  }
  private async mutate({
    actor,
    payload,
    commandId,
    method,
    operation,
    status,
    run,
  }: {
    actor: LocalActor;
    payload: BranchCheckout | BranchCreate | BranchPullFastForward;
    commandId: CommandId;
    method:
      | typeof REQUEST_METHODS.createBranch
      | typeof REQUEST_METHODS.checkoutBranch
      | typeof REQUEST_METHODS.pullFastForward;
    operation: "create" | "checkout" | "pull";
    status: StatusMutation | undefined;
    run(checkout: CheckoutLease): Promise<CommandReceipt>;
  }): Promise<CommandReceipt> {
    const { target } = payload;
    const authorizationTarget = workspaceAuthorizationTarget(target);
    const checked = checkCommand(
      { actor, transaction: this.store, commandId },
      method,
      payload,
      authorizationTarget,
    );
    if (checked.receipt) return checked.receipt;
    const checkout = resolveCheckout(this.store, target);
    if (!checkout) return rejected(commandId, { kind: "invalidState" });
    const result = await withCheckoutLeaseForStore(
      {
        store: this.store,
        actor,
        target,
        expectedGeneration: target.generation,
        operationId: commandId,
      },
      async (activeCheckout) => {
        const rechecked = checkCommand(
          { actor, transaction: this.store, commandId },
          method,
          payload,
          authorizationTarget,
        );
        if (rechecked.receipt) return rechecked.receipt;
        status?.beginDirectoryMutation(activeCheckout.directory);
        let changedCheckout = false;
        try {
          let operationResult: CommandReceipt;
          try {
            operationResult = await run(activeCheckout);
          } catch {
            operationResult = refused(commandId, operation, "observationFailed");
          }
          const actualBranch =
            operationResult.kind === "accepted" && "branch" in operationResult.result
              ? await branchView(activeCheckout.lease)
              : null;
          changedCheckout =
            operationResult.kind === "accepted" &&
            (operationResult.result.kind === "branchCheckedOut" ||
              operationResult.result.kind === "fastForwardPulled" ||
              (operationResult.result.kind === "branchCreated" &&
                operationResult.result.branch.checkoutDirectory === activeCheckout.directory));
          const committed = recordCommand(
            { actor, transaction: this.store, commandId },
            method,
            payload,
            authorizationTarget,
            () => {
              if (actualBranch) saveActualBranch(this.store, checkout, actualBranch);
              return operationResult;
            },
          );
          return committed;
        } finally {
          status?.finishDirectoryMutation(activeCheckout.directory, changedCheckout);
        }
      },
    );
    if (!result) return rejected(commandId, { kind: "invalidState" });
    return result;
  }
}

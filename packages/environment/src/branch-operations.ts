import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import * as v from "valibot";
import {
  BranchCreateSchema,
  BranchCheckoutSchema,
  BranchPullFastForwardSchema,
  BranchViewSchema,
  BranchLocationsSchema,
  type BranchOperationRefusalSchema,
  CommandReceiptSchema,
  DirectoryRecordSchema,
  ForgePublishSchema,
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
import type { DirectoryLease } from "./directory-lease";
import { gitAlternateDirectory, gitPath } from "./git-process";
import type { FirstSendStore } from "./first-send-store";
import { readProject, readThread } from "./first-send-store";
import { checkCommand, recordCommand, type LocalActor } from "./command-receipts";
import { FrozenPublicationSchema } from "./forge";
import { privateDirectory, privateHooks } from "./private-git";
import { readManaged, saveManaged } from "./worktree-storage";

type WorkspaceTargetValue = v.InferOutput<typeof WorkspaceTargetSchema>;
type WorkspaceTarget = WorkspaceTargetValue;
type FrozenPublication = import("./forge").FrozenPublication;
type ResolvedCheckout = {
  binding: v.InferOutput<typeof DirectoryRecordSchema>;
  directory: string;
};
export type CheckoutLease = {
  directory: string;
  repository: string;
  stateDirectory: string;
  binding: v.InferOutput<typeof DirectoryRecordSchema>;
  head: GitObjectId | null;
  symbolicHead: string | null;
  lease: DirectoryLease;
};
type GitStep = "branch" | "commit" | "push";
type PublicationPreflight = import("./forge").GitPreflight;
type StatusMutation = {
  begin(directory: string): void;
  finish(directory: string, changed: boolean): void;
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
  const checkedOut: { ref: string | null; tip: GitObjectId | null; directory: string }[] = [];
  for (const record of worktreeOutput.split("\0\0")) {
    if (!record) continue;
    const fields = record.split("\0");
    const path = fields.find((field) => field.startsWith("worktree "))?.slice("worktree ".length);
    const rawTip = fields.find((field) => field.startsWith("HEAD "))?.slice("HEAD ".length);
    const rawRef = fields.find((field) => field.startsWith("branch "))?.slice("branch ".length);
    if (!path || rawTip === undefined) throw Error("branch.list");
    checkedOut.push({ ref: rawRef ?? null, tip: oid(rawTip), directory: path });
  }

  const byRef = new Map<string, (typeof checkedOut)[number]>();
  for (const item of checkedOut) if (item.ref !== null) byRef.set(item.ref, item);
  const branches: BranchView[] = [...locals].map(([ref, value]) => ({
    ref,
    tip: value.tip,
    upstream: value.upstream,
    checkoutDirectory: byRef.get(ref)?.directory ?? null,
  }));
  for (const item of checkedOut)
    if (item.ref === null)
      branches.push({
        ref: null,
        tip: item.tip,
        upstream: null,
        checkoutDirectory: item.directory,
      });
  branches.sort(
    (a, b) =>
      ordinal(a.ref ?? "", b.ref ?? "") ||
      ordinal(a.checkoutDirectory ?? "", b.checkoutDirectory ?? ""),
  );
  return v.parse(BranchLocationsSchema, { branches });
}

async function validateRef(lease: Pick<DirectoryLease, "git">, name: string) {
  const result = await lease.git(["check-ref-format", "--branch", name]);
  return result.exitCode === 0 ? result.stdout.toString().trim() : null;
}
export async function validateBranchRef(lease: DirectoryLease, name: string) {
  return validateRef(lease, name);
}

function refused(
  commandId: CommandId,
  operation: "create" | "checkout" | "pull",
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
  if (existing.exitCode === 0) return refused(commandId, "create", "branchExists");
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
      head: currentHead,
      symbolicHead: currentSymbolicHead,
      lease,
    });
  });
}

export async function readPublicationPreflight({
  lease,
  step,
  request: rawRequest,
  intent: rawIntent,
}: {
  lease: CheckoutLease;
  step: GitStep;
  request: ForgePublish;
  intent: FrozenPublication;
}): Promise<PublicationPreflight> {
  const request = v.parse(ForgePublishSchema, rawRequest);
  const intent = v.parse(FrozenPublicationSchema, rawIntent);
  const git = lease.lease;
  if (
    lease.binding.binding.kind !== "managedWorktree" ||
    lease.binding.binding.worktreeId !== request.worktreeId
  )
    throw Error("publication.worktreeMismatch");
  if (git.revalidate(git.key) !== "current") throw Error("publication.leaseLost");
  const ref = `refs/heads/${request.source.name}`;
  const readRef = await git.git(["show-ref", "--verify", "--quiet", ref]);
  const refAbsent = readRef.exitCode === 1;
  if (readRef.exitCode !== 0 && !refAbsent) throw Error("publication.refUnreadable");
  const refOid = refAbsent ? null : oid(await readText(git, "rev-parse", "--verify", ref));
  if (!refAbsent && !refOid) throw Error("publication.refUnreadable");
  const actualRef = lease.symbolicHead;
  if (!actualRef?.startsWith("refs/heads/")) throw Error("publication.branchUnreadable");
  const actualBranch = { ...request.source, name: actualRef.slice("refs/heads/".length) };

  if (step === "branch") {
    if (!lease.head) throw Error("publication.headUnavailable");
    if (git.revalidate(git.key) !== "current") throw Error("publication.leaseLost");
    return {
      step,
      branch: actualBranch,
      worktreeId: lease.binding.binding.worktreeId,
      expectedBranchAbsent: refAbsent,
      checkoutParent: lease.head,
    };
  }
  if (step === "commit") {
    const selectedTree = await selectedTreeFor(lease, request, intent);
    if (git.revalidate(git.key) !== "current") throw Error("publication.leaseLost");
    return {
      step,
      worktreeId: lease.binding.binding.worktreeId,
      branch: actualBranch,
      refOid,
      symbolicHead: lease.symbolicHead,
      head: lease.head,
      selectedTree,
    };
  }

  const localTip = refOid;
  if (!localTip) throw Error("publication.headUnavailable");
  const upstream = actualRef
    ? await readText(git, "for-each-ref", "--format=%(upstream)", actualRef)
    : "";
  const remote = upstream.startsWith("refs/remotes/")
    ? (upstream.slice("refs/remotes/".length).split("/")[0] ?? "origin")
    : "origin";
  const direct = await git.git(["ls-remote", "--heads", remote, ref]);
  if (direct.exitCode !== 0) throw Error("publication.remoteUnreadable");
  const remoteLine = direct.stdout.toString().trim();
  let remoteTip: GitObjectId | null = null;
  if (remoteLine) {
    const [rawOid, foundRef] = remoteLine.split(/\s+/);
    const foundTip = rawOid ? oid(rawOid) : null;
    if (foundRef !== ref || !foundTip) throw Error("publication.remoteUnreadable");
    remoteTip = foundTip;
  }
  let fastForward = remoteTip === null;
  if (remoteTip) {
    const ancestor = await git.git(["merge-base", "--is-ancestor", remoteTip, localTip]);
    if (ancestor.exitCode === 0) fastForward = true;
    else if (ancestor.exitCode === 1) fastForward = false;
    else throw Error("publication.ancestryUnreadable");
  }
  if (git.revalidate(git.key) !== "current") throw Error("publication.leaseLost");
  return { step, branch: actualBranch, remoteTip, localTip, fastForward };
}

async function selectedTreeFor(
  checkout: CheckoutLease,
  request: ForgePublish,
  intent: FrozenPublication,
): Promise<GitObjectId> {
  if (!request.commit) return intent.selectedTree;
  const parent = checkout.head;
  const tmp = mkdtempSync(join(checkout.stateDirectory, "publication-preflight-"));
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
      ["read-tree", ...(parent ? [parent] : ["--empty"])],
      env,
    );
    if (readTree.exitCode !== 0) throw Error("publication.selectionUnreadable");
    const paths = request.commit.paths;
    const add = await checkout.lease.git(
      ["add", "-A", "--pathspec-from-file=-", "--pathspec-file-nul"],
      env,
      Buffer.from(paths.join("\0") + "\0"),
    );
    if (add.exitCode !== 0) throw Error("publication.selectionUnreadable");
    const written = await checkout.lease.git(["write-tree"], env);
    const selectedTree = written.exitCode === 0 ? oid(written.stdout.toString()) : null;
    if (!selectedTree) throw Error("publication.selectionUnreadable");
    if ((await head(checkout.lease)) !== parent) throw Error("publication.headChanged");
    return selectedTree;
  } finally {
    rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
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
    if (!actor.allows("thread.view", permission))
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
        (lease) => branchLocations(lease),
      );
      if (!locations) return rejected(commandId, { kind: "invalidState" });
      return receipt(commandId, { kind: "branchesListed", locations });
    } catch {
      return refused(commandId, "checkout", "observationFailed");
    }
  }

  createBranch({
    actor,
    payload: rawPayload,
    commandId,
    status,
  }: {
    actor: LocalActor;
    payload: unknown;
    commandId: CommandId;
    status?: StatusMutation;
  }): Promise<CommandReceipt> {
    const payload = v.parse(BranchCreateSchema, rawPayload);
    return this.mutate({
      actor,
      commandId,
      method: REQUEST_METHODS.createBranch,
      payload,
      operation: "create",
      status,
      run: (checkout) =>
        createBranchInCheckout({
          lease: checkout.lease,
          commandId,
          name: payload.name,
          switchTo: payload.switchTo,
          hooks: privateHooks(this.store.writer.stateDirectory),
        }),
    });
  }

  checkoutBranch({
    actor,
    payload: rawPayload,
    commandId,
    status,
  }: {
    actor: LocalActor;
    payload: unknown;
    commandId: CommandId;
    status?: StatusMutation;
  }): Promise<CommandReceipt> {
    const payload = v.parse(BranchCheckoutSchema, rawPayload);
    return this.mutate({
      actor,
      commandId,
      method: REQUEST_METHODS.checkoutBranch,
      payload,
      operation: "checkout",
      status,
      run: (checkout) =>
        checkoutBranchInCheckout({
          lease: checkout.lease,
          commandId,
          name: payload.name,
          hooks: privateHooks(this.store.writer.stateDirectory),
        }),
    });
  }

  pullFastForward({
    actor,
    payload: rawPayload,
    commandId,
    status,
  }: {
    actor: LocalActor;
    payload: unknown;
    commandId: CommandId;
    status?: StatusMutation;
  }): Promise<CommandReceipt> {
    const payload = v.parse(BranchPullFastForwardSchema, rawPayload);
    return this.mutate({
      actor,
      commandId,
      method: REQUEST_METHODS.pullFastForward,
      payload,
      operation: "pull",
      status,
      run: (checkout) =>
        pullFastForwardInCheckout({
          lease: checkout.lease,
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
    payload: unknown;
    commandId: CommandId;
    method:
      | typeof REQUEST_METHODS.createBranch
      | typeof REQUEST_METHODS.checkoutBranch
      | typeof REQUEST_METHODS.pullFastForward;
    operation: "create" | "checkout" | "pull";
    status: StatusMutation | undefined;
    run(checkout: CheckoutLease): Promise<CommandReceipt>;
  }): Promise<CommandReceipt> {
    const target: WorkspaceTarget =
      method === REQUEST_METHODS.createBranch
        ? v.parse(BranchCreateSchema, payload).target
        : method === REQUEST_METHODS.checkoutBranch
          ? v.parse(BranchCheckoutSchema, payload).target
          : v.parse(BranchPullFastForwardSchema, payload).target;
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
        status?.begin(activeCheckout.directory);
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
          changedCheckout =
            operationResult.kind === "accepted" &&
            (operationResult.result.kind === "branchCheckedOut" ||
              operationResult.result.kind === "fastForwardPulled" ||
              (operationResult.result.kind === "branchCreated" &&
                operationResult.result.branch.checkoutDirectory === activeCheckout.directory));
          return committed;
        } finally {
          status?.finish(activeCheckout.directory, changedCheckout);
        }
      },
    );
    if (!result) return rejected(commandId, { kind: "invalidState" });
    return result;
  }
}

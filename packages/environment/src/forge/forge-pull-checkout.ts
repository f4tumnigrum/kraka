import * as v from "valibot";
import {
  CommandReceiptSchema,
  GitObjectIdSchema,
  REQUEST_METHODS,
  workspaceAuthorizationTarget,
  type CommandId,
  type CommandReceipt,
  type ForgePullCheckout,
  type ForgePullCheckoutRequest,
  type ForgeRemote,
} from "@kraka/protocol";
import type { CheckoutLease } from "../git/branch-operations";
import { checkCommand, recordCommand, type LocalActor } from "../store/command-receipts";
import type { FirstSendStore } from "../store/first-send-store";
import { privateHooks, writerGitPaths } from "../git/private-git";

const FETCH_TIMEOUT_MS = 300_000;
type StatusMutation = {
  beginDirectoryMutation(directory: string): void;
  finishDirectoryMutation(directory: string, changed: boolean): void;
};
type Refusal = Extract<ForgePullCheckout, { kind: "refused" }>["reason"];
const refused = (reason: Refusal): ForgePullCheckout => ({ kind: "refused", reason });

/**
 * Fetches the pull request's own ref into this writer's private namespace, confirms it is the
 * pinned commit, and only then moves the checkout to that commit with a detached HEAD.
 */
export async function checkoutPinnedPull(
  checkout: CheckoutLease,
  environmentId: string,
  remote: ForgeRemote["name"],
  { pull, headOid }: Pick<ForgePullCheckoutRequest, "pull" | "headOid">,
): Promise<ForgePullCheckout> {
  const git = checkout.lease;
  const hooks = privateHooks(checkout.stateDirectory);
  const { writer } = writerGitPaths(checkout.stateDirectory, environmentId);
  const changes = await git.git(["status", "--porcelain=v1", "-z", "--untracked-files=no"]);
  if (changes.exitCode !== 0) return refused("checkoutFailed");
  if (changes.stdout.length > 0) return refused("localChanges");
  const ref = `refs/kraka/pulls/${writer}/${pull.number}`;
  const fetched = await git.git(
    [
      "-c",
      hooks,
      "fetch",
      "--no-tags",
      "--no-recurse-submodules",
      "--no-write-fetch-head",
      remote,
      `+refs/pull/${pull.number}/head:${ref}`,
    ],
    {},
    Buffer.alloc(0),
    FETCH_TIMEOUT_MS,
  );
  if (fetched.exitCode !== 0) return refused("sourceUnreadable");
  const source = await git.git(["rev-parse", "--verify", "--quiet", ref + "^{commit}"]);
  if (source.exitCode !== 0) return refused("sourceUnreadable");
  if (source.stdout.toString().trim() !== headOid) return refused("sourceChanged");
  const switched = await git.git(["-c", hooks, "switch", "--detach", headOid]);
  if (switched.exitCode !== 0)
    return refused(
      /local changes|would be overwritten/i.test(switched.stderr.toString())
        ? "localChanges"
        : "checkoutFailed",
    );
  const head = await git.git(["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]);
  const actual = v.safeParse(GitObjectIdSchema, head.stdout.toString().trim());
  if (head.exitCode !== 0 || !actual.success || actual.output !== headOid)
    return refused("checkoutFailed");
  return { kind: "checkedOut", pull, headOid, path: checkout.directory, head: actual.output };
}

/**
 * Viewing the project lets the device read the pull request. Moving the thread's checkout also
 * needs workspace change on the thread. Only an outcome reached inside the directory lease is
 * recorded, so a read that never touched the checkout can be asked again under the same ID.
 */
export async function checkoutPull({
  store,
  actor,
  commandId,
  status,
  request,
}: {
  store: FirstSendStore;
  actor: LocalActor;
  commandId: CommandId;
  status?: StatusMutation;
  request: ForgePullCheckoutRequest;
}): Promise<CommandReceipt> {
  const method = REQUEST_METHODS.checkoutForgePull;
  const target = workspaceAuthorizationTarget(request.target);
  const context = { actor, transaction: store, commandId };
  const additional = [...method.additionalPermissions];
  const rejected = (kind: "notFound" | "invalidState"): CommandReceipt => ({
    kind: "rejected",
    commandId,
    failure: { kind },
  });
  const accepted = (checkout: ForgePullCheckout) =>
    v.parse(CommandReceiptSchema, {
      kind: "accepted",
      commandId,
      result: { kind: "forgePullCheckout", checkout },
    });
  const checked = checkCommand(context, method, request, target, additional);
  if (checked.receipt) return checked.receipt;
  const pinned = await store.services.pulls.pinPull({ actor, ...request });
  if (!pinned) return rejected("notFound");
  if (pinned.kind !== "pinned") return accepted(pinned);
  const result = await store.services.branches.withCheckoutLease(
    { actor, target: request.target, expectedGeneration: request.target.generation },
    async (checkout) => {
      const again = checkCommand(context, method, request, target, additional);
      if (again.receipt) return again.receipt;
      const record = (outcome: ForgePullCheckout) =>
        recordCommand(
          context,
          method,
          request,
          target,
          () => ({ kind: "forgePullCheckout", checkout: outcome }),
          additional,
        );
      if (checkout.binding.projectId !== request.projectId) return record(refused("wrongProject"));
      status?.beginDirectoryMutation(checkout.directory);
      let changed = false;
      try {
        let outcome: ForgePullCheckout;
        try {
          outcome = await checkoutPinnedPull(
            checkout,
            store.writer.environmentId,
            pinned.remote,
            request,
          );
        } catch {
          outcome = refused("checkoutFailed");
        }
        changed = outcome.kind === "checkedOut";
        return record(outcome);
      } finally {
        status?.finishDirectoryMutation(checkout.directory, changed);
      }
    },
  );
  return result ?? rejected("invalidState");
}

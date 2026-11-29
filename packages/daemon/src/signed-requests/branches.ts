import {
  workspaceAuthorizationTarget,
  type BranchCreate,
  type CommandReceipt,
} from "@kraka/protocol";
import type { Handler, RequestContext } from "./context";

type BranchRequest =
  | "git.listBranches"
  | "git.createBranch"
  | "git.checkoutBranch"
  | "git.pullFastForward";

function reject(request: Parameters<Handler<BranchRequest>>[0], kind: "notFound"): CommandReceipt {
  return { kind: "rejected", commandId: request.commandId, failure: { kind } };
}

export const branches: Handler<BranchRequest> = (request, context) => {
  if (request.method === "git.listBranches") {
    if (!("target" in request.payload)) return reject(request, "notFound");
    return list(request, context, request.payload.target);
  }
  return mutate(request, context);
};

function list(
  request: Extract<Parameters<Handler<BranchRequest>>[0], { method: "git.listBranches" }>,
  context: RequestContext,
  target: BranchCreate["target"],
) {
  const authorizationTarget = workspaceAuthorizationTarget(target);
  const allowed = () =>
    context.active() && context.principal.allows("thread.view", authorizationTarget);
  const job = context.store.services.branches.listBranches({
    actor: context.principal,
    target,
    commandId: request.commandId,
  });
  void job.then(
    (receipt) => {
      if (!context.active()) return;
      if (receipt.kind === "accepted" && !allowed()) {
        context.peer.control({
          kind: "rejected",
          commandId: request.commandId,
          failure: { kind: "notFound" },
        });
      } else context.disclose(receipt, allowed);
      context.wake();
    },
    () => context.failed(request.commandId),
  );
}

function mutate(
  request: Exclude<Parameters<Handler<BranchRequest>>[0], { method: "git.listBranches" }>,
  context: RequestContext,
) {
  const target = request.payload.target;
  const authorizationTarget = workspaceAuthorizationTarget(target);
  const operation = context.store.services.branches;
  const status = {
    begin: (directory: string) => context.gitStatus.beginDirectoryMutation(directory),
    finish: (directory: string, changed: boolean) =>
      context.gitStatus.finishDirectoryMutation(directory, changed),
  };
  const execute =
    request.method === "git.createBranch"
      ? operation.createBranch({
          actor: context.principal,
          payload: request.payload,
          commandId: request.commandId,
          status,
        })
      : request.method === "git.checkoutBranch"
        ? operation.checkoutBranch({
            actor: context.principal,
            payload: request.payload,
            commandId: request.commandId,
            status,
          })
        : operation.pullFastForward({
            actor: context.principal,
            payload: request.payload,
            commandId: request.commandId,
            status,
          });
  const allowed = () =>
    context.active() && context.principal.allows("workspace.change", authorizationTarget);
  void execute.then(
    (receipt) => {
      if (!context.active()) return;
      if (receipt.kind === "accepted" && !allowed()) {
        context.peer.control({
          kind: "rejected",
          commandId: request.commandId,
          failure: { kind: "notFound" },
        });
      } else context.disclose(receipt, allowed);
      context.wake();
    },
    () => context.failed(request.commandId),
  );
}

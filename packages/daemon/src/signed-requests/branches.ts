import { workspaceAuthorizationTarget, type SignedRequest } from "@kraka/protocol";
import type { Handler } from "./context";

type Method =
  | "git.listBranches"
  | "git.createBranch"
  | "git.checkoutBranch"
  | "git.pullFastForward";
export const branches: Handler<Method> = (req, context) => {
  const service = context.store.services.branches;
  const { principal: actor, gitStatus: status } = context;
  const { commandId } = req;
  const target = workspaceAuthorizationTarget(req.payload.target);
  const permission = req.method === "git.listBranches" ? "thread.view" : "workspace.change";
  const allowed = () => context.active() && actor.allows(permission, target);
  function execute(request: Extract<SignedRequest, { method: Method }>) {
    switch (request.method) {
      case "git.listBranches":
        return service.listBranches({ actor, commandId, ...request.payload });
      case "git.createBranch":
        return service.createBranch({ actor, commandId, status, ...request.payload });
      case "git.checkoutBranch":
        return service.checkoutBranch({ actor, commandId, status, ...request.payload });
      case "git.pullFastForward":
        return service.pullFastForward({ actor, commandId, status, ...request.payload });
    }
  }
  void execute(req).then(
    (result) => {
      if (!context.active()) return;
      if (result.kind === "accepted" && allowed()) context.disclose(result, allowed);
      else
        context.peer.control(
          result.kind === "accepted"
            ? { kind: "rejected", commandId, failure: { kind: "notFound" } }
            : result,
        );
      context.wake();
    },
    () => context.failed(commandId),
  );
};

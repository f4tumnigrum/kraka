import type { CommandReceipt, SignedRequest } from "@kraka/protocol";
import type { RequestContext } from "./context";
type UpgradeRequest = Extract<SignedRequest, { method: "environment.upgrade" }>;

export function upgrade(request: UpgradeRequest, context: RequestContext): CommandReceipt | void {
  if (!context.upgradeEnvironment)
    return {
      kind: "rejected",
      commandId: request.commandId,
      failure: { kind: "unsupported" },
    };
  void context
    .upgradeEnvironment(context.principal, request)
    .then((receipt) => {
      const allowed = () =>
        context.active() &&
        context.principal.allows("environment.upgrade", {
          kind: "environment",
          environmentId: context.store.writer.environmentId,
        });
      if (allowed()) {
        context.disclose(receipt, allowed);
        context.wake();
      }
    })
    .catch(() => context.failed(request.commandId));
}

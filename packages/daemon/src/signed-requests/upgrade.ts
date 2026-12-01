import type { CommandReceipt, SignedRequest } from "@kraka/protocol";
import { plain, type SourceContext } from "./context";

/** An upgrade is what a writer that stopped accepting is waiting for. */
export const upgradeTraits = { ...plain, whileNotAccepting: "served" } as const;
type UpgradeRequest = Extract<SignedRequest, { method: "environment.upgrade" }>;

export function upgrade(request: UpgradeRequest, context: SourceContext): CommandReceipt | void {
  if (!context.upgradeEnvironment)
    return {
      kind: "rejected",
      commandId: request.commandId,
      failure: { kind: "unsupported" },
    };
  void context
    .upgradeEnvironment(context.principal, request)
    .then((receipt) => {
      if (!context.active()) return;
      // Staging an upgrade takes a while, and the requester may lose the permission under it.
      const allowed = () =>
        context.active() &&
        context.principal.allows("environment.upgrade", {
          kind: "environment",
          environmentId: context.store.writer.environmentId,
        });
      context.settle(receipt, allowed);
      context.wake();
    })
    .catch(() => context.failed(request.commandId));
}

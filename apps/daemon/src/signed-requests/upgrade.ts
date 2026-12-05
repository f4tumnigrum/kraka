import type { CommandReceipt, SignedRequest } from "@kraka/protocol";
import { plain, type SourceContext } from "./context";

export const upgradeTraits = { ...plain, whileNotAccepting: "served" } as const;
type UpgradeRequest = Extract<SignedRequest, { method: "environment.upgrade" }>;

export function upgrade(request: UpgradeRequest, context: SourceContext): CommandReceipt | void {
  if (!context.upgradeEnvironment)
    return {
      kind: "rejected",
      commandId: request.commandId,
      failure: { kind: "unsupported" },
    };
  const environment = {
    kind: "environment" as const,
    environmentId: context.store.writer.environmentId,
  };
  if (!context.principal.allows("environment.upgrade", environment))
    return {
      kind: "rejected",
      commandId: request.commandId,
      failure: {
        kind: "missingPermission",
        permission: "environment.upgrade",
        target: environment,
      },
    };
  void context
    .upgradeEnvironment(context.principal, request)
    .then((receipt) => {
      if (!context.active()) return;
      const allowed = () =>
        context.active() && context.principal.allows("environment.upgrade", environment);
      context.settle(receipt, allowed);
      context.wake();
    })
    .catch(() => context.failed(request.commandId));
}

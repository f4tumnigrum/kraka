import { attachmentOffer } from "./attachments";
import {
  plain,
  type Handler,
  type RouteTraits,
  type SourceContext,
  type SourceHandler,
} from "./context";
import { readProject, type LocalActor } from "@kraka/environment";
import {
  CATALOG_CHANGES_MINOR,
  EXECUTOR_EDIT_MINOR,
  EXECUTOR_ENABLE_MINOR,
  EXECUTOR_SETUP_MINOR,
  LINK_FACTS_MINOR,
  REQUEST_METHODS,
  executorRefreshedForProtocol,
  type CommandReceipt,
} from "@kraka/protocol";

export const loginTraits = { ...plain, recheck: "beforeEverySend" } as const;
export const startTraits = {
  ...plain,
  needs: { offer: attachmentOffer, when: (m) => m.payload.content.attachments.length > 0 },
} as const satisfies RouteTraits<"thread.start">;

export function requester(c: SourceContext): LocalActor {
  const { store, host } = c;
  return {
    ...c.principal,
    allows: c.scopedTo((permission, target) => {
      if (c.loginSession?.active() === false) return false;
      if (target.kind === "project") {
        if (readProject(store.db, target.projectId)?.environmentId !== host.identity.id)
          return false;
        host.store.provisionProject(target.projectId);
      }
      return !!host.store.ceiling(c.principal.id, target, permission);
    }),
  };
}

export const executor: SourceHandler<"executor.configure" | "executor.refresh" | "thread.start"> = (
  req,
  c,
) => {
  const { store, executors } = c;
  const actor = requester(c);
  const ctx = { actor, commandId: req.commandId, transaction: store };
  const projectId =
    req.method === "executor.refresh" || req.method === "thread.start"
      ? req.payload.projectId
      : null;
  const target = projectId
    ? { kind: "project" as const, projectId }
    : { kind: "environment" as const, environmentId: actor.environmentId };
  const allowed = () =>
    actor.allows(
      req.method === "executor.refresh"
        ? REQUEST_METHODS.refreshExecutor.permission
        : req.method === "thread.start"
          ? "thread.send"
          : "settings.change",
      target,
    );
  const execute = async (): Promise<CommandReceipt> => {
    if (req.method === "thread.start") return c.startThread(actor, req);
    if (req.method === "executor.configure") return executors.configure(ctx, req.payload);
    if (req.payload.projectId === null && req.protocolVersion.minor < LINK_FACTS_MINOR)
      return { kind: "rejected", commandId: req.commandId, failure: { kind: "unsupported" } };
    return executors.refresh(ctx, req.payload, c.owner);
  };
  void executors.track(execute()).then(
    (receipt) => {
      if (!c.active()) return;
      c.settle(
        receipt.kind === "accepted" && receipt.result.kind === "executorRefreshed"
          ? {
              ...receipt,
              result: executorRefreshedForProtocol(receipt.result, req.protocolVersion.minor),
            }
          : receipt.kind === "rejected" &&
              receipt.failure.kind === "executorDisabled" &&
              req.protocolVersion.minor < EXECUTOR_ENABLE_MINOR
            ? { ...receipt, failure: { kind: "invalidState" } }
            : receipt,
        allowed,
      );
      c.wake();
    },
    () => c.failed(req.commandId),
  );
};

export const executorLogin: Handler<
  "executor.startLogin" | "executor.readLogin" | "executor.cancelLogin"
> = (req, c) => {
  const { loginSession, store, executors } = c;
  const actor = requester(c);
  const ctx = { actor, commandId: req.commandId, transaction: store };
  const target = { kind: "environment" as const, environmentId: actor.environmentId };
  const allowed = () => actor.allows("settings.change", target);
  const execute = async (): Promise<CommandReceipt> =>
    executors.login.command(ctx, loginSession, req);
  void executors.track(execute()).then(
    (receipt) => {
      if (!c.active()) return;
      c.settle(receipt, allowed, () => {
        const result = receipt.kind === "accepted" ? receipt.result : null;
        return (
          allowed() &&
          (result?.kind !== "instanceLogin" ||
            !result.interaction ||
            store.services.logins.read(
              result.flowId,
              result.instanceId,
              loginSession.id,
              executors.clock.now(),
            )?.phase === result.phase)
        );
      });
      c.wake();
    },
    () => c.failed(req.commandId),
  );
};

export const executorList: Handler<"executor.list"> = (req, c) => {
  const { commandId } = req;
  if (req.protocolVersion.minor < CATALOG_CHANGES_MINOR)
    return { kind: "rejected", commandId, failure: { kind: "unsupported" } };
  const allowed = () => c.allowsSomewhere("thread.view");
  if (!allowed())
    return {
      kind: "rejected",
      commandId,
      failure: {
        kind: "missingPermission",
        target: { kind: "environment", environmentId: c.host.identity.id },
        permission: "thread.view",
      },
    };
  c.disclose(
    {
      kind: "accepted",
      commandId,
      result: {
        kind: "executorList",
        executors: c.executors.list(c.principal.id, c.owner).map(({ setup, ...listing }) => {
          if (req.protocolVersion.minor < EXECUTOR_SETUP_MINOR || !setup) return listing;
          if (req.protocolVersion.minor >= EXECUTOR_EDIT_MINOR) return { ...listing, setup };
          const { settings: _, ...earlier } = setup;
          return { ...listing, setup: earlier };
        }),
      },
    },
    allowed,
  );
};

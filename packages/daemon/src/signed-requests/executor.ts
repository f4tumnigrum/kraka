import { attachmentOffer } from "./attachments";
import {
  plain,
  type Handler,
  type RouteTraits,
  type SourceContext,
  type SourceHandler,
} from "./context";
import { readProject, type LocalActor } from "@kraka/environment";
import { REQUEST_METHODS, type CommandReceipt } from "@kraka/protocol";

/** A login receipt can carry the interaction of a live flow. It is rechecked before every send. */
export const loginTraits = { ...plain, recheck: "beforeEverySend" } as const;
export const startTraits = {
  ...plain,
  needs: { offer: attachmentOffer, when: (m) => m.payload.content.attachments.length > 0 },
} as const satisfies RouteTraits<"thread.start">;

/**
 * The requester as an actor on this environment and its projects. The check is a device's: it
 * holds while the device's session does, and it gives a project its row in the access store
 * before it asks about one.
 */
function requester(c: SourceContext): LocalActor {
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

/** The three methods any source sends: configure an instance, probe it again, start a thread. */
export const executor: SourceHandler<"executor.configure" | "executor.refresh" | "thread.start"> = (
  req,
  c,
) => {
  const { store, executors } = c;
  const actor = requester(c);
  const ctx = { actor, commandId: req.commandId, transaction: store };
  const target =
    req.method === "executor.refresh" || req.method === "thread.start"
      ? { kind: "project" as const, projectId: req.payload.projectId }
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
    return executors.refresh(ctx, req.payload, c.owner);
  };
  void executors.track(execute()).then(
    (receipt) => {
      if (!c.active()) return;
      c.settle(receipt, allowed);
      c.wake();
    },
    () => c.failed(req.commandId),
  );
};

/**
 * The three login methods. Only a device sends them through here: a login flow belongs to the
 * session that started it, and the receipt of a live flow carries its interaction to that
 * session alone.
 */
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

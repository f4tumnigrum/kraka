import { readProject, type LocalActor } from "@kraka/environment";
import type { CommandReceipt } from "@kraka/protocol";
import { nativeSessionImports } from "../executor/native-sessions";
import type { Handler } from "./context";

export const nativeSessions: Handler<
  "executor.listNativeSessions" | "executor.importNativeSession"
> = (req, c) => {
  const { loginSession, store, host, executors } = c;
  const actor: LocalActor = {
    ...c.principal,
    allows: (permission, target) => {
      if (!loginSession.active()) return false;
      if (target.kind === "project") {
        if (readProject(store.db, target.projectId)?.environmentId !== host.identity.id)
          return false;
        host.store.provisionProject(target.projectId);
      }
      return !!host.store.ceiling(c.principal.id, target, permission);
    },
  };
  const target = { kind: "project" as const, projectId: req.payload.projectId };
  const right = req.method === "executor.listNativeSessions" ? "thread.view" : "thread.send";
  const allowed = () => actor.allows(right, target);
  const service = nativeSessionImports(store, executors);
  const work: Promise<CommandReceipt> =
    req.method === "executor.listNativeSessions"
      ? service.listNativeSessions({ principal: actor, commandId: req.commandId, ...req.payload })
      : service
          .importNativeSession({ principal: actor, commandId: req.commandId, ...req.payload })
          .then((result) => result.receipt);
  void executors.track(work).then(
    (receipt) => {
      if (!c.active()) return;
      if (receipt.kind === "accepted" && allowed()) c.disclose(receipt, allowed);
      else
        c.peer.control(
          receipt.kind === "accepted"
            ? { kind: "rejected", commandId: req.commandId, failure: { kind: "notFound" } }
            : receipt,
        );
      c.wake();
    },
    () => c.failed(req.commandId),
  );
};

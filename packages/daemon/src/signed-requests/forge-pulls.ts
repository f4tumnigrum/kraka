import type { CommandReceipt, RequestResult } from "@kraka/protocol";
import { checkoutPull } from "@kraka/environment";
import type { Handler } from "./context";

type Method =
  | "forge.pulls"
  | "forge.pull"
  | "forge.pullChecks"
  | "forge.pullPage"
  | "forge.pullFile"
  | "forge.checkoutPull";
/** Reads need view on the project. A checkout also needs workspace change on its thread. */
export const forgePulls: Handler<Method> = (req, context) => {
  const { commandId } = req;
  const { principal: actor, store } = context;
  const { pulls } = store.services;
  const project = { kind: "project", projectId: req.payload.projectId } as const;
  const allowed = () =>
    context.active() &&
    actor.allows("thread.view", project) &&
    (req.method !== "forge.checkoutPull" ||
      actor.allows("workspace.change", {
        kind: "thread",
        threadId: req.payload.target.threadId,
      }));
  const denied: CommandReceipt = { kind: "rejected", commandId, failure: { kind: "notFound" } };
  const accept = (result: RequestResult): CommandReceipt => ({
    kind: "accepted",
    commandId,
    result,
  });
  async function execute(): Promise<CommandReceipt> {
    if (!actor.allows("thread.view", project)) return denied;
    switch (req.method) {
      case "forge.pulls": {
        const list = await pulls.listPulls({ actor, ...req.payload });
        return list ? accept({ kind: "forgePulls", list }) : denied;
      }
      case "forge.pull": {
        const pull = await pulls.readPull({ actor, ...req.payload });
        return pull ? accept({ kind: "forgePull", pull }) : denied;
      }
      case "forge.pullChecks": {
        const checks = await pulls.readPullChecks({ actor, ...req.payload });
        return checks ? accept({ kind: "forgePullChecks", checks }) : denied;
      }
      case "forge.pullPage": {
        const page = await pulls.readPullPage({ actor, ...req.payload });
        return page ? accept({ kind: "forgePullPage", page }) : denied;
      }
      case "forge.pullFile": {
        const file = await pulls.readPullFile({
          actor,
          owner: context.loginSession.owner,
          ...req.payload,
        });
        return file ? accept({ kind: "forgePullFile", file }) : denied;
      }
      case "forge.checkoutPull":
        return checkoutPull({
          store,
          actor,
          commandId,
          status: context.gitStatus,
          request: req.payload,
        });
    }
  }
  void execute().then(
    (receipt) => {
      if (!context.active()) return;
      if (receipt.kind === "accepted" && allowed()) context.disclose(receipt, allowed);
      else context.peer.control(receipt.kind === "accepted" ? denied : receipt);
      context.wake();
    },
    () => context.failed(commandId),
  );
};

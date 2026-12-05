import {
  PROJECT_ADDING_MINOR,
  workspaceAuthorizationTarget,
  type CommandReceipt,
} from "@kraka/protocol";
import { hostEditor } from "../host/host-editor";
import type { Handler } from "./context";

type Method =
  | "host.listDirectory"
  | "workspace.list"
  | "workspace.readFile"
  | "workspace.search"
  | "workspace.writeFile"
  | "workspace.openEditor";
export const workspaceFiles: Handler<Method> = (req, context) => {
  const service = context.store.services.workspaceFiles;
  const { principal: actor } = context;
  const { commandId } = req;
  const allowed =
    req.method === "host.listDirectory"
      ? () => context.active() && context.allowsEnvironmentView()
      : () =>
          context.active() &&
          actor.allows("thread.view", workspaceAuthorizationTarget(req.payload.target));
  function execute(): CommandReceipt | Promise<CommandReceipt> {
    switch (req.method) {
      case "host.listDirectory":
        return service.listHost(
          { actor, commandId, ...req.payload },
          req.protocolVersion.minor >= PROJECT_ADDING_MINOR,
        );
      case "workspace.list":
        return service.list({ actor, commandId, ...req.payload });
      case "workspace.readFile":
        return service.read({ actor, commandId, ...req.payload });
      case "workspace.search":
        return service.search({ actor, commandId, ...req.payload });
      case "workspace.writeFile":
        return service.write({ actor, commandId, ...req.payload });
      case "workspace.openEditor":
        return service.openEditor({
          actor,
          commandId,
          launcher: hostEditor(context.store.writer.stateDirectory),
          ...req.payload,
        });
    }
  }
  void Promise.resolve()
    .then(execute)
    .then(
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

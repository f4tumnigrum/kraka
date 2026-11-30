import { registerProject } from "@kraka/environment";
import type { CommandReceipt, SignedRequest } from "@kraka/protocol";
import type { Handler } from "./context";

type Method =
  | "project.register"
  | "project.initialize"
  | "project.create"
  | "project.clone"
  | "project.creation"
  | "project.cancelCreation"
  | "project.list"
  | "project.scratch";
const permissions = {
  "project.register": "workspace.change",
  "project.initialize": "workspace.change",
  "project.create": "workspace.change",
  "project.clone": "workspace.change",
  "project.creation": "thread.view",
  "project.cancelCreation": "workspace.change",
  "project.scratch": "thread.send",
} as const;
export const projects: Handler<Method> = (req, context) => {
  const service = context.store.services.projects;
  const { principal: actor, store } = context;
  const { commandId } = req;
  const environment = { kind: "environment" as const, environmentId: actor.environmentId };
  /**
   * The scope an answer is disclosed under, checked again while it is on its way. A project list
   * is judged by the projects it holds: each must still be visible to the reader. Every other
   * method keeps its right at the environment.
   */
  function disclosure(result: CommandReceipt) {
    if (req.method !== "project.list")
      return () => context.active() && actor.allows(permissions[req.method], environment);
    const listed =
      result.kind === "accepted" && result.result.kind === "projectList"
        ? result.result.projects.map((project) => project.id)
        : [];
    return () =>
      context.active() &&
      listed.every((projectId) => actor.allows("thread.view", { kind: "project", projectId }));
  }
  const ctx = { actor, commandId, transaction: store };
  async function execute(
    request: Extract<SignedRequest, { method: Method }>,
  ): Promise<CommandReceipt> {
    switch (request.method) {
      case "project.register":
        return registerProject({
          ...ctx,
          environmentId: actor.environmentId,
          ...request.payload,
        });
      case "project.initialize":
        return service.initialize(ctx, request.payload);
      case "project.create":
        return service.create(ctx, request.payload);
      case "project.clone":
        return service.clone(ctx, request.payload);
      case "project.creation":
        return service.read(actor, commandId, request.payload);
      case "project.cancelCreation":
        return service.cancel(ctx, request.payload);
      case "project.list":
        return service.list(actor, commandId);
      case "project.scratch":
        return service.scratch(ctx);
    }
  }
  void execute(req).then(
    (result) => {
      if (!context.active()) return;
      // A project list can outgrow one control frame, so every answer takes the logical path.
      const allowed = disclosure(result);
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

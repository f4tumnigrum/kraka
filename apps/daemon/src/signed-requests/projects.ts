import { registerProject } from "@kraka/environment";
import {
  projectCreationForProtocol,
  projectForProtocol,
  type CommandReceipt,
  type SignedRequest,
} from "@kraka/protocol";
import type { SourceHandler } from "./context";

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
export const projects: SourceHandler<Method> = (req, context) => {
  const service = context.store.services.projects;
  const { principal: actor, store } = context;
  const { commandId } = req;
  const environment = { kind: "environment" as const, environmentId: actor.environmentId };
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
  const minor = req.protocolVersion.minor;
  function forClient(receipt: CommandReceipt): CommandReceipt {
    if (receipt.kind !== "accepted") return receipt;
    const { result } = receipt;
    if (result.kind === "projectRegistered")
      return {
        ...receipt,
        result: { ...result, project: projectForProtocol(result.project, minor) },
      };
    if (result.kind === "projectList")
      return {
        ...receipt,
        result: { ...result, projects: result.projects.map((p) => projectForProtocol(p, minor)) },
      };
    if (result.kind === "projectCreation")
      return {
        ...receipt,
        result: { ...result, creation: projectCreationForProtocol(result.creation, minor) },
      };
    return receipt;
  }
  void execute(req)
    .then(forClient)
    .then(
      (result) => {
        if (result.kind === "accepted" && result.result.kind === "projectRegistered")
          context.projectRegistered(result.result.project.id);
        if (!context.active()) return;
        const allowed = disclosure(result);
        context.settle(result, allowed);
        context.wake();
      },
      () => context.failed(commandId),
    );
};

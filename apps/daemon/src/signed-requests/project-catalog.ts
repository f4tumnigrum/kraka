import { realpathSync } from "node:fs";
import {
  addProjectPath,
  hostPlaces,
  pairedDevicesFullAccess,
  projectPaths,
  removeProject,
  renameProject,
} from "@kraka/environment";
import {
  PROJECT_ADDING_MINOR,
  projectCreationForProtocol,
  projectForProtocol,
  type CommandReceipt,
  type ProjectAccess,
} from "@kraka/protocol";
import type { Handler, RequestContext } from "./context";

type Method =
  | "project.access"
  | "project.add"
  | "project.creations"
  | "project.rename"
  | "project.remove"
  | "project.lookupRepository"
  | "project.accountRepositories"
  | "host.places";

export function privateState(c: Pick<RequestContext, "store">) {
  try {
    return [realpathSync.native(c.store.writer.stateDirectory)];
  } catch {
    return [c.store.writer.stateDirectory];
  }
}
export function projectAccess(c: RequestContext): ProjectAccess {
  const environment = { kind: "environment", environmentId: c.host.identity.id } as const;
  const view = c.principal.allows("thread.view", environment);
  const change = view && c.principal.allows("workspace.change", environment);
  return {
    scope: view ? "environment" : "project",
    pairedDevicesFullAccess: pairedDevicesFullAccess(c.store),
    addProjects: change,
    browseHost: view,
    manageProjects: change,
    refreshQuota: c.allowsEnvironmentView(),
    administerAccess: c.principal.allows("access.give", environment),
  };
}

export const projectCatalog: Handler<Method> = (req, c) => {
  const { commandId } = req;
  const minor = req.protocolVersion.minor;
  if (minor < PROJECT_ADDING_MINOR)
    return { kind: "rejected", commandId, failure: { kind: "unsupported" } };
  const environment = { kind: "environment", environmentId: c.host.identity.id } as const;
  const actor = c.principal;
  const ctx = { actor, commandId, transaction: c.store };
  const viewing = () => c.active() && actor.allows("thread.view", environment);
  const changing = () => viewing() && actor.allows("workspace.change", environment);
  const missing = (permission: "thread.view" | "workspace.change"): CommandReceipt => ({
    kind: "rejected",
    commandId,
    failure: { kind: "missingPermission", permission, target: environment },
  });
  async function execute(): Promise<{ receipt: CommandReceipt; allowed: () => boolean }> {
    switch (req.method) {
      case "project.access":
        return {
          receipt: {
            kind: "accepted",
            commandId,
            result: { kind: "projectAccess", access: projectAccess(c) },
          },
          allowed: c.active,
        };
      case "project.add": {
        const receipt = addProjectPath(ctx, req.payload, privateState(c));
        return {
          receipt:
            receipt.kind === "accepted" && receipt.result.kind === "projectAdded"
              ? {
                  ...receipt,
                  result: {
                    ...receipt.result,
                    added: {
                      ...receipt.result.added,
                      project: projectForProtocol(receipt.result.added.project, minor),
                    },
                  },
                }
              : receipt,
          allowed: changing,
        };
      }
      case "project.creations":
        if (!viewing()) return { receipt: missing("thread.view"), allowed: viewing };
        return {
          receipt: {
            kind: "accepted",
            commandId,
            result: {
              kind: "projectCreations",
              creations: c.store.services.projects
                .unfinished(actor)
                .map((creation) => projectCreationForProtocol(creation, minor)),
            },
          },
          allowed: viewing,
        };
      case "project.rename":
        return { receipt: renameProject(ctx, req.payload), allowed: changing };
      case "project.remove": {
        const { receipt, cleanups } = removeProject(ctx, req.payload);
        for (const { worktreeId, threadId } of cleanups)
          void c.store.services.worktreeLifecycle
            .clean(worktreeId, commandId, threadId)
            .catch(() => {});
        if (receipt.kind === "accepted") c.store.sync.notify();
        return { receipt, allowed: changing };
      }
      case "project.lookupRepository": {
        if (!viewing()) return { receipt: missing("thread.view"), allowed: viewing };
        const lookup = await c.store.services.forge.lookupRepository(req.payload.reference);
        return {
          receipt: { kind: "accepted", commandId, result: { kind: "repositoryLookup", lookup } },
          allowed: viewing,
        };
      }
      case "project.accountRepositories": {
        if (!viewing()) return { receipt: missing("thread.view"), allowed: viewing };
        const list = await c.store.services.forge.accountRepositories(req.payload);
        return {
          receipt: { kind: "accepted", commandId, result: { kind: "accountRepositories", list } },
          allowed: viewing,
        };
      }
      case "host.places":
        if (!viewing()) return { receipt: missing("thread.view"), allowed: viewing };
        return {
          receipt: {
            kind: "accepted",
            commandId,
            result: {
              kind: "hostPlaces",
              places: hostPlaces({
                projectRoots: projectPaths(ctx).map(({ path }) => path),
                excluded: privateState(c),
              }),
            },
          },
          allowed: viewing,
        };
    }
  }
  void execute().then(
    ({ receipt, allowed }) => {
      if (!c.active()) return;
      c.settle(receipt, allowed);
      c.wake();
    },
    () => c.failed(commandId),
  );
};

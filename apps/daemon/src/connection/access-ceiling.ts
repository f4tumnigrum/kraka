import {
  readProject,
  readThread,
  type AccessStore,
  type EnvironmentStore,
} from "@kraka/environment";
import type {
  AuthorizationTarget,
  PermissionItem,
  PermissionMode,
  PrincipalId,
} from "@kraka/protocol";

export function ceilingOn(
  access: AccessStore,
  store: EnvironmentStore,
  principal: PrincipalId,
  target: AuthorizationTarget,
  permission: PermissionItem,
): PermissionMode | null {
  const environmentId = store.writer.environmentId;
  if (target.kind === "environment") {
    if (target.environmentId !== environmentId) return null;
  } else if (target.kind === "thread") {
    const thread = readThread(store.db, target.threadId);
    if (!thread || !access.ensureThread(thread.id, thread.projectId)) return null;
  } else {
    const project = readProject(store.db, target.projectId);
    if (!project || project.environmentId !== environmentId) return null;
    access.provisionProject(project.id);
  }
  return access.ceiling(principal, target, permission);
}

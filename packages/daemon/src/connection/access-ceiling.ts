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

/**
 * A principal's ceiling on a project or thread of this environment.
 *
 * The access store keeps its own list of projects and threads, learns each one the first time
 * it is recorded there, and its own lookup throws for one it has not learned. This records the
 * target from the environment store first, so a project or thread that no connection has asked
 * about yet gets the same answer as any other. Null means no permission, or no such target here.
 */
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

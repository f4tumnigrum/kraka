import * as v from "valibot";
import {
  InstancePermissionSchema,
  type CommandId,
  type CommandReceipt,
  type ExecutorWarmRequest,
  type PermissionMode,
} from "@kraka/protocol";
import {
  projectDirectory,
  visibleRegistration,
  type EnvironmentStore,
  type LocalActor,
} from "@kraka/environment";
import type { ExecutorInstances, ExecutorSelection } from "./executor-instances";

type Failure = Extract<CommandReceipt, { kind: "rejected" }>["failure"];

function prepare(s: ExecutorSelection) {
  return (
    s.probe.warm?.({
      workingDirectory: s.cwd,
      additionalDirectories: [],
      environment: {},
      model: s.model,
      permission: s.sessionPermission,
    }) ?? Promise.resolve()
  );
}

export function warmExecutor(input: {
  store: EnvironmentStore;
  executors: Pick<ExecutorInstances, "registry" | "current" | "lookup" | "select">;
  actor: LocalActor;
  commandId: CommandId;
  payload: ExecutorWarmRequest;
  grant: () => PermissionMode | null;
}): { receipt: CommandReceipt; warming: Promise<void> } {
  const { store, executors, actor, commandId, payload } = input;
  const { projectId, instanceId, mode } = payload;
  const refuse = (failure: Failure) => ({
    receipt: { kind: "rejected" as const, commandId, failure },
    warming: Promise.resolve(),
  });
  const accept = (warming: Promise<void>) => ({
    receipt: { kind: "accepted" as const, commandId, result: { kind: "executorWarmed" as const } },
    warming: warming.catch(() => {}),
  });
  if (!actor.allows("thread.send", { kind: "project", projectId }))
    return refuse({ kind: "notFound" });
  const reg = visibleRegistration(executors.registry.current(instanceId), actor.id);
  if (!reg) return refuse({ kind: "notFound" });
  if (!reg.enabled) return refuse({ kind: "executorDisabled", instanceId });
  const cwd = projectDirectory(store, projectId);
  const ceiling = input.grant();
  if (
    !cwd ||
    !ceiling ||
    !v.safeParse(InstancePermissionSchema, { ceiling, selected: mode }).success
  )
    return refuse({ kind: "unsupported" });
  const model = payload.model ?? undefined;
  const cached = executors.current(instanceId, actor.id, cwd);
  if (cached) {
    const chosen = executors.select(cached, model, mode);
    return chosen ? accept(prepare(chosen)) : refuse({ kind: "unsupported" });
  }
  return accept(
    executors.lookup(instanceId, actor.id, projectId).then((entry) => {
      const chosen = executors.select(entry, model, mode);
      return chosen ? prepare(chosen) : undefined;
    }),
  );
}

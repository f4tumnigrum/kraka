import {
  type EnvironmentStore,
  type LocalActor,
  type Managed,
  type OrdinaryStops,
} from "@kraka/environment";
import { CommandIdSchema, type CommandId, type RoundId, type ThreadId } from "@kraka/protocol";
import * as v from "valibot";
import type { openAccessHost } from "../connection/access";
import type { PreparedSession } from "../executor/executor-dispatch";
import type { ExecutorInstances } from "../executor/executor-instances";
import { ExecutorToolHost } from "../executor/executor-tool-host";
import { rollbackRuntime } from "../executor/rollback-native";
import { executorTransitions } from "../executor/session-transitions";
import type { DevelopmentPortDiscovery } from "../preview/port-discovery";
import type { PreviewHostManager } from "../preview/preview-host";
import { executorPreviewTool } from "../signed-requests/preview";
import { checkoutMoveDriver, type MoveBarrier } from "./checkout-moves";
import { stopOwnedChildren } from "./child-authority";

export function wireDrivers(input: {
  store: EnvironmentStore;
  access: Awaited<ReturnType<typeof openAccessHost>>;
  actor: Pick<LocalActor, "id">;
  executors: ExecutorInstances;
  stops: OrdinaryStops;
  previewHosts: PreviewHostManager;
  portDiscovery: DevelopmentPortDiscovery;
  schedule(thread: ThreadId, command: CommandId): void;
  resume(claim: Managed): Promise<void>;
  accepting(): boolean;
  prepared: Map<RoundId, PreparedSession>;
  barrier: MoveBarrier | undefined;
}) {
  const { store, access, actor, executors, stops, previewHosts, portDiscovery, schedule, resume } =
    input;
  stops.recorded = (stop, origin) => {
    if (origin !== "principal") return;
    try {
      stopOwnedChildren({
        store,
        access: access.store,
        stops,
        parent: stop.threadId,
        environmentId: store.writer.environmentId,
      });
    } catch (error) {
      console.error("Could not stop the delegated children of", stop.threadId, error);
    }
  };
  const toolHost = new ExecutorToolHost(
    store,
    access.store,
    executors,
    stops,
    schedule,
    resume,
    (grant, request, allows) =>
      executorPreviewTool(store, previewHosts, portDiscovery, grant, request, allows),
    portDiscovery,
  );
  store.services.rollbacks.runtime = rollbackRuntime(store, executors, actor, access);
  store.services.workspaceMoves.driver = checkoutMoveDriver({
    store,
    executors,
    owner: () => actor.id,
    stops,
    prepare: resume,
    schedule,
    accepting: input.accepting,
    barrier: input.barrier,
  });
  store.services.transitionDriver.current ??= executorTransitions(
    store,
    executors,
    (round, session, thread) => {
      input.prepared.set(round, session);
      schedule(thread, v.parse(CommandIdSchema, round));
    },
  );
  return toolHost;
}

import * as v from "valibot";
import {
  ExecutorInstanceIdSchema,
  type CommandId,
  type PrincipalId,
  type ThreadId,
} from "@kraka/protocol";
import {
  commitMove,
  moveProgress,
  unsettledMoves,
  type EnvironmentStore,
  type Managed,
  type OrdinaryStops,
  type WorkspaceMoveDriver,
} from "@kraka/environment";
import type { ExecutorInstances } from "../executor/executor-instances";

/**
 * A test process pauses an operation at one of these points, then drops the reply or ends its
 * own daemon. The product passes no barrier and nothing about one is saved.
 */
export type MoveBarrier = (
  point: "accepted" | "targetReady" | "settled",
  operationId: CommandId,
) => void | Promise<void>;

export function checkoutMoveDriver({
  store,
  executors,
  owner,
  stops,
  prepare,
  schedule,
  accepting,
  barrier,
}: {
  store: EnvironmentStore;
  executors: ExecutorInstances;
  owner: () => PrincipalId;
  stops: OrdinaryStops;
  prepare: (claim: Managed) => Promise<unknown>;
  schedule: (thread: ThreadId, command: CommandId) => void;
  accepting: () => boolean;
  barrier?: MoveBarrier | undefined;
}): WorkspaceMoveDriver {
  const running = new Map<CommandId, Promise<void>>();
  async function run(operationId: CommandId) {
    let next = moveProgress(store, operationId);
    if (next?.step === "prepare") {
      await prepare(next.claim);
      next = moveProgress(store, operationId);
    }
    // An operation a closing writer leaves here continues from its saved target at the next start.
    if (next?.step !== "commit" || !accepting()) return;
    await barrier?.("targetReady", operationId);
    if (!accepting()) return;
    const { threadId, projectId } = next.claim.claim,
      path = next.claim.directory.realPath;
    // A session in the target resumes under the identity its family reports for that directory.
    const saved = executors.forThread(threadId);
    const instance = saved && v.safeParse(ExecutorInstanceIdSchema, saved.instance);
    const entry = instance?.success
      ? await executors.lookup(instance.output, owner(), projectId, () => path)
      : null;
    if (!accepting()) return;
    const done = commitMove(store, operationId, entry?.probe.bindingContext ?? null);
    if (!done?.stop) return;
    // The attempt that asked was opened in the source. It ends before the next one opens.
    const { stop } = done;
    try {
      stops.command(
        {
          actor: {
            id: stop.actor,
            environmentId: store.writer.environmentId,
            allows: (_right, target) => target.kind === "thread" && target.threadId === threadId,
          },
          transaction: store,
          commandId: stop.commandId,
        },
        {
          method: "round.stop",
          commandId: stop.commandId,
          payload: { threadId, attemptId: stop.attemptId },
        },
        // Nobody stopped this thread: it carries on in the target, and so does what it delegated.
        "handoff",
      );
    } catch (error) {
      // The attempt then runs to its own end. The next one still opens only after it.
      console.error("Could not stop the attempt that moved", { operationId }, error);
    }
    schedule(threadId, operationId);
  }
  function start(operationId: CommandId) {
    if (running.has(operationId) || !accepting()) return;
    const work = Bun.sleep(0)
      .then(() => run(operationId))
      .catch((error) => console.error("Checkout move did not settle", { operationId }, error))
      .finally(() => {
        running.delete(operationId);
        // An observer reads the saved operation only after the run that settled it has ended.
        if (moveProgress(store, operationId)?.step === "settled")
          void barrier?.("settled", operationId);
      });
    running.set(operationId, work);
  }
  return {
    accepted(operationId) {
      start(operationId);
      return barrier?.("accepted", operationId);
    },
    recover() {
      for (const operationId of unsettledMoves(store)) start(operationId);
    },
    get draining() {
      return running.values();
    },
  };
}

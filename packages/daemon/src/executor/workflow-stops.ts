import type { AttemptId, ThreadId } from "@kraka/protocol";
import type { ExecutorSession, WorkflowStopEndpoint } from "@kraka/environment";
import type { ExecutorSelection } from "./executor-instances";

/** A named stop reaches only the session that reported the coordinator, under its own stop permit. */
export function workflowStopEndpoint(
  session: ExecutorSession,
  selection: ExecutorSelection,
  threadId: ThreadId,
  attemptId: AttemptId,
  current: () => boolean,
): WorkflowStopEndpoint | null {
  const { declaration } = selection.probe,
    { matrix, version } = selection.snapshot;
  const support = matrix.stopRound;
  if (
    matrix.reportChildWork.kind === "unsupported" ||
    (declaration.childWork !== "workflow" && declaration.childWork !== "nativeTaskAndWorkflow")
  )
    return null;
  return {
    threadId,
    attemptId,
    support,
    current,
    async stop(deliveryId, childId, run) {
      if (support.kind === "unsupported")
        return { kind: "rejected", reason: "unsupported", message: null };
      return session.invoke(
        { capabilityVersion: version, support },
        {
          kind: "service",
          capability: "stopRound",
          deliveryId,
          request: { kind: "stopChild", childId, run },
        },
      );
    },
  };
}

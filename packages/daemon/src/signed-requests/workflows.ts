import type { CommandReceipt } from "@kraka/protocol";
import type { Handler } from "./context";

export const stopWorkflow: Handler<"thread.stopWorkflow"> = (m, { store, principal }) =>
  store.services.workflows.stop(
    { actor: principal, commandId: m.commandId, transaction: store },
    m.payload,
  );

/** Answers at once, or at the first committed revision after the one the caller already holds. */
export const readWorkflows: Handler<"thread.readWorkflows"> = (m, c) => {
  const { threadId, attemptId, afterRevision, waitMs } = m.payload,
    target = { kind: "thread" as const, threadId };
  const allowed = () => c.allows(threadId, "thread.view");
  if (!allowed())
    return {
      kind: "rejected",
      commandId: m.commandId,
      failure: { kind: "missingPermission", target, permission: "thread.view" },
    };
  const read = () => c.store.services.workflows.read(threadId, attemptId);
  const answer = (): CommandReceipt => ({
    kind: "accepted",
    commandId: m.commandId,
    result: read(),
  });
  if (!waitMs || afterRevision === null || read().revision > afterRevision) return answer();
  const scope = c.visibility();
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    undo();
    if (!c.active() || !allowed()) return;
    c.disclose(answer(), () => scope === c.visibility() && allowed());
    c.wake();
  };
  const undo = c.store.sync.subscribe(() => {
    if (!c.active() || read().revision > afterRevision) finish();
  });
  const timer = setTimeout(finish, waitMs);
  timer.unref();
  return;
};

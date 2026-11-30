import type { CommandReceipt } from "@kraka/protocol";
import type { Handler, RequestContext } from "./context";

/** An accepted reply carries activity records, so it leaves as a logical reply the thread still allows. */
function send(c: RequestContext, receipt: CommandReceipt, allowed: () => boolean) {
  if (!c.active()) return;
  const scope = c.visibility();
  c.disclose(receipt, () => scope === c.visibility() && allowed());
  c.wake();
}
export const stopWorkflow: Handler<"thread.stopWorkflow"> = (m, c) => {
  const receipt = c.store.services.workflows.stop(
    { actor: c.principal, commandId: m.commandId, transaction: c.store },
    m.payload,
  );
  if (receipt.kind !== "accepted") return receipt;
  send(c, receipt, () => c.allows(m.payload.threadId, "thread.view"));
};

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
  const answer = () =>
    send(c, { kind: "accepted", commandId: m.commandId, result: read() }, allowed);
  if (!waitMs || afterRevision === null || read().revision > afterRevision) return answer();
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    undo();
    if (allowed()) answer();
  };
  const undo = c.store.sync.subscribe(() => {
    if (!c.active() || read().revision > afterRevision) finish();
  });
  const timer = setTimeout(finish, waitMs);
  timer.unref();
};

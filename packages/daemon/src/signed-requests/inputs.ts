import { applyInputCommand } from "@kraka/environment";
import { sendLogicalRequest } from "@kraka/protocol";
import type { Handler } from "./context";
export const editQueue: Handler<
  "input.editQueued" | "input.cancelQueued" | "input.reorderQueue"
> = (m, { session, principal, store, allows }) =>
  session.features.includes("queueEditing")
    ? applyInputCommand({
        actor: { ...principal, allows: (right) => allows(m.payload.threadId, right) },
        transaction: store,
        command: m,
      })
    : null;
// A held or unknown head moves only on these numbered commands. The pump runs after each accepted
// one: a release or a drop frees the next row, and a resend files a new attempt in the same place.
export const queueDecision: Handler<
  "input.releaseQueue" | "input.resendUnknown" | "input.dropUnknown"
> = (m, { principal, store, schedule }) => {
  const receipt = applyInputCommand({ actor: principal, transaction: store, command: m });
  if (receipt.kind === "accepted") schedule(m.payload.threadId, m.commandId);
  return receipt;
};
export const input: Handler<"input.send"> = (
  m,
  {
    allows,
    principal,
    fixtureCommand,
    store,
    sendInput,
    schedule,
    active,
    peer,
    wake,
    beforeInputReceipt,
    failed,
  },
) => {
  const permitted = () => allows(m.payload.threadId, "thread.send");
  const injected = permitted() ? fixtureCommand?.(m, store) : null;
  if (injected) return injected;
  void sendInput({ ...principal, allows: permitted }, m).then(
    (receipt) => {
      if (receipt.kind === "accepted") schedule(m.payload.threadId, m.commandId);
      const deliver = () => {
        if (active()) {
          // A worktree restore failure carries the whole view, which can outgrow one control frame.
          sendLogicalRequest(peer, receipt);
          wake();
        }
      };
      if (beforeInputReceipt) beforeInputReceipt(m, receipt, deliver);
      else deliver();
    },
    () => failed(m.commandId),
  );
};

import { applyInputCommand } from "@kraka/environment";
import { attachmentOffer } from "./attachments";
import { plain, type FeatureOffer, type RouteTraits, type SourceHandler } from "./context";

export const queueEditingOffer = {
  feature: "queueEditing",
  minor: 0,
} as const satisfies FeatureOffer;
export const sendTraits = {
  ...plain,
  needs: { offer: attachmentOffer, when: (m) => m.payload.content.attachments.length > 0 },
} as const satisfies RouteTraits<"input.send">;
export const editQueue: SourceHandler<
  "input.editQueued" | "input.cancelQueued" | "input.reorderQueue"
> = (m, { has, principal, store, allows, scopedTo }) =>
  has("queueEditing")
    ? applyInputCommand({
        actor: { ...principal, allows: scopedTo((right) => allows(m.payload.threadId, right)) },
        transaction: store,
        command: m,
      })
    : null;
// A held or unknown head moves only on these numbered commands. The pump runs after each accepted
// one: a release or a drop frees the next row, and a resend files a new attempt in the same place.
export const queueDecision: SourceHandler<
  "input.releaseQueue" | "input.resendUnknown" | "input.dropUnknown"
> = (m, { principal, store, schedule }) => {
  const receipt = applyInputCommand({ actor: principal, transaction: store, command: m });
  if (receipt.kind === "accepted") schedule(m.payload.threadId, m.commandId);
  return receipt;
};
export const input: SourceHandler<"input.send"> = (
  m,
  {
    allows,
    scopedTo,
    principal,
    probe,
    store,
    sendInput,
    schedule,
    active,
    answerLarge,
    wake,
    failed,
  },
) => {
  const permitted = () => allows(m.payload.threadId, "thread.send");
  const injected = permitted() ? probe.threadCommand(m, store) : null;
  if (injected) return injected;
  void sendInput({ ...principal, allows: scopedTo(permitted) }, m).then(
    (receipt) => {
      if (receipt.kind === "accepted") schedule(m.payload.threadId, m.commandId);
      const deliver = () => {
        if (active()) {
          // A worktree restore failure carries the whole view, which can outgrow one control frame.
          answerLarge(receipt);
          wake();
        }
      };
      probe.beforeInputReceipt(m, receipt, deliver);
    },
    () => failed(m.commandId),
  );
};

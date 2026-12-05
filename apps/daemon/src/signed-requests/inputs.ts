import { applyInputCommand } from "@kraka/environment";
import { QUEUE_SEND_NOW_MINOR } from "@kraka/protocol";
import { attachmentOffer } from "./attachments";
import {
  plain,
  type FeatureOffer,
  type Offer,
  type RouteTraits,
  type SourceHandler,
} from "./context";

export const queueEditingOffer = {
  feature: "queueEditing",
  minor: 0,
} as const satisfies FeatureOffer;
export const queueSendNowOffer = { minor: QUEUE_SEND_NOW_MINOR } as const satisfies Offer;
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
export const sendQueuedNow: SourceHandler<"input.sendQueuedNow"> = (
  m,
  { has, principal, store, allows, scopedTo, schedule },
) => {
  if (!has("queueEditing") || m.protocolVersion.minor < QUEUE_SEND_NOW_MINOR)
    return { kind: "rejected", commandId: m.commandId, failure: { kind: "unsupported" } };
  const receipt = applyInputCommand({
    actor: { ...principal, allows: scopedTo((right) => allows(m.payload.threadId, right)) },
    transaction: store,
    command: m,
  });
  if (receipt.kind === "accepted") schedule(m.payload.threadId, m.commandId);
  return receipt;
};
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
          answerLarge(receipt);
          wake();
        }
      };
      probe.beforeInputReceipt(m, receipt, deliver);
    },
    () => failed(m.commandId),
  );
};

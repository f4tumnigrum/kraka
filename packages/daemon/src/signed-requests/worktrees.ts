import * as v from "valibot";
import { CommandIdSchema, type CommandReceipt } from "@kraka/protocol";
import {
  cancelPreparation,
  cancelWriter,
  cleanWorktree,
  deleteThread,
  inspectWorktree,
  readManaged,
  readReceipt,
  retryPreparation,
  selectWorktreeBase,
  selectWorktreeSource,
} from "@kraka/environment";
import type { FeatureOffer, Handler, SourceContext, SourceHandler } from "./context";

export const checkoutStartOffer = {
  feature: "startFromCheckout",
  minor: 0,
} as const satisfies FeatureOffer;

/** A status with its detail can exceed one control frame. */
function reply(c: SourceContext, receipt: CommandReceipt) {
  c.answerLarge(receipt);
  c.wake();
}

type Method =
  | "worktree.prepare"
  | "worktree.prepareFromCheckout"
  | "worktree.retrySetup"
  | "worktree.clean"
  | "worktree.cancelSetup"
  | "worktree.inspect";
export const worktree: SourceHandler<Method> = (m, c) => {
  const context = { actor: c.principal, commandId: m.commandId, transaction: c.store };
  if (m.method === "worktree.inspect") return reply(c, inspectWorktree(context, m.payload));
  if (m.method === "worktree.prepare") return reply(c, selectWorktreeBase(context, m.payload));
  if (m.method === "worktree.prepareFromCheckout")
    // A session that did not negotiate the request is answered like any other unsupported call.
    return reply(
      c,
      c.has("startFromCheckout")
        ? selectWorktreeSource(context, m.payload)
        : { kind: "rejected", commandId: m.commandId, failure: { kind: "unsupported" } },
    );
  if (m.method === "worktree.retrySetup") {
    const repeated = readReceipt(c.store.db, c.principal.id, m.commandId);
    const receipt = retryPreparation(context, m.payload);
    const claim =
      !repeated && receipt.kind === "accepted" && receipt.result.kind === "worktreeStatus"
        ? readManaged(c.store.db, m.payload.worktreeId)
        : null;
    if (claim) c.store.services.worktreeLifecycle.retry?.(claim);
    return reply(c, receipt);
  }
  const work = c.store.services.worktreeLifecycle.track(
    m.method === "worktree.clean"
      ? cleanWorktree(context, m.payload)
      : cancelPreparation(context, m.payload),
  );
  void work.then(
    (receipt) => {
      if (c.active()) reply(c, receipt);
    },
    () => c.failed(m.commandId),
  );
};
/** The receipt reports the deletion. Stops and checkout cleanup settle on their own records. */
export const deletion: Handler<"thread.delete"> = (m, c) => {
  const { threadId } = m.payload;
  const repeated = readReceipt(c.store.db, c.principal.id, m.commandId);
  const deleted = deleteThread(
    { actor: c.principal, commandId: m.commandId, transaction: c.store },
    m.payload,
  );
  if (!repeated && deleted.receipt.kind === "accepted") {
    for (const attemptId of deleted.stopping)
      c.stopCommand?.(c.principal, {
        method: "round.stop",
        commandId: v.parse(CommandIdSchema, crypto.randomUUID()),
        payload: { threadId, attemptId },
      });
    if (deleted.setup) void cancelWriter(deleted.setup).catch(() => {});
    if (deleted.cleanup)
      void c.store.services.worktreeLifecycle
        .clean(deleted.cleanup, m.commandId, threadId)
        .catch(() => {});
  }
  reply(c, deleted.receipt);
};

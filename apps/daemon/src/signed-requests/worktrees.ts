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
import { stopOwnedChildren } from "../work/child-authority";
import type { FeatureOffer, Handler, SourceContext, SourceHandler } from "./context";

export const checkoutStartOffer = {
  feature: "startFromCheckout",
  minor: 0,
} as const satisfies FeatureOffer;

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
export const deletion: Handler<"thread.delete"> = (m, c) => {
  const { threadId } = m.payload;
  const repeated = readReceipt(c.store.db, c.principal.id, m.commandId);
  const deleted = deleteThread(
    { actor: c.principal, commandId: m.commandId, transaction: c.store },
    m.payload,
  );
  if (!repeated && deleted.receipt.kind === "accepted") {
    let cascaded = false;
    for (const attemptId of deleted.stopping) {
      const stopped = c.stopCommand?.(c.principal, {
        method: "round.stop",
        commandId: v.parse(CommandIdSchema, crypto.randomUUID()),
        payload: { threadId, attemptId },
      });
      cascaded ||= stopped?.kind === "accepted";
    }
    if (!cascaded)
      try {
        stopOwnedChildren({
          store: c.store,
          access: c.host.store,
          stops: { command: (context, command) => c.stopCommand(context.actor, command) },
          parent: threadId,
          environmentId: c.store.writer.environmentId,
        });
        c.store.sync.notify();
      } catch (error) {
        console.error("Could not stop the delegated children of", threadId, error);
      }
    if (deleted.setup) void cancelWriter(deleted.setup).catch(() => {});
    if (deleted.cleanup)
      void c.store.services.worktreeLifecycle
        .clean(deleted.cleanup, m.commandId, threadId)
        .catch(() => {});
  }
  reply(c, deleted.receipt);
};

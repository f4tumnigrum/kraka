import { REQUEST_METHODS, type CommandReceipt } from "@kraka/protocol";
import { recordCommand } from "@kraka/environment";
import {
  cancelOwnedChild,
  parentAuthority,
  stopOwnedChildren,
  type ChildStops,
} from "../work/child-authority";
import type { Handler, RequestContext } from "./context";

function send(c: RequestContext, receipt: CommandReceipt, allowed: () => boolean) {
  if (!c.active()) return;
  const scope = c.visibility();
  c.disclose(receipt, () => scope === c.visibility() && allowed());
  c.wake();
}
const stopsOf = (c: RequestContext): ChildStops => ({
  command: (context, command) => c.stopCommand(context.actor, command),
});

export const readChild: Handler<"thread.readChild"> = (m, c) => {
  const { threadId, taskId } = m.payload,
    target = { kind: "thread" as const, threadId };
  const allowed = () => c.allows(threadId, "thread.view");
  if (!allowed())
    return {
      kind: "rejected",
      commandId: m.commandId,
      failure: { kind: "missingPermission", target, permission: "thread.view" },
    };
  const child = c.store.services.childTransfers.status(taskId, threadId);
  if (!child) return { kind: "rejected", commandId: m.commandId, failure: { kind: "notFound" } };
  send(
    c,
    { kind: "accepted", commandId: m.commandId, result: { kind: "childStatus", child } },
    allowed,
  );
};

export const cancelChild: Handler<"thread.cancelChild"> = (m, c) => {
  const { threadId, taskId } = m.payload,
    target = { kind: "thread" as const, threadId };
  const allowed = () => c.allows(threadId, "thread.view");
  if (!allowed())
    return {
      kind: "rejected",
      commandId: m.commandId,
      failure: { kind: "missingPermission", target, permission: "thread.view" },
    };
  const receipt = recordCommand(
    { actor: c.principal, commandId: m.commandId, transaction: c.store },
    REQUEST_METHODS.cancelChild,
    m.payload,
    target,
    () =>
      cancelOwnedChild({
        store: c.store,
        stops: stopsOf(c),
        parent: threadId,
        taskId,
        commandId: m.commandId,
        actor: c.principal,
        authority: (record) => parentAuthority(c.store, c.host.store, record),
      }),
  );
  if (receipt.kind !== "accepted") return receipt;
  send(c, receipt, allowed);
};

export const stopChildren: Handler<"thread.stopChildren"> = (m, c) => {
  const { threadId } = m.payload;
  return recordCommand(
    { actor: c.principal, commandId: m.commandId, transaction: c.store },
    REQUEST_METHODS.stopChildren,
    m.payload,
    { kind: "thread", threadId },
    () => ({
      kind: "childrenStopped",
      threadId,
      stopped: stopOwnedChildren({
        store: c.store,
        access: c.host.store,
        stops: stopsOf(c),
        parent: threadId,
        environmentId: c.store.writer.environmentId,
      }),
    }),
  );
};

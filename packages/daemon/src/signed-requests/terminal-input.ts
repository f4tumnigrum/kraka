import type { CommandReceipt, PermissionItem } from "@kraka/protocol";
import { terminalInputs } from "../terminal/terminal-input";
import { addressOf, terminalSupervisor } from "../terminal/terminal-supervisor";
import { plain, type Handler } from "./context";

/** A resize answers with the terminal session. It is rechecked before every send. */
export const resizeTraits = { ...plain, recheck: "beforeEverySend" } as const;

/** Control, key input and grid proposals all pass through the writer of the generation they name. */
export const terminalInput: Handler<"terminal.control" | "terminal.write" | "terminal.resize"> = (
  m,
  c,
) => {
  const { commandId } = m,
    address = addressOf(m.payload),
    { threadId } = address,
    { subscriptionId } = m.payload;
  const right: PermissionItem = m.method === "terminal.resize" ? "term.view" : "term.input";
  const allowed = () => c.allows(threadId, "thread.view") && c.allows(threadId, right);
  const reject = (kind: "notFound" | "invalidState"): CommandReceipt => ({
    kind: "rejected",
    commandId,
    failure: { kind },
  });
  const inputs = terminalInputs(c.store);
  const live = inputs.current(address);
  if (!live) {
    if (!allowed())
      return {
        kind: "rejected",
        commandId,
        failure: {
          kind: "missingPermission",
          target: { kind: "thread", threadId },
          permission: c.allows(threadId, "thread.view") ? right : "thread.view",
        },
      };
    return reject(terminalSupervisor(c.store).log.get(address) ? "invalidState" : "notFound");
  }
  const request = {
    actor: c.principal,
    environmentSessionId: c.session.environmentSessionId,
    commandId,
    address,
    subscriptionId,
    journal: inputs.journal,
    pty: live.pty,
  };
  const settled =
    m.method === "terminal.write"
      ? live.writer.writeKeys({
          ...request,
          lease: m.payload.lease,
          bytes: Buffer.from(m.payload.bytes, "base64"),
        })
      : m.method === "terminal.resize"
        ? live.writer.resize({ ...request, grid: m.payload.grid })
        : live.writer.requestControl(request);
  void settled.then(
    (receipt) => {
      if (!c.active()) return;
      if (receipt.kind === "accepted") c.disclose(receipt, allowed);
      else c.peer.control(receipt);
      c.wake();
    },
    () => c.failed(commandId),
  );
};

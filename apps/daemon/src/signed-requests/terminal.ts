import type { CommandReceipt, FlowPeer, SubscriptionId, PermissionItem } from "@kraka/protocol";
import { terminalSupervisor, sameTerminal, addressOf } from "../terminal/terminal-supervisor";
import { TerminalViewer } from "../terminal/terminal-viewer";
import { recheckTerminalControl, terminalInputs } from "../terminal/terminal-input";
import { plain, type Handler, type RequestContext } from "./context";

export const sessionTraits = { ...plain, recheck: "beforeEverySend" } as const;
type TerminalMethod =
  | "terminal.open"
  | "terminal.list"
  | "terminal.attach"
  | "terminal.detach"
  | "terminal.ack"
  | "terminal.close";
type Owned = { viewer: TerminalViewer; command: string };
const connections = new WeakMap<FlowPeer, Map<SubscriptionId, Owned>>();
export function hasTerminal(peer: FlowPeer, id: SubscriptionId) {
  return connections.get(peer)?.has(id) ?? false;
}
export function recheckTerminals(peer: FlowPeer, allows: RequestContext["allows"]) {
  for (const { viewer } of connections.get(peer)?.values() ?? [])
    if (!allows(viewer.open.threadId, "thread.view") || !allows(viewer.open.threadId, "term.view"))
      viewer.end("authorizationRevoked");
  recheckTerminalControl(peer, allows);
}
export const terminal: Handler<TerminalMethod> = (m, c) => {
  const { threadId } = m.payload,
    { commandId } = m;
  const reject = (kind: "notFound" | "invalidState" | "idConflict"): CommandReceipt => ({
    kind: "rejected",
    commandId,
    failure: { kind },
  });
  const input = m.method === "terminal.open" || m.method === "terminal.close";
  const right: PermissionItem = input ? "term.input" : "term.view";
  const allowed = () => c.allows(threadId, "thread.view") && c.allows(threadId, right);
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
  const sup = terminalSupervisor(c.store);
  function disclose(r: CommandReceipt) {
    if (!c.active()) return;
    if (!allowed())
      c.peer.control({
        kind: "rejected",
        commandId,
        failure: {
          kind: "missingPermission",
          target: { kind: "thread", threadId },
          permission: right,
        },
      });
    else c.disclose(r, allowed);
    c.wake();
  }
  switch (m.method) {
    case "terminal.open":
      void sup
        .open({ transaction: c.store, actor: c.principal, commandId }, m.payload)
        .then(disclose, () => c.failed(commandId));
      return;
    case "terminal.close":
      void sup
        .close({ transaction: c.store, actor: c.principal, commandId }, m.payload)
        .then(disclose, () => c.failed(commandId));
      return;
    case "terminal.list":
      disclose({
        kind: "accepted",
        commandId,
        result: { kind: "terminalList", sessions: sup.log.list(threadId) },
      });
      return;
  }
  const { subscriptionId } = m.payload;
  let views = connections.get(c.peer);
  if (!views) {
    views = new Map();
    connections.set(c.peer, views);
  }
  const owned = views.get(subscriptionId);
  if (m.method === "terminal.attach") {
    const open = m.payload;
    const bound: CommandReceipt = {
      kind: "accepted",
      commandId,
      result: { kind: "subscriptionOpened", subscriptionId, streamId: open.streamId },
    };
    if (owned)
      return owned.command === commandId && Bun.deepEquals(owned.viewer.open, open)
        ? bound
        : reject(owned.command === commandId ? "idConflict" : "invalidState");
    const session = sup.log.get(open);
    if (!session) return reject("notFound");
    if (
      !c.peer.send.canOpen(open.streamId) ||
      BigInt(open.after) > BigInt(session.head) ||
      c.subs.has(subscriptionId) ||
      c.gitStatus.has(subscriptionId)
    )
      return reject("invalidState");
    const inputs = terminalInputs(c.store);
    const view = new TerminalViewer(open, session, sup.log, c.peer, c.wake, () => {
      sup.listeners.delete(listen);
      views.delete(subscriptionId);
      inputs.detached(open);
      sup.emit({ kind: "viewerDetached", address: addressOf(open) });
    });
    const listen: Parameters<typeof sup.listeners.add>[0] = c.peer.contained(
      (e: Parameters<Parameters<typeof sup.listeners.add>[0]>[0]) => {
        if (e.kind === "headCommitted" && sameTerminal(e.address, open))
          view.publish(e.bytes, e.through);
        if (e.kind === "sealed" && sameTerminal(e.session, open)) {
          c.peer.control({ kind: "terminal.state", subscriptionId, session: e.session });
          c.wake();
        }
      },
    );
    views.set(subscriptionId, { viewer: view, command: commandId });
    sup.listeners.add(listen);
    c.peer.control(bound);
    c.peer.control({ kind: "terminal.state", session, subscriptionId });
    view.snapshot();
    inputs.attached(
      { peer: c.peer, wake: c.wake, environmentSessionId: c.session.environmentSessionId },
      open,
      commandId,
    );
    return;
  }
  if (!owned || !sameTerminal(owned.viewer.open, m.payload)) return reject("invalidState");
  if (m.method === "terminal.ack" && !owned.viewer.ack(m.payload.through))
    return reject("invalidState");
  if (m.method === "terminal.detach") owned.viewer.end("clientClosed");
  return { kind: "accepted", commandId, result: { kind: "actionAccepted" } };
};

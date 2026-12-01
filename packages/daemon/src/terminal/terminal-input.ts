import {
  TerminalInputWriter,
  terminalInputJournal,
  type EnvironmentStore,
  type LiveTerminal,
  type TerminalInputEvent,
  type TerminalInputJournal,
} from "@kraka/environment";
import type {
  CommandId,
  EnvironmentSessionId,
  FlowPeer,
  PermissionItem,
  SubscriptionId,
  TerminalAddress,
  TerminalGrid,
  TerminalId,
  ThreadId,
} from "@kraka/protocol";
import { addressOf, sameTerminal, terminalSupervisor } from "./terminal-supervisor";

type Live = LiveTerminal & {
  writer: TerminalInputWriter;
  viewers: Map<SubscriptionId, { peer: FlowPeer; wake: () => void }>;
};
const hosts = new WeakMap<EnvironmentStore, TerminalInputs>();
const watched = new WeakMap<FlowPeer, TerminalInputs>();
/** A holder that keeps viewing but may no longer type gives the lease back. */
export function recheckTerminalControl(
  peer: FlowPeer,
  allows: (thread: ThreadId, permission: PermissionItem) => boolean,
) {
  watched.get(peer)?.recheck(peer, allows);
}
/** A test entry can read each resolved operation here. No connected client can. */
export const terminalInputObserver: { observe?: (event: TerminalInputEvent) => void } = {};
export function terminalInputs(store: EnvironmentStore) {
  let host = hosts.get(store);
  if (!host) {
    host = new TerminalInputs(store);
    hosts.set(store, host);
  }
  return host;
}
/** Routes each attached viewer and signed input to the writer of the shell generation it names. */
class TerminalInputs {
  readonly journal: TerminalInputJournal;
  private readonly live = new Map<TerminalId, Live>();
  /** Viewers that attached while their generation was still starting. */
  private readonly early = new Map<TerminalId, Map<SubscriptionId, () => void>>();
  constructor(store: EnvironmentStore) {
    this.journal = terminalInputJournal(store);
    terminalSupervisor(store).listeners.add((event) => {
      if (event.kind === "opened") this.open(event);
      else if (event.kind === "sealed") {
        const live = this.live.get(event.session.terminalId);
        if (!live || !sameTerminal(live.writer.address, event.session)) return;
        live.writer.end();
        this.live.delete(event.session.terminalId);
      }
    });
  }
  private open({ session, pty }: LiveTerminal) {
    const viewers: Live["viewers"] = new Map();
    const writer = new TerminalInputWriter(addressOf(session), session.grid, (event) => {
      terminalInputObserver.observe?.(event);
      if (event.kind !== "state") return;
      for (const [subscriptionId, { peer, wake }] of viewers) {
        try {
          peer.control({ kind: "terminal.state", subscriptionId, session: event.session });
          wake();
        } catch {
          // That connection is closing. Its own cleanup detaches the viewer.
        }
      }
    });
    this.live.set(session.terminalId, { session, pty, writer, viewers });
    const waiting = this.early.get(session.terminalId);
    this.early.delete(session.terminalId);
    for (const register of waiting?.values() ?? []) register();
  }
  /** The running generation this address names, or null for a sealed or unknown one. */
  running(address: TerminalAddress) {
    const live = this.live.get(address.terminalId);
    return live && sameTerminal(live.writer.address, address) ? live : null;
  }
  /** The writer that currently owns this terminal ID, whatever generation the request names. */
  current(address: Pick<TerminalAddress, "terminalId">) {
    return this.live.get(address.terminalId) ?? null;
  }
  attached(
    viewer: { peer: FlowPeer; wake: () => void; environmentSessionId: EnvironmentSessionId },
    open: TerminalAddress & { subscriptionId: SubscriptionId; grid: TerminalGrid },
    commandId: CommandId,
  ) {
    const live = this.running(open);
    if (!live) {
      if (this.journal.session(open)?.kind !== "starting") return;
      let waiting = this.early.get(open.terminalId);
      if (!waiting) {
        waiting = new Map();
        this.early.set(open.terminalId, waiting);
      }
      waiting.set(open.subscriptionId, () => this.attached(viewer, open, commandId));
      return;
    }
    live.viewers.set(open.subscriptionId, { peer: viewer.peer, wake: viewer.wake });
    watched.set(viewer.peer, this);
    void live.writer
      .attach({
        environmentSessionId: viewer.environmentSessionId,
        subscriptionId: open.subscriptionId,
        grid: open.grid,
        commandId,
        journal: this.journal,
        pty: live.pty,
      })
      .catch(() => {});
  }
  detached(open: TerminalAddress & { subscriptionId: SubscriptionId }) {
    this.early.get(open.terminalId)?.delete(open.subscriptionId);
    const live = this.running(open);
    if (!live?.viewers.delete(open.subscriptionId)) return;
    void live.writer
      .detach({ subscriptionId: open.subscriptionId, journal: this.journal, pty: live.pty })
      .catch(() => {});
  }
  recheck(peer: FlowPeer, allows: (thread: ThreadId, permission: PermissionItem) => boolean) {
    for (const live of this.live.values()) {
      const holder = live.writer.holder;
      if (
        holder &&
        live.viewers.get(holder)?.peer === peer &&
        !allows(live.writer.address.threadId, "term.input")
      )
        void live.writer.release(holder);
    }
  }
}

import type {
  CommandReceipt,
  ControlMessage,
  FlowPeer,
  SignedRequest,
  TerminalGap,
  TerminalOutput,
  TerminalSnapshot,
  TerminalSession,
  SubscriptionId,
  TransportFrame,
} from "@kraka/protocol";
import { advanceTerminalCursor, type TerminalCursor } from "./terminal";
type Attach = Extract<SignedRequest, { method: "terminal.attach" }>["payload"];
type Block = TerminalGap | TerminalSnapshot | TerminalOutput;
export type TerminalUpdate =
  | { kind: "state"; session: TerminalSession; subscriptionId: SubscriptionId }
  | { kind: "installed"; cursor: TerminalCursor; block: Block; bytes: Uint8Array }
  | { kind: "ended"; subscriptionId: SubscriptionId; reason: string };
type Watch = {
  open: Attach;
  cursor: TerminalCursor;
  bound: boolean;
  chunk: { block: TerminalSnapshot | TerminalOutput; bytes: Uint8Array; received: number } | null;
  staged: { block: Block; bytes: Uint8Array }[];
  state: TerminalSession | null;
};
export class TerminalObservations {
  private readonly watches = new Map<number, Watch>();
  constructor(
    private readonly peer: FlowPeer,
    private readonly install: (u: TerminalUpdate) => void,
  ) {}
  open(open: Attach) {
    if (this.byId(open.subscriptionId)) throw Error("Duplicate terminal subscription");
    this.peer.receive.open(open.streamId);
    const { threadId, terminalId, generation, subscriptionId, after } = open;
    this.watches.set(open.streamId, {
      open,
      cursor: { threadId, terminalId, generation, subscriptionId, next: after },
      bound: false,
      chunk: null,
      staged: [],
      state: null,
    });
  }
  private byId(id: SubscriptionId) {
    return [...this.watches.values()].find((w) => w.open.subscriptionId === id);
  }
  bind(open: Attach, r: CommandReceipt) {
    const w = this.watches.get(open.streamId);
    if (
      !w ||
      r.kind !== "accepted" ||
      r.result.kind !== "subscriptionOpened" ||
      r.result.subscriptionId !== open.subscriptionId ||
      r.result.streamId !== open.streamId
    ) {
      this.drop(open.streamId);
      if (r.kind === "accepted") throw Error("Mismatched terminal receipt");
      return;
    }
    w.bound = true;
    if (w.state)
      this.install({ kind: "state", subscriptionId: open.subscriptionId, session: w.state });
    for (const { block, bytes } of w.staged) this.complete(w, block, bytes);
    w.staged = [];
  }
  control(m: ControlMessage) {
    if (!("subscriptionId" in m)) return;
    const w = this.byId(m.subscriptionId);
    if (!w) return;
    if (m.kind === "terminal.state") {
      const s = m.session;
      if (
        s.threadId !== w.open.threadId ||
        s.terminalId !== w.open.terminalId ||
        s.generation !== w.open.generation
      )
        throw Error("Mismatched terminal state");
      w.state = s;
      if (w.bound) this.install({ kind: "state", session: s, subscriptionId: m.subscriptionId });
    } else if (m.kind === "terminal.gap") this.complete(w, m, new Uint8Array());
    else if (m.kind === "subscription.ended" || m.kind === "subscription.reset") {
      this.drop(w.open.streamId);
      this.install({
        kind: "ended",
        subscriptionId: m.subscriptionId,
        reason: m.kind === "subscription.ended" ? m.reason : "reset",
      });
    }
  }
  private complete(w: Watch, block: Block, bytes: Uint8Array) {
    if (!w.bound) {
      if (w.staged.length >= 2) throw Error("Too much unbound terminal output");
      w.staged.push({ block, bytes });
      return;
    }
    const result = advanceTerminalCursor(w.cursor, block, BigInt(bytes.length));
    if (result.kind === "rejected") throw Error("Invalid terminal byte range");
    if (result.kind === "ok") {
      this.install({ kind: "installed", cursor: result.value, block, bytes });
      w.cursor = result.value;
    }
  }
  data(f: Extract<TransportFrame, { lane: "data" }>, size: number) {
    const w = this.watches.get(f.streamId);
    if (!w) return false;
    if ("payload" in f) {
      const c = w.chunk;
      if (!c || c.block.content !== f.message.transferId) throw Error("Unexpected terminal bytes");
      c.bytes.set(f.payload, c.received);
      c.received += f.payload.length;
      if (c.received === c.bytes.length) {
        w.chunk = null;
        this.complete(w, c.block, c.bytes);
      }
    } else {
      const b = f.message;
      if (
        w.chunk ||
        (b.kind !== "terminal.snapshot" && b.kind !== "terminal.output") ||
        b.subscriptionId !== w.open.subscriptionId ||
        b.threadId !== w.open.threadId ||
        b.terminalId !== w.open.terminalId ||
        b.generation !== w.open.generation
      )
        throw Error("Unexpected terminal descriptor");
      const length = BigInt(b.kind === "terminal.snapshot" ? b.head : b.to) - BigInt(b.from);
      if (
        length < 0n ||
        length > (b.kind === "terminal.snapshot" ? 524288n : 16384n) ||
        (b.content === null) !== (length === 0n)
      )
        throw Error("Invalid terminal length");
      if (b.content === null) this.complete(w, b, new Uint8Array());
      else {
        this.peer.receive.declare(f.streamId, b.content, Number(length));
        w.chunk = { block: b, bytes: new Uint8Array(Number(length)), received: 0 };
      }
    }
    this.peer.control(this.peer.receive.consume(f.streamId, size));
    return true;
  }
  drop(id: number) {
    if (this.watches.delete(id)) this.peer.receive.cancel(id);
  }
  close() {
    this.watches.clear();
  }
}

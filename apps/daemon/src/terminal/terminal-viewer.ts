import * as v from "valibot";
import { terminalGap, type TerminalLogStore } from "@kraka/environment";
import {
  binarySource,
  ContentTransferIdSchema,
  TerminalOffsetSchema,
  wireBytes,
  type FlowPeer,
  type PullFrame,
  type SignedRequest,
  type TerminalSnapshot,
  type TerminalOutput,
  type TerminalOffset,
  type TerminalSession,
  type TransportFrame,
} from "@kraka/protocol";
import { addressOf } from "./terminal-supervisor";
type Attach = Extract<SignedRequest, { method: "terminal.attach" }>["payload"];
const off = (n: bigint) => v.parse(TerminalOffsetSchema, String(n));
type Packet = { message: TerminalSnapshot | TerminalOutput; bytes: Uint8Array };
const limit = 256 * 1024;
export class TerminalViewer {
  readonly id: number;
  private pending: Uint8Array[] = [];
  private queued = 0;
  private gap: TerminalOffset | null = null;
  private waitingForBoundary = false;
  private acknowledged: TerminalOffset;
  private delivered: TerminalOffset | null = null;
  private active: Packet | null = null;
  private chunks: PullFrame | null = null;
  private descriptor = false;
  private sourceEnd = false;
  private head: TerminalOffset;
  private next: TerminalOffset;
  private readonly address;
  constructor(
    readonly open: Attach,
    session: TerminalSession,
    private readonly log: TerminalLogStore,
    private readonly peer: FlowPeer,
    private readonly wake: () => void,
    dispose: () => void,
  ) {
    this.address = { ...addressOf(open), subscriptionId: open.subscriptionId };
    this.head = session.head;
    this.acknowledged = open.after;
    this.next = open.after;
    this.id = peer.send.open(
      open.subscriptionId,
      (n, cap) => this.pull(n, cap),
      (f) => this.sent(f),
      dispose,
    );
  }
  snapshot(minimum = this.next) {
    const from = this.log.snapshotFrom(this.open, minimum);
    this.waitingForBoundary = from === this.head && !this.log.safeHead(this.open);
    const g = terminalGap(this.address, this.next, from, this.head);
    if (g) this.peer.control(g);
    const bytes = this.log.readRange(this.open, from, this.head);
    this.active = {
      message: {
        kind: "terminal.snapshot",
        ...this.address,
        retainedFrom: this.log.readIndex(this.open).retainedFrom,
        from,
        head: this.head,
        content: bytes.length ? v.parse(ContentTransferIdSchema, crypto.randomUUID()) : null,
      },
      bytes,
    };
    this.wake();
  }
  publish(bytes: Uint8Array, through: TerminalOffset) {
    this.head = through;
    if (this.waitingForBoundary) {
      this.gap ??= this.next;
      this.flushGap();
    } else if (this.gap !== null) {
      if (BigInt(through) - BigInt(this.gap) > BigInt(limit)) this.gap = through;
    } else if (this.queued + bytes.length > limit) {
      this.gap = through;
      this.pending = [];
      this.queued = 0;
      this.flushGap();
    } else {
      this.pending.push(bytes);
      this.queued += bytes.length;
    }
    this.wake();
  }
  private flushGap() {
    if (!this.gap || this.active || this.delivered !== null) return;
    const resume = this.gap;
    this.gap = null;
    this.snapshot(resume);
  }
  ack(through: TerminalOffset) {
    if (through !== this.delivered) return BigInt(through) <= BigInt(this.acknowledged);
    this.next = through;
    this.acknowledged = through;
    this.delivered = null;
    this.flushGap();
    this.wake();
    return true;
  }
  end(reason: "clientClosed" | "authorizationRevoked") {
    this.peer.send.withdraw(this.id);
    this.peer.send.end(this.id, reason);
    this.wake();
  }
  private pull(n: number, cap: number): ReturnType<PullFrame> {
    if (this.delivered !== null) return null;
    if (!this.active) {
      const first = this.pending[0];
      if (!first) return null;
      const bytes = first.subarray(0, 16 * 1024);
      if (bytes.length === first.length) this.pending.shift();
      else this.pending[0] = first.subarray(bytes.length);
      this.queued -= bytes.length;
      this.active = {
        message: {
          kind: "terminal.output",
          ...this.address,
          from: this.next,
          to: off(BigInt(this.next) + BigInt(bytes.length)),
          content: v.parse(ContentTransferIdSchema, crypto.randomUUID()),
        },
        bytes,
      };
    }
    const { message, bytes } = this.active;
    if (!this.descriptor) {
      const f = {
        lane: "data" as const,
        epoch: this.peer.epoch,
        streamId: this.id,
        offsetBytes: n,
        message,
      };
      if (wireBytes(JSON.stringify(f), this.peer.port.utf8) > cap) return null;
      this.descriptor = true;
      return f;
    }
    if (!message.content) return null;
    this.chunks ??= binarySource({
      epoch: this.peer.epoch,
      streamId: this.id,
      transferId: message.content,
      length: bytes.length,
      utf8: this.peer.port.utf8,
      read: (offset, length) => {
        this.sourceEnd = offset + length === bytes.length;
        return bytes.subarray(offset, offset + length);
      },
    });
    return this.chunks(n, cap);
  }
  private sent(f: TransportFrame) {
    if (
      !this.active ||
      f.lane !== "data" ||
      (this.active.bytes.length && !("payload" in f && this.sourceEnd))
    )
      return;
    this.delivered =
      this.active.message.kind === "terminal.output"
        ? this.active.message.to
        : this.active.message.head;
    this.active = null;
    this.chunks = null;
    this.descriptor = false;
    this.sourceEnd = false;
  }
}

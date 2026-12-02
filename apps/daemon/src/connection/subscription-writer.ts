import {
  binarySource,
  ContentTransferIdSchema,
  TRANSPORT_LIMITS,
  wireBytes,
  subscriptionWirePage,
  type ControlMessage,
  type FlowPeer,
  type PullFrame,
  type RoundLiveFrame,
  type SubscriptionId,
  type SubscriptionPage,
} from "@kraka/protocol";
import * as v from "valibot";

type Begin = Extract<ControlMessage, { kind: "subscription.begin" }>;
type Pulled = NonNullable<ReturnType<PullFrame>>;
type LiveEntry = Omit<RoundLiveFrame, "kind" | "subscriptionId">;
export interface SubscriptionPass {
  begin: Begin;
  pages: Iterable<SubscriptionPage>;
}
export const LIVE_QUEUE_LIMIT = 65_536;
export const LIVE_FINAL_LIMIT_BYTES = 32_768;
const sameItem = (a: LiveEntry, b: LiveEntry) =>
  a.itemId === b.itemId &&
  a.role === b.role &&
  a.attemptId === b.attemptId &&
  a.roundId === b.roundId;

export class SubscriptionWriter {
  readonly id: number;
  private pass: { begin: Begin; pages: Iterator<SubscriptionPage>; count: number } | null = null;
  private page: SubscriptionPage | null = null;
  private chunk: PullFrame | null = null;
  private chunkEnd = false;
  private finalOffset: number | null = null;
  private live: LiveEntry[] = [];
  private liveLength = 0;
  private liveChunk: PullFrame | null = null;
  private liveChunkEnd = false;
  private liveTransfers = 0;
  constructor(
    private peer: FlowPeer,
    readonly subscriptionId: SubscriptionId,
    private wake: () => void,
  ) {
    this.id = peer.send.open(
      subscriptionId,
      (offset, capacity) => this.pull(offset, capacity),
      (frame) => {
        if (frame.lane === "data" && frame.offsetBytes === this.finalOffset) this.seal();
      },
      () => this.release(),
    );
  }
  offer(pass: SubscriptionPass) {
    if (this.pass || !this.peer.send.snapshot(this.id)) return false;
    if (pass.begin.subscriptionId !== this.subscriptionId)
      throw new Error("Unexpected subscription");
    if (!this.peer.send.control(pass.begin)) return false;
    this.pass = { begin: pass.begin, pages: pass.pages[Symbol.iterator](), count: 0 };
    this.wake();
    return true;
  }
  offerLive(entry: LiveEntry) {
    if (!this.peer.send.snapshot(this.id)) return;
    if (entry.final) {
      this.live = this.live.filter((queued) => !sameItem(queued, entry));
      this.live.push(entry);
    } else {
      const last = this.live.filter((queued) => sameItem(queued, entry)).at(-1);
      if (last && !last.final && last.offset + last.text.length === entry.offset)
        last.text += entry.text;
      else this.live.push({ ...entry });
    }
    this.liveLength = this.live.reduce((length, queued) => length + queued.text.length, 0);
    while (this.liveLength > LIVE_QUEUE_LIMIT) {
      const dropped = this.live.shift();
      if (!dropped) break;
      this.liveLength -= dropped.text.length;
    }
    this.wake();
  }
  end(reason: "backlogExceeded" | "clientClosed") {
    this.peer.send.end(this.id, reason);
    this.wake();
  }
  private pull(offsetBytes: number, capacity: number): ReturnType<PullFrame> {
    if (this.liveChunk) {
      const frame = this.liveChunk(offsetBytes, capacity);
      if (this.liveChunkEnd) {
        this.liveChunk = null;
        this.liveChunkEnd = false;
      }
      return frame;
    }
    const page = this.pullPage(offsetBytes, capacity);
    if (page !== "idle") return page;
    return this.pullLive(offsetBytes, capacity);
  }
  private pullPage(offsetBytes: number, capacity: number): ReturnType<PullFrame> | "idle" {
    const p = this.pass;
    if (!p || this.finalOffset !== null) return "idle";
    if (this.chunkEnd) {
      this.chunk = null;
      this.chunkEnd = false;
      this.page = null;
    }
    if (this.chunk) {
      const frame = this.chunk(offsetBytes, capacity);
      if (frame && this.chunkEnd && this.page?.pageCount === p.count)
        this.finalOffset = offsetBytes;
      return frame;
    }
    if (!this.page) {
      const next = p.pages.next();
      if (next.done) {
        if (this.peer.send.snapshot(this.id)?.sentBytes !== offsetBytes) return null;
        if (p.count !== 0) throw new Error("Incomplete source page sequence");
        this.seal();
        return "idle";
      }
      this.page = next.value;
      p.count++;
    }
    const frame = {
      lane: "data" as const,
      epoch: this.peer.epoch,
      streamId: this.id,
      offsetBytes,
      message: this.page,
    };
    const utf8 = this.peer.port.utf8;
    const wirePage = subscriptionWirePage(this.page);
    const size = wireBytes(JSON.stringify({ ...frame, message: wirePage }), utf8);
    if (size <= TRANSPORT_LIMITS.maxDataChunkBytes) {
      if (size > capacity) return null;
      if (this.page.pageNumber + 1 === this.page.pageCount) this.finalOffset = offsetBytes;
      this.page = null;
      return frame;
    }
    const bytes = utf8.encode(JSON.stringify(wirePage));
    const transferId = v.parse(ContentTransferIdSchema, `page-${this.id}-${offsetBytes}`);
    this.peer.control({
      kind: "transport.content",
      transferId,
      streamId: this.id,
      encoding: "utf8Json",
      byteLength: bytes.length,
    });
    this.chunk = binarySource({
      epoch: this.peer.epoch,
      streamId: this.id,
      transferId,
      length: bytes.length,
      utf8,
      read: (offset, n) => {
        this.chunkEnd = offset + n === bytes.length;
        return bytes.subarray(offset, offset + n);
      },
    });
    this.wake();
    return null;
  }
  private pullLive(offsetBytes: number, capacity: number): ReturnType<PullFrame> {
    const utf8 = this.peer.port.utf8;
    const limit = Math.min(capacity, TRANSPORT_LIMITS.maxDataChunkBytes);
    for (let entry = this.live[0]; entry; entry = this.live[0]) {
      const framed = (text: string, offset: number): Pulled => ({
        lane: "data",
        epoch: this.peer.epoch,
        streamId: this.id,
        offsetBytes,
        message: {
          kind: "round.live",
          subscriptionId: this.subscriptionId,
          threadId: entry.threadId,
          roundId: entry.roundId,
          attemptId: entry.attemptId,
          itemId: entry.itemId,
          role: entry.role,
          offset,
          text,
          final: entry.final,
        },
      });
      const sized = (frame: Pulled) => wireBytes(JSON.stringify(frame), utf8);
      const whole = framed(entry.text, entry.offset);
      const size = sized(whole);
      if (size <= limit) {
        this.dequeue();
        return whole;
      }
      if (size <= TRANSPORT_LIMITS.maxDataChunkBytes) return null;
      if (entry.final) {
        const bytes = utf8.encode(JSON.stringify(whole.message));
        this.dequeue();
        if (bytes.length > LIVE_FINAL_LIMIT_BYTES) continue;
        const transferId = v.parse(
          ContentTransferIdSchema,
          `live-${this.id}-${offsetBytes}-${++this.liveTransfers}`,
        );
        this.peer.control({
          kind: "transport.content",
          transferId,
          streamId: this.id,
          encoding: "utf8Json",
          byteLength: bytes.length,
        });
        this.liveChunk = binarySource({
          epoch: this.peer.epoch,
          streamId: this.id,
          transferId,
          length: bytes.length,
          utf8,
          read: (offset, n) => {
            this.liveChunkEnd = offset + n === bytes.length;
            return bytes.subarray(offset, offset + n);
          },
        });
        this.wake();
        return null;
      }
      const room = limit - sized(framed("", entry.offset + entry.text.length));
      let units = Math.min(entry.text.length, Math.max(room, 0));
      let piece = "";
      while (units > 0) {
        const last = entry.text.charCodeAt(units - 1);
        if (last >= 0xd800 && last <= 0xdbff && units < entry.text.length) units--;
        piece = entry.text.slice(0, units);
        const cost = utf8.encode(JSON.stringify(piece)).length - 2;
        if (cost <= room) break;
        units = Math.min(units - 1, Math.floor((units * room) / cost));
        piece = "";
      }
      if (!piece) {
        if (limit < TRANSPORT_LIMITS.maxDataChunkBytes) return null;
        this.dequeue();
        continue;
      }
      const frame = framed(piece, entry.offset);
      entry.offset += piece.length;
      entry.text = entry.text.slice(piece.length);
      this.liveLength -= piece.length;
      return frame;
    }
    return null;
  }
  private dequeue() {
    const entry = this.live.shift();
    if (entry) this.liveLength -= entry.text.length;
  }
  private seal() {
    const p = this.pass;
    if (!p) return;
    this.peer.control({
      kind: "subscription.seal",
      subscriptionId: this.subscriptionId,
      passId: p.begin.passId,
      pages: p.count,
      cursor: p.begin.through,
    });
    this.releasePass();
    this.wake();
  }
  private releasePass() {
    this.pass?.pages.return?.();
    this.finalOffset = null;
    this.chunk = null;
    this.chunkEnd = false;
    this.page = null;
    this.pass = null;
  }
  private release() {
    this.releasePass();
    this.live = [];
    this.liveLength = 0;
    this.liveChunk = null;
    this.liveChunkEnd = false;
  }
}

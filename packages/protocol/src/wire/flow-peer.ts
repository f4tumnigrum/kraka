import type { ConnectionId } from "../ids";
import {
  decodeFrame,
  InvalidStreamFrame,
  wireBytes,
  type Utf8,
  type WireMessage,
} from "./stream-codec";
import { FlowSender } from "./stream-flow";
import { FlowReceiver } from "./stream-receiver";
import type { ControlMessage, FlowWindow, TransportFrame } from "./transport";

export interface FlowPort {
  utf8: Utf8;
  now(): number;
  write(data: WireMessage): number;
  beforeSend?(): void;
  sentControl?(message: ControlMessage): void;
  fault?(): void;
}
export const MAX_DEFERRED_NOTICES = 256;
export interface FrameSink {
  control(message: ControlMessage): void;
  data(frame: Extract<TransportFrame, { lane: "data" }>, size: number): void;
  discarded(id: number): void;
}
export class FlowPeer {
  readonly send: FlowSender;
  readonly receive: FlowReceiver;
  private blocked = false;
  private closed = false;
  private faulted = false;
  private flushing = false;
  private readonly notices = new Map<string, ControlMessage>();
  constructor(
    readonly epoch: ConnectionId,
    readonly port: FlowPort,
    private readonly sink: FrameSink,
  ) {
    this.send = new FlowSender(epoch, port.utf8, port.sentControl);
    this.receive = new FlowReceiver(epoch);
  }
  get isClosed() {
    return this.closed;
  }
  get deferredNotices() {
    return this.notices.size;
  }
  offer(message: ControlMessage | FlowWindow) {
    if (this.send.control(message)) return true;
    if (this.closed || this.faulted || this.blocked || this.flushing) return false;
    this.flushing = true;
    try {
      this.port.beforeSend?.();
      this.flushControl();
    } finally {
      this.flushing = false;
    }
    return this.send.control(message);
  }
  control(message: ControlMessage | FlowWindow) {
    if (this.offer(message)) return;
    if (!this.port.fault) throw new Error("Control queue full or closed");
    this.fail();
  }
  notify(message: ControlMessage, key: string = message.kind) {
    if (this.closed) return;
    if (!this.notices.size && !this.send.pending.control && this.send.control(message)) return;
    this.notices.delete(key);
    this.notices.set(key, message);
    if (this.notices.size > MAX_DEFERRED_NOTICES) this.fail();
  }
  fail() {
    if (this.closed || this.faulted) return;
    if (!this.port.fault) throw new Error("Connection failed");
    this.faulted = true;
    this.notices.clear();
    this.port.fault();
  }
  contained<A extends unknown[]>(run: (...args: A) => void) {
    return (...args: A) => {
      if (this.closed) return;
      try {
        run(...args);
      } catch (error) {
        if (!this.port.fault) throw error;
        this.fail();
      }
    };
  }
  private flushNotices() {
    if (this.send.pending.control) return;
    for (const [key, message] of this.notices) {
      if (!this.send.control(message)) return;
      this.notices.delete(key);
    }
  }
  input(data: WireMessage) {
    if (this.closed) return;
    let frame: TransportFrame;
    try {
      frame = decodeFrame(data, this.port.utf8);
    } catch (error) {
      if (!(error instanceof InvalidStreamFrame) || error.epoch !== this.epoch) throw error;
      this.discard(error.streamId);
      return;
    }
    if (frame.epoch !== this.epoch) throw new Error("Unexpected connection epoch");
    if (frame.lane === "window") {
      if (this.send.window(frame, this.port.now()) === "failure")
        throw new Error("Invalid send window");
      return;
    }
    const size = wireBytes(data, this.port.utf8);
    if (frame.lane === "control") {
      this.receive.receive(frame, size);
      const message = frame.message;
      if (message.kind === "stream.reset") this.send.end(message.streamId, "clientClosed");
      this.sink.control(message);
    } else {
      try {
        this.receive.receive(frame, size);
        this.sink.data(frame, size);
      } catch {
        this.discard(frame.streamId);
      }
    }
  }
  private discard(id: number) {
    this.receive.cancel(id);
    this.sink.discarded(id);
    this.control({ kind: "stream.reset", streamId: id, reason: "contentChanged" });
  }
  pump(maxFrames = 32) {
    if (this.faulted) throw new Error("Connection failed");
    this.port.beforeSend?.();
    this.flushNotices();
    this.send.expire(this.port.now());
    for (let n = 0; n < maxFrames && !this.closed && !this.blocked; n++) {
      if (n) {
        this.port.beforeSend?.();
        this.flushNotices();
      }
      const reservation = this.send.next(this.port.now());
      if (!reservation) return false;
      const status = this.port.write(reservation.wire);
      if (status !== 0) this.send.accepted(reservation, this.port.now());
      this.blocked = status <= 0;
    }
    return !this.closed && !this.blocked;
  }
  flushControl() {
    while (!this.closed && !this.blocked && this.send.pending.control) {
      const reservation = this.send.next(this.port.now());
      if (reservation?.frame.lane === "data" || !reservation) return;
      const status = this.port.write(reservation.wire);
      if (status !== 0) this.send.accepted(reservation, this.port.now());
      this.blocked = status <= 0;
    }
  }
  drain() {
    this.blocked = false;
    return this.pump();
  }
  close() {
    this.closed = true;
    this.notices.clear();
    this.send.close();
    this.receive.close();
  }
}

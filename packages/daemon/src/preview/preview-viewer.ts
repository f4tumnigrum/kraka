import * as v from "valibot";
import {
  binarySource,
  ContentTransferIdSchema,
  PREVIEW_LIMITS,
  PreviewFrameNumberSchema,
  sendLogicalContent,
  TRANSPORT_LIMITS,
  type ControlMessage,
  type FlowPeer,
  type PreviewAddress,
  type PreviewFrame,
  type PreviewTabSnapshot,
  type PreviewWatch,
  type TransportFrame,
} from "@kraka/protocol";
import type { PreviewLoadingHost } from "@kraka/environment";

/** A tab snapshot or a host's listener sample can outgrow one control frame. */
export function sendPreviewNotice(
  peer: FlowPeer,
  message: Extract<ControlMessage, { kind: "preview.state" | "port.observations" }>,
) {
  const utf8 = peer.port.utf8;
  const data = utf8.encode(JSON.stringify(message));
  if (data.length + utf8.encode(peer.epoch).length + 88 <= TRANSPORT_LIMITS.maxControlFrameBytes)
    peer.control(message);
  else sendLogicalContent(peer, data, crypto.randomUUID());
}

type Image = { bytes: Uint8Array; sampledAt: number };
type ContentTransfer = v.InferOutput<typeof ContentTransferIdSchema>;
type InFlight = { number: PreviewFrame["frameNumber"]; image: Image };

export class PreviewViewer {
  readonly streamId: number;
  private readonly address: PreviewAddress;
  private frame = 0n;
  private inFlight: InFlight | null = null;
  private pending: Image | null = null;
  /** Pictures a read named by content reference. A newer sample never replaces one of these. */
  private readonly promised: { image: Image; transferId: ContentTransfer }[] = [];
  private closed = false;
  private descriptor = false;
  private sourceEnded = false;
  private transferId: v.InferOutput<typeof ContentTransferIdSchema> | null = null;
  private chunks: ReturnType<typeof binarySource> | null = null;
  private off: (() => void) | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private sampler: ReturnType<typeof setInterval> | undefined;
  private capturing = false;
  private captureAgain = false;

  constructor(
    readonly open: PreviewWatch,
    private snapshot: PreviewTabSnapshot,
    private readonly host: PreviewLoadingHost,
    private readonly peer: FlowPeer,
    private readonly wake: () => void,
    dispose: () => void,
  ) {
    this.address = open.address;
    this.streamId = peer.send.open(
      open.subscriptionId,
      (offset, cap) => this.pull(offset, cap),
      (frame) => this.sent(frame),
      () => {
        this.closed = true;
        this.off?.();
        clearTimeout(this.timer);
        clearInterval(this.sampler);
        dispose();
      },
    );
  }

  update(snapshot: PreviewTabSnapshot) {
    if (this.closed || !Bun.deepEquals(snapshot.address, this.address)) return;
    this.snapshot = snapshot;
    sendPreviewNotice(this.peer, { kind: "preview.state", snapshot });
    void this.capture();
  }

  async start(off: () => void) {
    this.off = off;
    await this.capture();
    this.sampler = setInterval(() => void this.capture(), 250);
  }

  ack(through: PreviewFrame["frameNumber"]) {
    if (!this.inFlight || through !== this.inFlight.number || !this.sourceEnded) return false;
    this.inFlight = null;
    clearTimeout(this.timer);
    const promised = this.promised.shift();
    if (promised) this.send(promised.image, promised.transferId);
    else if (this.pending) {
      const image = this.pending;
      this.pending = null;
      this.send(image);
    }
    this.wake();
    return true;
  }

  /** Sends this picture as a frame of the subscription and returns the content reference it will carry. */
  deliver(image: Image) {
    if (this.closed) return null;
    const transferId = v.parse(ContentTransferIdSchema, crypto.randomUUID());
    if (this.inFlight) this.promised.push({ image, transferId });
    else this.send(image, transferId);
    this.wake();
    return transferId;
  }

  end(reason: "clientClosed" | "authorizationRevoked" | "acknowledgementTimeout") {
    if (this.closed) return;
    this.closed = true;
    this.off?.();
    clearTimeout(this.timer);
    clearInterval(this.sampler);
    this.peer.send.withdraw(this.streamId);
    this.peer.send.end(this.streamId, reason);
    this.wake();
  }

  private async capture() {
    if (this.closed) return;
    // A tab that has not finished a load has no picture yet, and asking the browser for one
    // holds up the load. Its next state arrives through update(), which samples again.
    const loading = this.snapshot.navigation.kind;
    if (loading === "idle" || loading === "loading") return;
    if (this.capturing) {
      this.captureAgain = true;
      return;
    }
    this.capturing = true;
    try {
      const image = await this.host.capture({ address: this.address });
      if (this.closed) return;
      if (this.inFlight) this.pending = image;
      else this.send(image);
      this.wake();
    } catch {
      // A tab its host has not opened yet has no picture. The next sample or state tries again.
    } finally {
      this.capturing = false;
      if (this.captureAgain && !this.closed) {
        this.captureAgain = false;
        void this.capture();
      }
    }
  }

  private send(
    image: Image,
    transferId: ContentTransfer = v.parse(ContentTransferIdSchema, crypto.randomUUID()),
  ) {
    this.inFlight = {
      number: v.parse(PreviewFrameNumberSchema, String(++this.frame)),
      image,
    };
    this.transferId = transferId;
    this.descriptor = false;
    this.sourceEnded = false;
    this.chunks = binarySource({
      epoch: this.peer.epoch,
      streamId: this.streamId,
      transferId: this.transferId,
      length: image.bytes.length,
      utf8: this.peer.port.utf8,
      read: (offset, length) => {
        this.sourceEnded = offset + length === image.bytes.length;
        return image.bytes.subarray(offset, offset + length);
      },
    });
    clearTimeout(this.timer);
  }

  private pull(offset: number, capacity: number): ReturnType<import("@kraka/protocol").PullFrame> {
    const current = this.inFlight;
    if (!current || this.closed) return null;
    if (!this.descriptor) {
      const frame = {
        lane: "data" as const,
        epoch: this.peer.epoch,
        streamId: this.streamId,
        offsetBytes: offset,
        message: {
          kind: "preview.frame" as const,
          address: this.address,
          subscriptionId: this.open.subscriptionId,
          frameNumber: current.number,
          sampledAt: current.image.sampledAt,
          content: this.transferId!,
          byteLength: current.image.bytes.byteLength,
        },
      };
      if (this.peer.port.utf8.encode(JSON.stringify(frame)).length > capacity) return null;
      this.descriptor = true;
      return frame;
    }
    if (!this.chunks) return null;
    const frame = this.chunks(offset, capacity);
    return frame;
  }

  private sent(frame: TransportFrame) {
    const current = this.inFlight;
    if (!current || frame.lane !== "data") return;
    if (
      !("payload" in frame) ||
      frame.message.offsetBytes + frame.message.byteLength !== current.image.bytes.length
    )
      return;
    this.chunks = null;
    clearTimeout(this.timer);
    this.timer = setTimeout(
      () => this.end("acknowledgementTimeout"),
      PREVIEW_LIMITS.frameAckTimeoutMs,
    );
  }
}

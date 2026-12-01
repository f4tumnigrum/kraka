import {
  binarySource,
  ContentTransferIdSchema,
  SubscriptionIdSchema,
  type FlowPeer,
  type TransportFrame,
} from "@kraka/protocol";
import * as v from "valibot";
import type { AttachmentStore } from "@kraka/environment";

type Upload = {
  attachmentId: string;
  transferId: string;
  baseOffset: number;
  allowed(): boolean;
};

export class AttachmentTransfers {
  private uploads = new Map<number, Upload>();

  constructor(
    private readonly store: AttachmentStore,
    private readonly peer: FlowPeer,
    private readonly wake: () => void,
  ) {}

  openUpload(input: {
    attachmentId: string;
    transferId: string;
    allowed(): boolean;
    totalBytes: number;
    offsetBytes: number;
  }) {
    const remaining = input.totalBytes - input.offsetBytes;
    if (remaining < 1 || !Number.isSafeInteger(remaining)) return null;
    const streamId = this.peer.receive.assign();
    const transferId = v.parse(ContentTransferIdSchema, input.transferId);
    this.peer.receive.declare(streamId, transferId, remaining);
    this.uploads.set(streamId, {
      attachmentId: input.attachmentId,
      transferId,
      baseOffset: input.offsetBytes,
      allowed: input.allowed,
    });
    return streamId;
  }

  data(frame: Extract<TransportFrame, { lane: "data" }>, size: number) {
    const upload = this.uploads.get(frame.streamId);
    if (!upload) return false;
    if (!upload.allowed()) throw Error("Upload permission ended");
    if (!("payload" in frame) || frame.message.kind !== "content.chunk")
      throw Error("Expected an attachment content chunk");
    const result = this.store.appendChunk(
      upload.attachmentId,
      upload.transferId,
      upload.baseOffset + frame.message.offsetBytes,
      frame.payload,
      this.store.clock(),
    );
    if (result.kind === "rejected") throw Error(result.reason);
    this.peer.control(this.peer.receive.consume(frame.streamId, size));
    if (result.attachment) {
      this.uploads.delete(frame.streamId);
      this.peer.receive.cancel(frame.streamId);
    }
    this.wake();
    return true;
  }

  discarded(streamId: number) {
    this.uploads.delete(streamId);
  }

  openDownload(input: { transferId: string; bytes: Uint8Array; allowed(): boolean }) {
    const streamId = this.peer.send.nextStreamId;
    if (!this.peer.send.canOpen(streamId)) return null;
    const transferId = v.parse(ContentTransferIdSchema, input.transferId);
    const source = binarySource({
      epoch: this.peer.epoch,
      streamId,
      transferId,
      length: input.bytes.byteLength,
      utf8: this.peer.port.utf8,
      read: (offset, length) => input.bytes.subarray(offset, offset + length),
    });
    const pull: ReturnType<typeof binarySource> = (offset, capacity) => {
      if (!input.allowed()) {
        this.peer.send.end(streamId, "authorizationRevoked");
        return null;
      }
      return source(offset, capacity);
    };
    const openedStreamId = this.peer.send.open(
      v.parse(SubscriptionIdSchema, transferId),
      pull,
      (frame) => {
        if (
          "payload" in frame &&
          frame.message.offsetBytes + frame.payload.byteLength === input.bytes.byteLength
        )
          this.peer.send.finishAfterConsumption(streamId);
      },
    );
    if (openedStreamId !== streamId) {
      this.peer.send.finish(openedStreamId);
      return null;
    }
    this.peer.control({
      kind: "transport.content",
      transferId,
      streamId,
      byteLength: input.bytes.byteLength,
      encoding: "utf8Json",
    });
    this.wake();
    return streamId;
  }

  openEmptyDownload() {
    const streamId = this.peer.send.nextStreamId;
    if (!this.peer.send.canOpen(streamId)) return null;
    const id = this.peer.send.open(v.parse(SubscriptionIdSchema, "empty-attachment"), () => null);
    if (id !== streamId) {
      this.peer.send.finish(id);
      return null;
    }
    this.peer.send.finish(id);
    return id;
  }

  close() {
    this.uploads.clear();
  }
}

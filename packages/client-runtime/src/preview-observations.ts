import * as v from "valibot";
import {
  ContentTransferIdSchema,
  ControlMessageSchema,
  TRANSPORT_LIMITS,
  type CommandReceipt,
  type ControlMessage,
  type FlowPeer,
  type PreviewAddress,
  type PreviewFrame,
  type PreviewTabSnapshot,
  type PreviewWatch,
  type PortObservationResultSchema,
  type ThreadId,
  type SignedRequest,
  type TransportFrame,
  matchesPreviewAddress,
} from "@kraka/protocol";

export type PreviewUpdate =
  | { kind: "state"; snapshot: PreviewTabSnapshot }
  | { kind: "frame"; frame: PreviewFrame; bytes: Uint8Array }
  | { kind: "ended"; subscriptionId: PreviewWatch["subscriptionId"]; reason: string };
export type PortObservationUpdate = {
  threadId: ThreadId;
  result: v.InferOutput<typeof PortObservationResultSchema>;
};
type FrameBuffer = { frame: PreviewFrame; bytes: Uint8Array; received: number };
type Watch = {
  request: Extract<SignedRequest, { method: "preview.watch" }>;
  bound: boolean;
  frame: FrameBuffer | null;
  staged: PreviewUpdate[];
};

export class PreviewObservations {
  private readonly watches = new Map<number, Watch>();
  private readonly latestStates = new Map<string, PreviewTabSnapshot>();
  private readonly refreshing = new Set<string>();
  private readonly notices = new Map<number, { bytes: Uint8Array; received: number }>();
  private observingPorts = false;

  constructor(
    private readonly peer: FlowPeer,
    private readonly install: (update: PreviewUpdate) => void,
    private readonly acknowledge: (
      address: PreviewAddress,
      subscriptionId: PreviewWatch["subscriptionId"],
      through: PreviewFrame["frameNumber"],
    ) => void,
    private readonly ports: (update: PortObservationUpdate) => void,
    private readonly refresh: (threadId: ThreadId) => Promise<readonly PreviewTabSnapshot[]>,
  ) {}

  open(request: Extract<SignedRequest, { method: "preview.watch" }>) {
    if (this.bySubscription(request.payload.subscriptionId))
      throw Error("Duplicate preview subscription");
    this.peer.receive.open(request.payload.streamId);
    this.watches.set(request.payload.streamId, { request, bound: false, frame: null, staged: [] });
  }

  observePorts() {
    this.observingPorts = true;
  }

  /** A tab snapshot or listener sample too large for one control frame arrives as declared content. */
  declare(message: Extract<ControlMessage, { kind: "transport.content" }>) {
    if (!this.observingPorts && !this.watches.size) return false;
    const staged = [...this.notices.values()].reduce((sum, notice) => sum + notice.bytes.length, 0);
    if (
      this.notices.has(message.streamId) ||
      message.byteLength < 1 ||
      staged + message.byteLength > TRANSPORT_LIMITS.maxPendingDataBytes
    )
      throw Error("Preview notice budget exceeded");
    this.peer.receive.open(message.streamId);
    this.peer.receive.declare(message.streamId, message.transferId, message.byteLength);
    this.notices.set(message.streamId, {
      bytes: new Uint8Array(message.byteLength),
      received: 0,
    });
    return true;
  }

  bind(request: Extract<SignedRequest, { method: "preview.watch" }>, receipt: CommandReceipt) {
    const watch = this.watches.get(request.payload.streamId);
    if (
      !watch ||
      receipt.kind !== "accepted" ||
      receipt.result.kind !== "subscriptionOpened" ||
      receipt.result.streamId !== request.payload.streamId ||
      receipt.result.subscriptionId !== request.payload.subscriptionId
    ) {
      this.drop(request.payload.streamId);
      if (receipt.kind === "accepted") throw Error("Mismatched preview receipt");
      return;
    }
    watch.bound = true;
    for (const update of watch.staged) this.install(update);
    watch.staged = [];
  }

  control(message: ControlMessage) {
    if (message.kind === "port.observations") {
      this.ports({ threadId: message.threadId, result: message.result });
      return;
    }
    if (message.kind === "preview.state") {
      const watch = [...this.watches.values()].find((entry) =>
        this.matches(entry.request.payload.address, message.snapshot.address),
      );
      if (watch) this.applyState(watch, message.snapshot);
      return;
    }
    if (message.kind !== "subscription.ended" && message.kind !== "subscription.reset") return;
    const watch = this.bySubscription(message.subscriptionId);
    if (!watch) return;
    this.drop(watch.request.payload.streamId);
    this.install({
      kind: "ended",
      subscriptionId: message.subscriptionId,
      reason: message.kind === "subscription.ended" ? message.reason : "reset",
    });
  }

  data(
    frame: Extract<TransportFrame, { lane: "data" }>,
    size: number,
    accept: (notice: ControlMessage) => void = (notice) => this.control(notice),
  ) {
    const notice = this.notices.get(frame.streamId);
    if (notice) {
      if (!("payload" in frame)) throw Error("Unexpected preview notice frame");
      notice.bytes.set(frame.payload, notice.received);
      notice.received += frame.payload.length;
      this.peer.control(this.peer.receive.consume(frame.streamId, size));
      if (notice.received !== notice.bytes.length) return true;
      this.notices.delete(frame.streamId);
      this.peer.receive.cancel(frame.streamId);
      const message = v.parse(
        ControlMessageSchema,
        JSON.parse(this.peer.port.utf8.decode(notice.bytes)),
      );
      if (message.kind !== "preview.state" && message.kind !== "port.observations")
        throw Error("Unexpected preview notice");
      accept(message);
      return true;
    }
    const watch = this.watches.get(frame.streamId);
    if (!watch) return false;
    if ("payload" in frame) {
      const current = watch.frame;
      if (!current || current.frame.content !== frame.message.transferId)
        throw Error("Unexpected preview frame bytes");
      current.bytes.set(frame.payload, current.received);
      current.received += frame.payload.length;
      if (current.received === current.bytes.length) {
        watch.frame = null;
        this.publish(watch, { kind: "frame", frame: current.frame, bytes: current.bytes });
        this.acknowledge(
          watch.request.payload.address,
          watch.request.payload.subscriptionId,
          current.frame.frameNumber,
        );
      }
    } else {
      const message = frame.message;
      if (
        watch.frame ||
        message.kind !== "preview.frame" ||
        !this.matches(watch.request.payload.address, message.address) ||
        message.subscriptionId !== watch.request.payload.subscriptionId ||
        message.byteLength < 1 ||
        message.byteLength > 32 * 1024 * 1024
      )
        throw Error("Unexpected preview descriptor");
      this.peer.receive.declare(frame.streamId, message.content, message.byteLength);
      watch.frame = { frame: message, bytes: new Uint8Array(message.byteLength), received: 0 };
    }
    this.peer.control(this.peer.receive.consume(frame.streamId, size));
    return true;
  }

  drop(streamId: number) {
    if (this.watches.delete(streamId)) this.peer.receive.cancel(streamId);
  }

  close() {
    this.notices.clear();
    this.watches.clear();
    this.latestStates.clear();
    this.refreshing.clear();
  }

  private bySubscription(id: PreviewWatch["subscriptionId"]) {
    return [...this.watches.values()].find((watch) => watch.request.payload.subscriptionId === id);
  }

  private publish(watch: Watch, update: PreviewUpdate) {
    if (watch.bound) this.install(update);
    else watch.staged.push(update);
  }

  private applyState(watch: Watch, snapshot: PreviewTabSnapshot) {
    const tabId = snapshot.address.tabId;
    const current = this.latestStates.get(tabId);
    if (current && BigInt(snapshot.stateVersion) <= BigInt(current.stateVersion)) return;
    if (current && BigInt(snapshot.stateVersion) > BigInt(current.stateVersion) + 1n) {
      if (this.refreshing.has(tabId)) return;
      this.refreshing.add(tabId);
      void this.refresh(snapshot.address.threadId)
        .then((tabs) => {
          if (!this.watches.has(watch.request.payload.streamId)) return;
          const latest = this.latestStates.get(tabId);
          const fresh = tabs.find((candidate) => this.matches(candidate.address, snapshot.address));
          if (fresh && (!latest || BigInt(fresh.stateVersion) > BigInt(latest.stateVersion))) {
            this.latestStates.set(tabId, fresh);
            this.publish(watch, { kind: "state", snapshot: fresh });
          }
        })
        .finally(() => this.refreshing.delete(tabId));
      return;
    }
    this.latestStates.set(tabId, snapshot);
    this.publish(watch, { kind: "state", snapshot });
  }

  private matches(expected: PreviewAddress, actual: PreviewAddress) {
    return matchesPreviewAddress(expected, actual);
  }
}

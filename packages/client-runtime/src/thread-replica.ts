import * as v from "valibot";
import {
  listShapeVersion,
  sameRange,
  type ProjectId,
  type ThreadId,
  FlowPeer,
  matchesAuthorizedConfiguration,
  sendLogicalRequest,
  SERVER_STREAM_FLOOR,
  SERVER_STREAMS_MINOR,
  TRANSPORT_LIMITS,
  CommandReceiptSchema,
  type PrivateSecretRequest,
  keyString,
  type AuthorizationExpectation,
  type ClientAuthentication,
  type CommandReceipt,
  type CommandId,
  type TextReturnResult,
  type ControlMessage,
  type FlowPort,
  type SignedRequest,
  type HistoryPage,
  HistoryPageSchema,
  type ServerHello,
  type SubscriptionPage,
  type TransportFrame,
  type SyncCursor,
  type SubscriptionId,
  ToolActivityDetailFrameSchema,
  RoundLiveFrameSchema,
  type RoundLiveFrame,
  type ThreadUsageChanged,
  TOOL_ACTIVITY_DETAIL_MINOR,
  ATTACHMENT_TRANSFERS_MINOR,
  CHILD_CONTROL_MINOR,
  USAGE_CONTEXT_MINOR,
  MAX_ATTACHMENT_BYTES,
  ContentTransferIdSchema,
  SubscriptionIdSchema,
  binarySource,
  type AttachmentReference,
  type AttachmentTarget,
  type UploadedAttachment,
  type WorkspaceAssetSource,
  type ToolActivityDetailFrame,
} from "@kraka/protocol";
import { installEarlierPage } from "./thread-list";
import type { EarlierSettledRequest } from "@kraka/protocol";
import { ThreadInstallation } from "./thread-installation";
import {
  reflectInputReceipt,
  emptyThreadCache,
  installHistoryPage,
  scopeKey,
  type ThreadCache,
  type ThreadCacheStore,
} from "./thread-pass";
import {
  decodeActivityBody,
  type ToolActivityReadOutcome,
  type ToolActivityView,
} from "./tool-activity";

function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
declare const crypto: {
  subtle: { digest(algorithm: "SHA-256", bytes: Uint8Array<ArrayBuffer>): Promise<ArrayBuffer> };
};
type AttachmentDownloadState = {
  transferId: string;
  streamId: number | null;
  byteLength: number | null;
  digest: string | null;
  chunks: Uint8Array[];
  received: number;
  result: ReturnType<typeof deferred<Uint8Array>>;
};
type Open = Extract<SignedRequest, { method: "subscription.openThread" }>;
type ActivityOpen = Extract<SignedRequest, { method: "tool.readActivity" }>;
type ActivityReadState = {
  request: ActivityOpen;
  subscriptionId: SubscriptionId;
  onVersion: (view: ToolActivityView) => void;
  onError?: (error: Error) => void;
  frame: ToolActivityDetailFrame | null;
  chain: Promise<void>;
  bound: ReturnType<typeof deferred<boolean>>;
  detached: boolean;
  lastVersion: string | null;
};
type Host = {
  store: ThreadCacheStore;
  read: () => ThreadCache;
  sign: (
    method: SignedRequest["method"],
    payload: unknown,
    commandId?: CommandId,
  ) => SignedRequest | Promise<SignedRequest>;
  id: () => SubscriptionId;
  handshake?: (
    message: Extract<
      ControlMessage,
      { kind: "session.authorized" | "session.configuration" | "session.rejected" }
    >,
  ) => void;
  opened?: (sub: ThreadInstallation) => void;
  staleBase?: () => void;
  receipt?: () => void;
  textReturned?: (commandId: CommandId, result: TextReturnResult) => void;
  pageStaged?: (page: SubscriptionPage) => void | Promise<void>;
  acknowledged?: (head: SyncCursor) => void;
  installed?: (head: SyncCursor) => void;
  received?: (kind: string, message: unknown) => void;
  usageChanged?: (notice: ThreadUsageChanged) => void;
  live?: (frame: RoundLiveFrame) => void;
};
const SIGNED_ENVELOPE_BYTES = 2_048;
export class ThreadReplica {
  readonly peer: FlowPeer;
  readonly ready: Promise<void>;
  private readySignal = deferred<void>();
  private authorized: Extract<ControlMessage, { kind: "session.authorized" }> | null = null;
  private configured = false;
  private streams = new Map<number, ThreadInstallation>();
  private reads = new Map<
    number,
    {
      request: Extract<SignedRequest, { method: "thread.readHistory" }>;
      head: SyncCursor;
      bound: boolean;
      page: HistoryPage | null;
      allows: Parameters<typeof installHistoryPage>[2]["allows"];
      result: ReturnType<typeof deferred<HistoryPage>>;
    }
  >();
  private activityReads = new Map<number, ActivityReadState>();
  private pendingDownloads = new Map<string, AttachmentDownloadState>();
  private attachmentDownloads = new Map<number, AttachmentDownloadState>();
  private parts = new Map<
    number,
    { chunks: Uint8Array[]; length: number; received: number; transferId?: string }
  >();
  private commands = new Map<
    string,
    {
      request: SignedRequest | PrivateSecretRequest;
      done: ReturnType<typeof deferred<CommandReceipt>>;
      reflectInCache: boolean;
    }
  >();
  private lastId = 0;
  private closed = false;
  constructor(
    readonly hello: ServerHello,
    private expected: AuthorizationExpectation,
    port: FlowPort,
    private host: Host,
  ) {
    this.ready = this.readySignal.promise;
    this.peer = new FlowPeer(hello.connectionId, port, {
      control: (m) => this.control(m),
      data: (f, n) => this.data(f, n),
      discarded: (id) => {
        this.attachmentDownloads.get(id)?.result.reject(Error("Attachment transfer interrupted"));
        const command = this.receiptStreams.get(id);
        if (command) {
          this.commands.get(command)?.done.reject(Error("Command receipt interrupted"));
          this.commands.delete(command);
          this.receiptStreams.delete(id);
          this.parts.delete(id);
        }
        this.streams.get(id)?.discarded();
        const viewer = this.activityReads.get(id);
        if (viewer) {
          viewer.onError?.(Error("Activity transfer reset"));
          this.closeActivityLocal(id, viewer);
        }
      },
    });
  }
  authenticate(
    first: Extract<TransportFrame, { lane: "control" }>,
    size: number,
    auth: ClientAuthentication,
  ) {
    this.peer.receive.receive(first, size);
    this.peer.control(auth);
    this.peer.pump();
  }
  private request(r: SignedRequest | PrivateSecretRequest, reflectInCache = true) {
    if (this.closed || !this.configured) throw Error("Session unavailable");
    if (this.commands.has(r.commandId)) throw Error("Command already outstanding");
    const done = deferred<CommandReceipt>();
    this.commands.set(r.commandId, { request: r, done, reflectInCache });
    try {
      sendLogicalRequest(this.peer, r);
      this.peer.pump();
    } catch (e) {
      this.commands.delete(r.commandId);
      throw e;
    }
    return done.promise;
  }
  private releaseHeld: (() => void) | null = null;
  private readonly sending = new Set<Promise<unknown>>();
  private gate: ReturnType<typeof deferred<void>> | null = null;
  private allocation = Promise.resolve();
  private get sharedStreams() {
    return this.expected.protocolVersion.minor < SERVER_STREAMS_MINOR;
  }
  private openServerStream(id: number) {
    if (!this.sharedStreams) {
      if (id < SERVER_STREAM_FLOOR) return false;
    } else if (id !== this.lastId + 1) return false;
    else this.lastId = id;
    this.peer.receive.open(id);
    return true;
  }
  private async reserve() {
    if (!this.sharedStreams) return;
    const previous = this.allocation;
    const turn = deferred<void>();
    this.allocation = turn.promise;
    await previous;
    while (!this.closed && (this.sending.size > 0 || this.commands.size > 0))
      await Promise.allSettled([
        ...this.sending,
        ...[...this.commands.values()].map((command) => command.done.promise),
      ]);
    this.releaseHeld = () => {
      this.releaseHeld = null;
      this.gate?.resolve();
      this.gate = null;
      turn.resolve();
    };
  }
  private signAllocating(method: SignedRequest["method"], payload: unknown) {
    const signed = this.sign(method, payload);
    if (!this.sharedStreams) return signed;
    const gate = deferred<void>();
    this.gate = gate;
    const chain = this.signing;
    this.signing = chain.then(() => gate.promise);
    return signed;
  }
  private release() {
    this.releaseHeld?.();
  }
  private settingListeners = new Set<(r: CommandReceipt) => Promise<void>>();
  onSettingReceipt(receive: (r: CommandReceipt) => Promise<void>) {
    this.settingListeners.add(receive);
    return () => {
      this.settingListeners.delete(receive);
    };
  }
  private receiptStreams = new Map<number, CommandId>();
  private signing = Promise.resolve();
  private sign(method: SignedRequest["method"], payload: unknown, commandId?: CommandId) {
    const signed = this.signing.then(() => this.host.sign(method, payload, commandId));
    this.signing = signed.then(
      () => {},
      () => {},
    );
    const settled = signed.then(
      () => undefined,
      () => undefined,
    );
    this.sending.add(settled);
    void settled.then(() => this.sending.delete(settled));
    return signed;
  }
  private streamTurn = Promise.resolve();
  private orderStream<T>(work: () => Promise<T>) {
    const result = this.streamTurn.then(work);
    this.streamTurn = result.then(
      () => {},
      () => {},
    );
    return result;
  }
  async rpc(method: SignedRequest["method"], payload: unknown, commandId?: CommandId) {
    if (
      method === "thread.stopChildren" &&
      this.expected.protocolVersion.minor < CHILD_CONTROL_MINOR
    )
      throw Error("Child control is not negotiated");
    if (method === "usage.readHistory" && this.expected.protocolVersion.minor < USAGE_CONTEXT_MINOR)
      throw Error("Usage history is not negotiated");
    const send = async () => {
      const signed = await this.sign(method, payload, commandId);
      if (commandId && signed.commandId !== commandId) throw Error("Signed command ID changed");
      return this.request(signed);
    };
    return method.startsWith("todo.") || method === "settings.read" || method === "settings.write"
      ? this.orderStream(send)
      : send();
  }
  async submitInput(
    intent: Pick<
      Extract<SignedRequest, { method: "input.send" }>,
      "method" | "payload" | "commandId"
    >,
    active: () => boolean,
    expire?: (run: () => void) => () => void,
  ) {
    const request = await this.sign(intent.method, intent.payload, intent.commandId);
    if (!active() || request.method !== intent.method || request.commandId !== intent.commandId)
      throw Error("Input scope changed");
    const pending = this.request(request, false);
    const cancel = expire?.(() => {
      const slot = this.commands.get(request.commandId);
      if (slot?.request !== request) return;
      this.commands.delete(request.commandId);
      slot.done.reject(Error("Input receipt timed out"));
    });
    try {
      return { request, receipt: await pending };
    } finally {
      cancel?.();
    }
  }
  async submitQueueEdit(
    intent: Extract<SignedRequest, { method: "input.editQueued" }>["payload"],
    commandId: CommandId,
  ) {
    const request = await this.sign("input.editQueued", intent, commandId);
    if (request.method !== "input.editQueued" || request.commandId !== commandId)
      throw Error("Unexpected edit");
    return { request, receipt: await this.request(request) };
  }
  async submitSecret(sign: () => Promise<PrivateSecretRequest>) {
    if (!this.authorized?.features.includes("privateSecretSubmission"))
      throw Error("Confidential submission unavailable");
    return this.orderStream(async () => {
      const signed = this.signing.then(sign);
      this.signing = signed.then(
        () => {},
        () => {},
      );
      return this.request(await signed);
    });
  }
  async uploadAttachment(input: {
    attachmentId: AttachmentReference["id"];
    target: AttachmentTarget;
    mediaType: string;
    bytes: Uint8Array;
  }): Promise<UploadedAttachment> {
    if (
      this.expected.protocolVersion.minor < ATTACHMENT_TRANSFERS_MINOR ||
      !this.expected.features.includes("attachmentTransfers")
    )
      throw Error("Attachment transfers are not negotiated");
    if (input.bytes.byteLength > MAX_ATTACHMENT_BYTES) throw Error("Attachment is too large");
    const digest = await this.byteDigest(input.bytes);
    const transferId = v.parse(ContentTransferIdSchema, this.host.id());
    const receipt = await this.rpc("attachment.upload", {
      transferId,
      attachmentId: input.attachmentId,
      target: input.target,
      byteLength: input.bytes.byteLength,
      mediaType: input.mediaType,
      digest,
    });
    if (receipt.kind !== "accepted")
      throw Error(receipt.kind === "rejected" ? receipt.failure.kind : "Upload failed");
    if (receipt.result.kind === "attachmentUploaded") {
      if (receipt.result.attachment.digest !== digest) throw Error("Upload digest changed");
      return receipt.result.attachment;
    }
    if (receipt.result.kind !== "contentTransferOpened") throw Error("Upload was not opened");
    const offsetBytes = receipt.result.offsetBytes ?? 0;
    if (offsetBytes > input.bytes.byteLength) throw Error("Upload offset exceeds the file size");
    if (offsetBytes < input.bytes.byteLength)
      await this.sendAttachmentBytes({
        transferId,
        streamId: receipt.result.streamId,
        bytes: input.bytes,
        offsetBytes,
      });
    const status = await this.rpc("attachment.status", { attachmentId: input.attachmentId });
    if (
      status.kind !== "accepted" ||
      status.result.kind !== "attachmentStatus" ||
      status.result.status.kind !== "complete" ||
      status.result.status.attachment.digest !== digest
    )
      throw Error("Attachment upload did not complete with the expected digest");
    return status.result.status.attachment;
  }

  async downloadAttachment(
    input:
      | { threadId: ThreadId; source: { kind: "attachment"; attachment: AttachmentReference } }
      | {
          threadId: ThreadId;
          source: WorkspaceAssetSource;
        },
  ) {
    if (
      this.expected.protocolVersion.minor < ATTACHMENT_TRANSFERS_MINOR ||
      !this.expected.features.includes("attachmentTransfers")
    )
      throw Error("Attachment transfers are not negotiated");
    const transferId = v.parse(ContentTransferIdSchema, this.host.id());
    const state: AttachmentDownloadState = {
      transferId,
      streamId: null,
      byteLength: null,
      digest: null,
      chunks: [],
      received: 0,
      result: deferred<Uint8Array>(),
    };
    void state.result.promise.catch(() => {});
    this.pendingDownloads.set(transferId, state);
    try {
      const receipt = await this.rpc("attachment.download", {
        ...input,
        transferId,
      });
      if (
        receipt.kind !== "accepted" ||
        receipt.result.kind !== "attachmentDownloadOpened" ||
        receipt.result.transferId !== transferId
      )
        throw Error(
          receipt.kind === "rejected" ? receipt.failure.kind : "Attachment download failed",
        );
      if (state.byteLength === 0) {
        const empty = new Uint8Array();
        if ((await this.byteDigest(empty)) !== state.digest)
          throw Error("Attachment digest mismatch");
        return empty;
      }
      return await state.result.promise;
    } finally {
      this.pendingDownloads.delete(transferId);
      if (state.streamId !== null) {
        this.attachmentDownloads.delete(state.streamId);
        this.peer.receive.cancel(state.streamId);
      }
    }
  }

  private async sendAttachmentBytes(input: {
    transferId: string;
    streamId: number;
    bytes: Uint8Array;
    offsetBytes: number;
  }) {
    const length = input.bytes.byteLength - input.offsetBytes;
    if (length < 1) return;
    const sent = deferred<void>();
    let streamId = 0;
    const pull = binarySource({
      epoch: this.peer.epoch,
      streamId: input.streamId,
      transferId: v.parse(ContentTransferIdSchema, input.transferId),
      length,
      utf8: this.peer.port.utf8,
      read: (offset, size) =>
        input.bytes.subarray(input.offsetBytes + offset, input.offsetBytes + offset + size),
    });
    streamId = this.peer.send.open(
      v.parse(SubscriptionIdSchema, input.transferId),
      pull,
      (frame) => {
        if ("payload" in frame && frame.message.offsetBytes + frame.payload.byteLength === length)
          this.peer.send.finishAfterConsumption(streamId);
      },
      () => sent.resolve(),
      input.streamId,
    );
    if (streamId !== input.streamId) {
      this.peer.send.finish(streamId);
      throw Error(`Server assigned attachment stream ${input.streamId}, client opened ${streamId}`);
    }
    this.peer.pump();
    await sent.promise;
  }

  private async byteDigest(bytes: Uint8Array) {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", Uint8Array.from(bytes)));
    return Array.from(digest, (part) => part.toString(16).padStart(2, "0")).join("");
  }
  private async invalidate(cursor: SyncCursor | null, listShapeChanged = false) {
    if (!cursor) return;
    await this.host.store.transact((old) => {
      const key = scopeKey(cursor),
        current = old.scopes[key]?.cursor;
      if (!current || !sameRange(current, cursor)) return { next: old, result: undefined };
      if (listShapeChanged && cursor.scope.kind === "list") {
        const scopes = { ...old.scopes };
        delete scopes[key];
        return { next: { ...old, scopes }, result: undefined };
      }
      return { next: emptyThreadCache(), result: undefined };
    });
  }
  openList(projectId: ProjectId | null, cached: SyncCursor | null, cold = false, mayReset = true) {
    return this.orderStream(() =>
      this.openScope({ kind: "list", projectId }, cached, cold, mayReset),
    );
  }
  async open(
    threadId: Open["payload"]["threadId"],
    cached: SyncCursor | null,
    cold = false,
    mayReset = true,
  ) {
    return this.orderStream(() =>
      this.openScope({ kind: "thread", threadId }, cached, cold, mayReset),
    );
  }
  private async openScope(
    scope: { kind: "list"; projectId: ProjectId | null } | { kind: "thread"; threadId: ThreadId },
    cached: SyncCursor | null,
    cold = false,
    mayReset = true,
  ) {
    await this.reserve();
    try {
      return await this.openReserved(scope, cached, cold, mayReset);
    } finally {
      this.release();
    }
  }
  private async openReserved(
    scope: { kind: "list"; projectId: ProjectId | null } | { kind: "thread"; threadId: ThreadId },
    cached: SyncCursor | null,
    cold: boolean,
    mayReset: boolean,
  ) {
    const cache = this.host.read();
    const streamId = ++this.lastId,
      subscriptionId = this.host.id();
    const intent = (after: SyncCursor | null) => {
      const members = after ? Object.values(cache.scopes[scopeKey(after)]?.members ?? {}) : [];
      const knownWindow = members.flatMap((key) => {
        const row = cache.rows[keyString(key)];
        return row?.row ? [{ key, version: row.version }] : [];
      });
      const recheckTodos = after
        ? Object.values(cache.rows).flatMap(({ row }) =>
            row?.objectType === "todoRequest" &&
            (scope.kind === "list" || row.value.threadId === scope.threadId) &&
            row.value.state.kind === "open"
              ? [row.value.id]
              : [],
          )
        : [];
      const membership = after && cache.scopes[scopeKey(after)];
      return scope.kind === "list"
        ? ({
            method: "subscription.openList",
            payload: {
              projectId: scope.projectId,
              streamId,
              subscriptionId,
              after,
              windowShapeVersion: listShapeVersion(this.expected.protocolVersion.minor),
              knownThreads: membership
                ? Object.values(membership.listRows ?? {}).map(({ threadId, version }) => ({
                    threadId,
                    version,
                  }))
                : [],
              recheckTodos: [
                ...new Set([
                  ...recheckTodos,
                  ...(membership
                    ? Object.values(membership.facts ?? {}).flatMap((f) =>
                        [f.root, ...f.descendants].flatMap((s) =>
                          s.requests
                            .filter((r) => r.request.state.kind === "open")
                            .map((r) => r.request.id),
                        ),
                      )
                    : []),
                ]),
              ],
            },
          } as const)
        : ({
            method: "subscription.openThread",
            payload: {
              threadId: scope.threadId,
              streamId,
              subscriptionId,
              after,
              knownWindow,
              recheckTodos,
            },
          } as const);
    };
    let open = intent(cold ? null : cached);
    if (
      open.payload.after &&
      this.peer.port.utf8.encode(JSON.stringify(open.payload)).length + SIGNED_ENVELOPE_BYTES >
        TRANSPORT_LIMITS.maxPendingDataBytes
    )
      open = intent(null);
    const req = await this.signAllocating(open.method, open.payload);
    if (req.method !== "subscription.openThread" && req.method !== "subscription.openList")
      throw Error("Unexpected signed intent");
    const restart = (
      reason: Extract<ControlMessage, { kind: "subscription.reset" }>["reason"] | null,
    ) => {
      this.peer.receive.cancel(streamId);
      this.streams.delete(streamId);
      const incompatible =
        reason === "authorizationChanged" ||
        reason === "databaseGenerationChanged" ||
        reason === "shapeChanged";
      const reopen = async () => {
        if (incompatible)
          await this.invalidate(sub.state.installed ?? cached, reason === "shapeChanged");
        if (!mayReset || this.closed) return;
        const resumed = reason === null;
        await (
          await this.orderStream(() =>
            this.openScope(
              scope,
              incompatible ? null : resumed ? (sub.state.installed ?? cached) : cached,
              !resumed,
              resumed,
            ),
          )
        ).receipt;
      };
      void reopen().catch(() => this.close());
    };
    const sub = new ThreadInstallation(
      req,
      {
        store: this.host.store,
        owner: this.expected.principal.id,
        ack: (a) => {
          void this.rpc(a.method, a.payload)
            .then((receipt) => {
              if (receipt.kind === "accepted" && a.method === "subscription.installed")
                this.host.acknowledged?.(a.payload.cursor);
            })
            .catch(() => this.close());
        },
        ...(this.host.staleBase ? { staleBase: this.host.staleBase } : {}),
        ...(this.host.receipt ? { receipt: this.host.receipt } : {}),
        ...(this.host.pageStaged ? { pageStaged: this.host.pageStaged } : {}),
        ...(this.host.installed ? { installed: this.host.installed } : {}),
        revoked: () => {
          void this.invalidate(cached ?? sub.state.installed);
        },
        reset: (reason) => {
          restart(reason);
        },
        resume: () => {
          restart(null);
        },
      },
      cached,
    );
    this.streams.set(streamId, sub);
    this.host.opened?.(sub);
    this.peer.receive.open(streamId);
    const receipt = this.request(req);
    this.release();
    return { sub, receipt, streamId };
  }
  async earlier(head: SyncCursor, after: EarlierSettledRequest["after"] = null) {
    if (head.scope.kind !== "list" || head.environmentId !== this.hello.identity.id)
      throw Error("Expected authorized list");
    const target =
      head.scope.projectId === null
        ? { kind: "environment", environmentId: head.environmentId }
        : { kind: "project", projectId: head.scope.projectId };
    const receipt = await this.orderStream(() =>
      this.rpc("thread.readEarlierSettled", { target, after }),
    );
    if (receipt.kind !== "accepted" || receipt.result.kind !== "earlierSettled")
      throw Error(receipt.kind === "rejected" ? receipt.failure.kind : "Earlier page unavailable");
    const page = receipt.result.page;
    await installEarlierPage(this.host.store, head, after, page);
    return page;
  }
  async history(
    head: SyncCursor,
    anchor: HistoryPage["anchor"] | null,
    allows: Parameters<typeof installHistoryPage>[2]["allows"],
  ) {
    return this.orderStream(() => this.readHistory(head, anchor, allows));
  }
  private async readHistory(
    head: SyncCursor,
    anchor: HistoryPage["anchor"] | null,
    allows: Parameters<typeof installHistoryPage>[2]["allows"],
  ) {
    if (head.scope.kind !== "thread") throw Error("Expected thread history");
    await this.reserve();
    try {
      return await this.readReserved(head, anchor, allows);
    } finally {
      this.release();
    }
  }
  private async readReserved(
    head: SyncCursor,
    anchor: HistoryPage["anchor"] | null,
    allows: Parameters<typeof installHistoryPage>[2]["allows"],
  ) {
    if (head.scope.kind !== "thread") throw Error("Expected thread history");
    const streamId = ++this.lastId,
      request = await this.signAllocating("thread.readHistory", {
        threadId: head.scope.threadId,
        streamId,
        anchor,
      });
    if (request.method !== "thread.readHistory") throw Error("Unexpected signed intent");
    this.peer.receive.open(streamId);
    const result = deferred<HistoryPage>();
    this.reads.set(streamId, { request, head, bound: false, page: null, allows, result });
    try {
      const pending = this.request(request);
      this.release();
      const receipt = await pending;
      if (
        receipt.kind !== "accepted" ||
        receipt.result.kind !== "historyReadStarted" ||
        receipt.result.streamId !== streamId
      )
        throw Error("History not authorized");
      const r = this.reads.get(streamId);
      if (!r) throw Error("History abandoned");
      r.bound = true;
      this.saveHistory(streamId);
      return await result.promise;
    } finally {
      this.reads.delete(streamId);
      this.peer.receive.cancel(streamId);
    }
  }
  async readActivity(options: {
    threadId: ActivityOpen["payload"]["threadId"];
    itemId: ActivityOpen["payload"]["itemId"];
    expectedVersion: ActivityOpen["payload"]["expectedVersion"];
    onVersion: (view: ToolActivityView) => void;
    onError?: (error: Error) => void;
  }): Promise<ToolActivityReadOutcome> {
    return this.orderStream(() => this.openActivity(options));
  }
  private async openActivity(
    options: Parameters<ThreadReplica["readActivity"]>[0],
  ): Promise<ToolActivityReadOutcome> {
    if (!this.configured || this.closed) throw Error("Session unavailable");
    await this.reserve();
    try {
      return await this.activityReserved(options);
    } finally {
      this.release();
    }
  }
  private async activityReserved(
    options: Parameters<ThreadReplica["readActivity"]>[0],
  ): Promise<ToolActivityReadOutcome> {
    if (
      this.expected.protocolVersion.minor < TOOL_ACTIVITY_DETAIL_MINOR ||
      !this.expected.features.includes("timelineItems")
    )
      return { kind: "unsupported" };
    const streamId = ++this.lastId;
    const subscriptionId = this.host.id();
    const request = await this.signAllocating("tool.readActivity", {
      threadId: options.threadId,
      itemId: options.itemId,
      expectedVersion: options.expectedVersion,
      subscriptionId,
      streamId,
    });
    if (request.method !== "tool.readActivity") throw Error("Unexpected signed intent");
    const state: ActivityReadState = {
      request,
      subscriptionId,
      onVersion: options.onVersion,
      ...(options.onError ? { onError: options.onError } : {}),
      frame: null,
      chain: Promise.resolve(),
      bound: deferred<boolean>(),
      detached: false,
      lastVersion: null,
    };
    this.activityReads.set(streamId, state);
    this.peer.receive.open(streamId);
    try {
      const pending = this.request(request);
      this.release();
      const receipt = await pending;
      if (receipt.kind === "rejected") {
        if (receipt.failure.kind === "notFound" || receipt.failure.kind === "missingPermission")
          await this.clearActivity(options.itemId);
        throw Error(`Tool activity read rejected: ${receipt.failure.kind}`);
      }
      if (receipt.kind !== "accepted") throw Error("Unexpected activity receipt");
      if (receipt.result.kind === "activityUnsupported") {
        this.closeActivityLocal(streamId, state);
        return { kind: "unsupported" };
      }
      if (receipt.result.kind === "activityVersionExpired") {
        this.closeActivityLocal(streamId, state);
        return {
          kind: "expired",
          replacement: receipt.result.replacement,
        };
      }
      if (
        receipt.result.kind !== "activityReadStarted" ||
        receipt.result.streamId !== streamId ||
        receipt.result.subscriptionId !== subscriptionId
      )
        throw Error("Mismatched activity stream receipt");
      state.bound.resolve(true);
      return {
        kind: "opened",
        subscriptionId,
        close: () => this.detachActivity(streamId, state),
      };
    } catch (error) {
      this.closeActivityLocal(streamId, state);
      throw error;
    }
  }
  private closeActivityLocal(streamId: number, state: ActivityReadState) {
    state.bound.resolve(false);
    state.detached = true;
    this.activityReads.delete(streamId);
    this.parts.delete(streamId);
    this.peer.receive.cancel(streamId);
  }
  private async detachActivity(streamId: number, state: ActivityReadState) {
    if (state.detached) return;
    state.detached = true;
    try {
      const request = await this.sign("subscription.close", {
        subscriptionId: state.subscriptionId,
      });
      if (request.method === "subscription.close") await this.request(request);
    } finally {
      this.closeActivityLocal(streamId, state);
    }
  }
  private async installActivityBody(
    streamId: number,
    state: ActivityReadState,
    frame: ToolActivityDetailFrame,
    bytes: Uint8Array<ArrayBuffer>,
  ) {
    if (!(await state.bound.promise) || state.detached) return;
    const ref = frame.reference;
    const view = await decodeActivityBody(ref, bytes, this.peer.port.utf8);
    const { item } = view;
    if (state.detached || this.activityReads.get(streamId) !== state) return;
    await this.host.store.transact((old) => {
      if (state.detached) return { next: old, result: undefined };
      const key = JSON.stringify([ref.threadId, ref.itemId]);
      const prior = old.activities?.[key];
      if (prior && BigInt(prior.item.version) > BigInt(item.version))
        return { next: old, result: undefined };
      return {
        next: { ...old, activities: { ...old.activities, [key]: view } },
        result: undefined,
      };
    });
    if (!state.detached) state.onVersion(view);
    if (item.phase === "ended") await this.detachActivity(streamId, state);
  }
  cachedActivity(
    thread: ActivityOpen["payload"]["threadId"],
    item: ActivityOpen["payload"]["itemId"],
  ) {
    const view = this.host.read().activities?.[JSON.stringify([thread, item])];
    return view ? { verified: false as const, view } : null;
  }
  private clearActivity(itemId: string) {
    return this.host.store.transact((old) => ({
      next: {
        ...old,
        activities: Object.fromEntries(
          Object.entries(old.activities ?? {}).filter(([, view]) => view.item.id !== itemId),
        ),
      },
      result: undefined,
    }));
  }
  private saveHistory(id: number) {
    const r = this.reads.get(id);
    if (!r?.bound || !r.page) return;
    const page = r.page;
    r.page = null;
    void installHistoryPage(this.host.store, page, {
      head: r.head,
      threadId: r.request.payload.threadId,
      anchor: r.request.payload.anchor,
      timelineItems: this.expected.features.includes("timelineItems"),
      allows: r.allows,
    })
      .then(async () => {
        await this.rpc("history.pageSaved", {
          threadId: page.threadId,
          anchor: page.anchor,
          pageNumber: page.pageNumber,
        });
        r.result.resolve(page);
      })
      .catch(r.result.reject);
  }
  private control(m: ControlMessage) {
    if (m.kind === "session.authorized") {
      this.authorized = m;
      this.host.handshake?.(m);
      return;
    }
    if (
      m.kind === "session.configuration" &&
      this.authorized &&
      matchesAuthorizedConfiguration(this.hello, this.authorized, m, this.expected)
    ) {
      this.configured = true;
      this.host.handshake?.(m);
      this.readySignal.resolve();
      return;
    }
    if (m.kind === "session.rejected" && !this.configured) {
      this.host.handshake?.(m);
      this.close();
      return;
    }
    if (!this.configured) {
      this.close();
      return;
    }
    if (m.kind === "transport.content") {
      const download = this.pendingDownloads.get(m.transferId);
      if (download) {
        if (
          download.streamId !== null ||
          m.byteLength < 1 ||
          m.byteLength > MAX_ATTACHMENT_BYTES ||
          !this.openServerStream(m.streamId)
        )
          throw Error("Invalid attachment download declaration");
        this.peer.receive.declare(m.streamId, m.transferId, m.byteLength);
        Object.assign(download, { streamId: m.streamId, byteLength: m.byteLength });
        this.attachmentDownloads.set(m.streamId, download);
        return;
      }
      const request = this.commands.get(m.transferId)?.request;
      if (
        request &&
        !this.streams.has(m.streamId) &&
        !this.reads.has(m.streamId) &&
        !this.activityReads.has(m.streamId)
      ) {
        if (
          m.byteLength < 1 ||
          [...this.parts.values()].reduce((n, p) => n + p.length, m.byteLength) >
            TRANSPORT_LIMITS.maxPendingDataBytes ||
          !this.openServerStream(m.streamId)
        )
          throw Error("Invalid command receipt stream");
        this.receiptStreams.set(m.streamId, request.commandId);
      }
      if (
        (!this.streams.has(m.streamId) &&
          !this.reads.has(m.streamId) &&
          !this.receiptStreams.has(m.streamId)) ||
        m.byteLength > TRANSPORT_LIMITS.maxPendingDataBytes
      )
        throw Error("Unexpected logical page");
      this.peer.receive.declare(m.streamId, m.transferId, m.byteLength);
      this.parts.set(m.streamId, {
        length: m.byteLength,
        received: 0,
        chunks: [],
        transferId: m.transferId,
      });
      return;
    }
    this.host.received?.(m.kind, m);
    if (m.kind === "thread.usageChanged") {
      this.host.usageChanged?.(m);
      return;
    }
    if (m.kind === "accepted" || m.kind === "programError" || m.kind === "rejected") {
      if (m.kind === "accepted" && m.result.kind === "textReturned") {
        if (m.result.target.environmentId === this.hello.identity.id)
          this.host.textReturned?.(m.commandId, m.result);
        return;
      }
      const pending = this.commands.get(m.commandId);
      if (!pending) {
        for (const listener of this.settingListeners) void listener(m).catch(() => this.close());
        return;
      }
      if (
        pending.request.method === "subscription.openThread" ||
        pending.request.method === "subscription.openList"
      )
        this.streams
          .get(pending.request.payload.streamId)
          ?.frame({ epoch: this.peer.epoch, streamId: 0, message: m });
      if (
        m.kind === "accepted" &&
        m.result.kind === "attachmentDownloadOpened" &&
        pending.request.method === "attachment.download"
      ) {
        const { streamId, transferId, byteLength, digest } = m.result;
        const state = this.pendingDownloads.get(transferId);
        if (state && pending.request.payload.transferId === transferId) {
          if (state.streamId === null) {
            if (byteLength !== 0 || !this.openServerStream(streamId))
              throw Error("Missing attachment download stream");
            state.streamId = streamId;
            this.attachmentDownloads.set(streamId, state);
          } else if (streamId !== state.streamId || byteLength !== state.byteLength) {
            throw Error("Attachment stream did not match its receipt");
          }
          state.digest = digest;
        }
      }
      this.commands.delete(m.commandId);
      if (
        pending.reflectInCache &&
        (pending.request.method === "input.send" || pending.request.method === "thread.start")
      ) {
        void Promise.resolve(reflectInputReceipt(this.host.store, pending.request, m)).then(
          () => pending.done.resolve(m),
          pending.done.reject,
        );
      } else pending.done.resolve(m);
      return;
    }
    if (m.kind === "subscription.ended") {
      this.pendingDownloads.get(m.subscriptionId)?.result.reject(Error(m.reason));
    }
    if ("subscriptionId" in m)
      for (const s of this.streams.values())
        if (s.state.request.payload.subscriptionId === m.subscriptionId)
          s.frame({ epoch: this.peer.epoch, streamId: 0, message: m });
    if (m.kind === "subscription.ended")
      for (const [streamId, state] of this.activityReads)
        if (state.subscriptionId === m.subscriptionId) {
          if (m.reason === "authorizationRevoked")
            void this.clearActivity(state.request.payload.itemId);
          if (m.reason !== "clientClosed")
            state.onError?.(Error(`Activity stream ended: ${m.reason}`));
          this.closeActivityLocal(streamId, state);
        }
  }
  private data(f: Extract<TransportFrame, { lane: "data" }>, size: number) {
    let message: unknown = f.message;
    if ("payload" in f) {
      const attachment = this.attachmentDownloads.get(f.streamId);
      if (attachment) {
        if (
          attachment.transferId !== f.message.transferId ||
          attachment.byteLength === null ||
          attachment.digest === null
        )
          throw Error("Unexpected attachment chunk");
        attachment.chunks.push(f.payload.slice());
        attachment.received += f.payload.byteLength;
        this.peer.control(this.peer.receive.consume(f.streamId, size));
        if (attachment.received === attachment.byteLength) {
          const bytes = new Uint8Array(attachment.byteLength);
          let offset = 0;
          for (const chunk of attachment.chunks) {
            bytes.set(chunk, offset);
            offset += chunk.byteLength;
          }
          void this.byteDigest(bytes)
            .then((actual) => {
              if (actual !== attachment.digest) throw Error("Attachment digest mismatch");
              attachment.result.resolve(bytes);
            })
            .catch((error: unknown) => {
              attachment.result.reject(error instanceof Error ? error : Error(String(error)));
            });
        } else if (attachment.received > attachment.byteLength) {
          throw Error("Attachment exceeded its declared length");
        }
        return;
      }
      const t = this.parts.get(f.streamId);
      if (!t) throw Error("Undeclared page");
      if (t.transferId !== f.message.transferId) throw Error("Unexpected content transfer");
      t.chunks.push(f.payload.slice());
      t.received += f.payload.length;
      if (t.received !== t.length) {
        this.peer.control(this.peer.receive.consume(f.streamId, size));
        return;
      }
      const data = new Uint8Array(t.length);
      let pos = 0;
      for (const c of t.chunks) {
        data.set(c, pos);
        pos += c.length;
      }
      this.parts.delete(f.streamId);
      const activity = this.activityReads.get(f.streamId);
      if (activity) {
        const frame = activity.frame;
        if (!frame) throw Error("Missing activity detail header");
        activity.frame = null;
        this.peer.control(this.peer.receive.consume(f.streamId, size));
        activity.chain = activity.chain
          .then(() => this.installActivityBody(f.streamId, activity, frame, data))
          .catch((error: unknown) => {
            activity.onError?.(error instanceof Error ? error : Error(String(error)));
            this.closeActivityLocal(f.streamId, activity);
          });
        return;
      }
      message = JSON.parse(this.peer.port.utf8.decode(data));
    }
    this.peer.control(this.peer.receive.consume(f.streamId, size));
    const expected = this.receiptStreams.get(f.streamId);
    if (expected) {
      const r = v.parse(CommandReceiptSchema, message);
      if (String(r.commandId) !== expected) throw Error("Unbound receipt");
      this.receiptStreams.delete(f.streamId);
      this.peer.receive.cancel(f.streamId);
      this.control(r);
      return;
    }
    const activity = this.activityReads.get(f.streamId);
    if (activity) {
      const frame = v.parse(ToolActivityDetailFrameSchema, message);
      if (
        frame.subscriptionId !== activity.subscriptionId ||
        frame.reference.itemId !== activity.request.payload.itemId ||
        activity.frame ||
        (activity.lastVersion !== null &&
          BigInt(frame.reference.version) <= BigInt(activity.lastVersion)) ||
        (activity.lastVersion === null &&
          activity.request.payload.expectedVersion !== null &&
          frame.reference.version !== activity.request.payload.expectedVersion)
      )
        throw Error("Unexpected tool activity detail version");
      this.peer.receive.declare(f.streamId, frame.transferId, frame.reference.byteLength);
      this.parts.set(f.streamId, {
        chunks: [],
        length: frame.reference.byteLength,
        received: 0,
        transferId: frame.transferId,
      });
      activity.frame = frame;
      activity.lastVersion = frame.reference.version;
      return;
    }
    const s = this.streams.get(f.streamId);
    if (s) {
      if (
        typeof message === "object" &&
        message !== null &&
        "kind" in message &&
        message.kind === "round.live"
      ) {
        const frame = v.parse(RoundLiveFrameSchema, message);
        if (frame.subscriptionId === s.state.request.payload.subscriptionId)
          this.host.live?.(frame);
        return;
      }
      this.host.received?.("subscription.page", message);
      s.frame({ epoch: f.epoch, streamId: f.streamId, message });
      return;
    }
    const r = this.reads.get(f.streamId);
    if (!r) throw Error("Unbound read stream");
    r.page = v.parse(HistoryPageSchema, message);
    this.saveHistory(f.streamId);
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.configured = false;
    this.peer.close();
    const error = Error("Thread connection closed");
    this.readySignal.reject(error);
    for (const sub of this.streams.values()) sub.close();
    for (const { done } of this.commands.values()) done.reject(error);
    for (const { result } of this.reads.values()) result.reject(error);
    for (const attachment of this.attachmentDownloads.values()) attachment.result.reject(error);
    for (const [streamId, state] of this.activityReads) {
      state.onError?.(error);
      this.closeActivityLocal(streamId, state);
    }
    this.settingListeners.clear();
    this.commands.clear();
    this.streams.clear();
    this.reads.clear();
    this.attachmentDownloads.clear();
    this.parts.clear();
    this.receiptStreams.clear();
  }
}

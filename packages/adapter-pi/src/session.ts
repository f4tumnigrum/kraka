import { statSync } from "node:fs";
import { stat } from "node:fs/promises";
import { resolve } from "node:path";
import * as v from "valibot";
import type {
  AdapterAttachment,
  AdapterCommand,
  AdapterEventEnvelope,
  AdapterEventPayload,
  AdapterInput,
  AdapterInstance,
  AdapterJsonValue,
  InvocationResult,
  SessionSetup,
} from "@kraka/environment";
import {
  NativeItemIdSchema,
  NativeRootTurnIdSchema,
  NativeSessionIdSchema,
  type AttemptId,
  type ContextOperationObservation,
  type DeliveryId,
  type NativeRequestId,
  type NativeItemId,
  type NativeRootTurnId,
  type NativeSessionId,
  type ThreadId,
} from "@kraka/protocol";
import { activeBranch, selectHistoryBoundary, type HistoryBoundary } from "./history-boundary";
import { verifiedFile, type openPiProcess, type PiLaunch } from "./launch";
import {
  cancelledSchema,
  compactionSchema,
  dispositionSchema,
  historySchema,
  levelsSchema,
  PiError,
  selectedModelSchema,
  stateSchema,
  statsSchema,
  type PiCompaction,
  type PiNativeFrame,
  type PiTree,
  type UiRequest,
} from "./native";
import { piToolBridge, type PiToolBridge } from "./tools-bridge";
import {
  joinPiCompaction,
  translatePiFrame,
  type PiCompactEvidence,
  type PiState,
} from "./translate";
type Process = Awaited<ReturnType<typeof openPiProcess>>;
type Envelope = AdapterEventEnvelope<"pi">;
type Answer = Extract<AdapterCommand, { kind: "deliverAnswer" }>;
type Compact = Extract<ContextOperationObservation, { action: "compact" }>;
type Clear = Extract<ContextOperationObservation, { action: "clear" }>;
type Model = SessionSetup["model"];
type Callback = {
  native: UiRequest;
  deadline: number | null;
  opened: Extract<AdapterEventPayload, { kind: "requestOpened" }>;
};
type ManualCompact = {
  deliveryId: DeliveryId;
  threadId: ThreadId;
  leaf: NativeItemId | null;
  evidence: PiCompactEvidence;
  waiter: ReturnType<typeof Promise.withResolvers<Compact["state"]>> | null;
  settled: boolean;
  late: boolean;
  lost: boolean;
  reads: number;
};
const images = ["image/png", "image/jpeg", "image/gif", "image/webp"];
function answerBody({ native, opened }: Callback, cmd: Answer) {
  const reply = cmd.reply;
  if (
    opened.approval &&
    reply?.kind === "approval" &&
    opened.approval.choices.some((c) => Bun.deepEquals(c, reply))
  )
    return { confirmed: reply.decision === "allow" };
  if (opened.body.kind !== "question" || reply?.kind !== "question" || reply.answers.length !== 1)
    return null;
  const [value] = reply.answers;
  if (value.questionKey !== native.id) return null;
  const choices = opened.body.questions[0].choices;
  if (choices.length && !choices.includes(value.answer)) return null;
  return native.method === "confirm"
    ? { confirmed: value.answer === "yes" }
    : { value: value.answer };
}
function thinkingLevel(options: Model["options"]) {
  const keys = Object.keys(options);
  if (!keys.length) return null;
  const level = options.thinkingLevel;
  if (keys.length !== 1 || typeof level !== "string" || !level)
    throw new PiError("unsupported", "Pi accepts only a thinkingLevel option");
  return level;
}
export class PiSessionHandle {
  private state: PiState;
  private pending: PiNativeFrame[] | null = null;
  private readonly callbacks = new Map<NativeRequestId, Callback>();
  private readonly seenRequests = new Set<NativeRequestId>();
  private readonly toolSources = new Map<NativeItemId, string[]>();
  private wake = Promise.withResolvers<void>();
  private readonly log: Envelope[] = [];
  private offset = 0;
  private closed = false;
  private readonly sent = new Set<AttemptId>();
  private moved = false;
  private manual: ManualCompact | null = null;
  private readonly lost = new Set<NativeRootTurnId>();
  private tools: PiToolBridge | null = null;
  private leaf: NativeItemId | null | undefined;
  private delivery: {
    attemptId: AttemptId;
    deliveryId: DeliveryId;
    leaf: NativeItemId | null | undefined;
    entry: NativeItemId | null;
    lookup: Promise<void> | null;
  } | null = null;
  private deferred: (() => void) | null = null;
  private position = 0;
  private round = { steps: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0, cost: 0 };
  readonly nativeSessionId;
  readonly epoch;
  readonly sessionFile: string | null;
  model: string | null;
  thinkingLevel: string | null;
  constructor(
    readonly process: Process,
    readonly instance: AdapterInstance<"pi">,
    readonly attemptId: AttemptId,
    private readonly launch: PiLaunch,
    private selection: Model | null = null,
  ) {
    this.nativeSessionId = process.nativeSessionId;
    this.epoch = process.rpc.epoch;
    this.sessionFile = process.state.sessionFile ?? null;
    this.leaf = process.leafId;
    const model = process.state.model;
    this.model = model ? `${model.provider}/${model.id}` : null;
    this.thinkingLevel = process.state.thinkingLevel ?? null;
    this.state = {
      binding: { ...instance, epoch: this.epoch, nativeSessionId: this.nativeSessionId },
      prompt: null,
      root: null,
      lastAssistantReason: null,
      approvalTitle: process.approvalTitle,
      messagePosition: null,
      displayId: (pos, i) => v.parse(NativeItemIdSchema, `pi:${this.epoch}:${pos}:${i}`),
    };
    process.rpc.onFrame = (frame) => {
      if (this.pending) {
        this.pending.push(frame);
        return;
      }
      this.accept(frame);
    };
    process.rpc.onLoss = (failure, position) => {
      this.callbacks.clear();
      this.flushPending();
      this.deferred?.();
      this.loseCompact();
      this.emit(position, 1, { kind: "sessionLost", failure, observedAt: Date.now() });
    };
  }
  private get timeout() {
    return this.launch.commandTimeout ?? 30_000;
  }
  private get usable() {
    return !this.closed && !this.process.rpc.failure && !this.moved;
  }
  private flushPending() {
    const frames = this.pending ?? [];
    this.pending = null;
    for (const frame of frames) this.accept(frame);
  }
  hasCallback(id: NativeRequestId) {
    const callback = this.callbacks.get(id);
    return !!callback && (callback.deadline === null || Date.now() < callback.deadline);
  }
  private emit(position: number, index: number, payload: AdapterEventPayload) {
    const eventId = `pi:${this.epoch}:${position}:${index}`;
    this.log.push({
      ...this.instance,
      sessionId: this.nativeSessionId,
      epoch: this.epoch,
      eventId,
      payload,
    });
    if (this.log.length > 1024) {
      this.log.shift();
      this.offset++;
    }
    this.wake.resolve();
    this.wake = Promise.withResolvers<void>();
    return eventId;
  }
  private async ask(command: string, params: object = {}) {
    let position = 0;
    const data = await this.process.rpc.request(command, params, this.timeout, (_, at) => {
      position = at;
      this.position = at;
    });
    return { data, position };
  }
  private async nativeState() {
    return v.parse(stateSchema, (await this.ask("get_state")).data);
  }
  async tree(): Promise<PiTree> {
    return v.parse(historySchema, (await this.ask("get_entries")).data);
  }
  private accept(read: PiNativeFrame) {
    const native = read.event;
    this.position = read.position;
    if (
      native.type === "extension_ui_request" &&
      native.title === `${this.state.approvalTitle} tool`
    ) {
      void this.callTool(native);
      return;
    }
    if (native.type === "compaction_start" || native.type === "compaction_end") {
      if (native.type === "compaction_end" && native.reason === "manual" && this.manual)
        this.compactEvidence({
          event: native.aborted ? "aborted" : (native.result ?? "aborted"),
        });
      return;
    }
    let fileExisted: boolean | undefined;
    if (
      native.type === "tool_execution_start" &&
      native.toolName === "write" &&
      typeof native.args === "object" &&
      native.args !== null &&
      "path" in native.args &&
      typeof native.args.path === "string"
    )
      try {
        const { birthtimeMs } = statSync(resolve(this.launch.cwd, native.args.path));
        if (Math.floor(birthtimeMs) <= this.process.rpc.startedAt) fileExisted = true;
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "ENOENT")
          fileExisted = false;
      }
    const frame = fileExisted === undefined ? read : { ...read, fileExisted };
    const { events, state } = translatePiFrame(frame, this.state);
    this.state = state;
    for (const [i, payload] of events.entries()) {
      if (payload.kind === "requestOpened" && native.type === "extension_ui_request") {
        if (this.seenRequests.has(native.id)) continue;
        this.seenRequests.add(native.id);
        this.callbacks.set(native.id, {
          native,
          opened: payload,
          deadline: native.timeout === undefined ? null : frame.observedAt + native.timeout,
        });
      }
      if (payload.kind === "roundStarted")
        this.round = {
          steps: 0,
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          total: 0,
          cost: 0,
        };
      if (payload.kind === "usageUpdated") {
        const c = payload.counters;
        this.round.steps++;
        this.round.input += c.uncachedInput ?? 0;
        this.round.output += c.output ?? 0;
        this.round.cacheRead += c.cacheRead ?? 0;
        this.round.cacheWrite += c.cacheWrite ?? 0;
        this.round.total += c.total ?? 0;
        this.round.cost += payload.cost ?? 0;
      }
      if (payload.kind === "roundEnded") {
        this.callbacks.clear();
        this.toolSources.clear();
        this.leaf = undefined;
        const lookup = this.delivery?.lookup;
        if (lookup) {
          let done = false;
          const publish = () => {
            if (done) return;
            done = true;
            this.deferred = null;
            this.emit(frame.position, i + 1, payload);
          };
          this.deferred = publish;
          void lookup.then(publish);
          continue;
        }
      }
      const id = this.emit(frame.position, i + 1, payload);
      if (payload.kind === "sessionObservation" && "toolCallId" in native) {
        const sources = this.toolSources.get(native.toolCallId) ?? [];
        sources.push(id);
        this.toolSources.set(native.toolCallId, sources);
      }
    }
    const delivery = this.delivery;
    if (
      state.root &&
      delivery &&
      delivery.attemptId === state.root.attemptId &&
      delivery.leaf !== undefined &&
      !delivery.lookup &&
      native.type === "message_end" &&
      native.message.role === "user"
    )
      delivery.lookup = this.locateInput(delivery);
    if (
      state.root &&
      native.type === "message_end" &&
      native.message.role === "assistant" &&
      Array.isArray(native.message.content)
    ) {
      const calls = native.message.content.flatMap((b) =>
        b.type === "toolCall" && b.id ? [b.id] : [],
      );
      if (calls.some((id) => this.toolSources.has(id))) this.linkTools(calls, state.root.attemptId);
    }
  }
  private locateInput(delivery: NonNullable<PiSessionHandle["delivery"]>) {
    return this.process.rpc
      .request("get_entries", {}, this.timeout, (raw, position) => {
        const tree = v.parse(historySchema, raw);
        const branch = activeBranch(tree, tree.leafId);
        if (!branch) return;
        const after =
          delivery.leaf === null ? 0 : branch.findIndex((e) => e.id === delivery.leaf) + 1;
        const entry = branch.slice(after).find((e) => e.type === "message");
        if ((delivery.leaf !== null && after === 0) || entry?.message?.role !== "user") return;
        delivery.entry = entry.id;
        this.emit(position, 1, {
          kind: "deliveryReceived",
          deliveryId: delivery.deliveryId,
          attemptId: delivery.attemptId,
          receipt: { kind: "input", sessionId: this.nativeSessionId, itemId: entry.id },
        });
      })
      .then(
        () => {},
        () => {},
      );
  }
  private linkTools(calls: NativeItemId[], attemptId: AttemptId) {
    void this.process.rpc
      .request("get_entries", {}, 30_000, (raw, pos) => {
        const { entries, leafId } = v.parse(historySchema, raw);
        const byId = new Map(entries.map((e) => [e.id, e]));
        if (byId.size !== entries.length) return;
        const branch = new Set<(typeof entries)[number]>();
        for (let id = leafId; id !== null; ) {
          const entry = byId.get(id);
          if (!entry || branch.has(entry)) return;
          branch.add(entry);
          id = entry.parentId;
        }
        let index = 0;
        for (const id of calls) {
          const matches = entries.filter(
            (e) =>
              e.type === "message" &&
              e.message?.role === "assistant" &&
              Array.isArray(e.message.content) &&
              e.message.content.some((b) => b.type === "toolCall" && b.id === id),
          );
          const [item] = matches;
          if (matches.length !== 1 || !item || !branch.has(item)) continue;
          for (const eventId of this.toolSources.get(id) ?? []) {
            this.emit(pos, ++index, {
              kind: "sessionObservationLinked",
              attemptId,
              observation: { eventId, sourceId: id },
              relationship: { kind: "item", nativeItemId: item.id },
            });
          }
        }
      })
      .catch(() => {});
  }
  private async content(input: AdapterInput, carriers: readonly AdapterAttachment[] = []) {
    const sent: { type: "image"; data: string; mimeType: string }[] = [];
    let text = input.text;
    for (const reference of input.attachments) {
      const carrier = carriers.find((c) => Bun.deepEquals(c.reference, reference));
      if (!carrier) throw new PiError("unsupported", "Unsupported Pi attachment carrier");
      const bytes = await Bun.file(carrier.path)
        .bytes()
        .catch(() => null);
      if (
        !bytes ||
        bytes.length !== carrier.byteLength ||
        new Bun.CryptoHasher("sha256").update(bytes).digest("hex") !== carrier.digest
      )
        throw new PiError("invalidState", "Attachment bytes no longer match their upload");
      if (reference.kind === "image") {
        if (!images.includes(carrier.mediaType))
          throw new PiError("unsupported", "Pi does not accept this image type");
        sent.push({
          type: "image",
          data: Buffer.from(bytes).toString("base64"),
          mimeType: carrier.mediaType,
        });
      } else
        text += `\n\nAttached file ${carrier.path} (${carrier.mediaType}, ${carrier.byteLength} bytes)`;
    }
    return { message: text, ...(sent.length && { images: sent }) };
  }
  async deliver(cmd: Extract<AdapterCommand, { kind: "deliverInput" }>): Promise<InvocationResult> {
    if (
      (!this.sent.size && cmd.attemptId !== this.attemptId) ||
      this.sent.has(cmd.attemptId) ||
      this.pending ||
      this.state.prompt ||
      !this.usable
    )
      throw new PiError("invalidState", "Pi attempt unavailable");
    const body = await this.content(cmd.input, cmd.carriers);
    const selection = this.selection;
    if (selection && (this.model !== selection.id || Object.keys(selection.options).length)) {
      const applied = await this.selectModel(selection);
      if (!applied.complete) throw new PiError("unsupported", applied.reason ?? "Model refused");
    }
    this.selection = null;
    this.sent.add(cmd.attemptId);
    this.pending = [];
    this.delivery = {
      attemptId: cmd.attemptId,
      deliveryId: cmd.deliveryId,
      leaf: this.leaf,
      entry: null,
      lookup: null,
    };
    const rootId = v.parse(NativeRootTurnIdSchema, `weak:pi:${this.epoch}:${cmd.attemptId}`);
    let result: InvocationResult = { kind: "written", deliveryId: cmd.deliveryId };
    try {
      await this.process.rpc.request("prompt", body, this.timeout, (raw) => {
        const { disposition } = v.parse(dispositionSchema, raw);
        if (disposition === "handled") result = { kind: "service", result: { disposition } };
        else
          this.state = {
            ...this.state,
            prompt: {
              attemptId: cmd.attemptId,
              rootId,
              disposition,
              text: body.message,
              queue: "unseen",
              beganAt: null,
            },
          };
        this.flushPending();
      });
      return result;
    } catch (error) {
      if (error instanceof PiError && error.reason === "operationRejected") this.flushPending();
      throw error;
    }
  }
  async answer(cmd: Answer): Promise<InvocationResult> {
    const callback = this.callbacks.get(cmd.requestId);
    if (!callback || !this.hasCallback(cmd.requestId) || this.closed || this.process.rpc.failure)
      throw new PiError("requestExpired", "Pi callback expired");
    if (cmd.answer.attemptId !== cmd.attemptId || cmd.answer.deliveryId !== cmd.deliveryId)
      throw new PiError("invalidState", "Mismatched answer delivery");
    const body = answerBody(callback, cmd);
    if (!body) throw new PiError("unsupported", "Invalid Pi answer");
    this.callbacks.delete(cmd.requestId);
    await this.process.rpc.write({
      type: "extension_ui_response",
      id: callback.native.id,
      ...body,
    });
    return { kind: "written", deliveryId: cmd.deliveryId };
  }
  async stop(cmd: Extract<AdapterCommand, { kind: "stop" }>): Promise<InvocationResult> {
    if (this.state.root?.attemptId !== cmd.attemptId)
      throw new PiError("invalidState", "No matching Pi root");
    await this.process.rpc.request("abort");
    return { kind: "written", deliveryId: cmd.deliveryId };
  }
  async steer(cmd: Extract<AdapterCommand, { kind: "steer" }>): Promise<InvocationResult> {
    if (!this.usable || this.state.root?.attemptId !== cmd.attemptId)
      throw new PiError("invalidState", "No matching Pi root");
    if (cmd.mode === "restartCurrent")
      throw new PiError("unsupported", "Pi cannot restart the current round with new input");
    if (cmd.input.attachments.length && cmd.capability !== "steerCurrentWithAttachments")
      throw new PiError("unsupported", "Attachments need their own steering permit");
    const body = await this.content(cmd.input, cmd.carriers);
    const pending = {
      messageId: cmd.input.id,
      text: body.message,
      queue: "unseen" as const,
      accepted: false,
    };
    this.state = { ...this.state, steers: [...(this.state.steers ?? []), pending] };
    const drop = () => {
      this.state = {
        ...this.state,
        steers: (this.state.steers ?? []).filter((s) => s.messageId !== pending.messageId),
      };
    };
    let result: InvocationResult = { kind: "written", deliveryId: cmd.deliveryId };
    try {
      await this.process.rpc.request(
        cmd.mode === "insertCurrent" ? "steer" : "follow_up",
        body,
        this.timeout,
        (raw) => {
          const { disposition } = v.parse(dispositionSchema, raw);
          if (disposition === "handled") {
            result = { kind: "service", result: { disposition } };
            drop();
          } else
            this.state = {
              ...this.state,
              steers: (this.state.steers ?? []).map((s) =>
                s.messageId === pending.messageId ? { ...s, accepted: true } : s,
              ),
            };
        },
      );
      return result;
    } catch (error) {
      drop();
      throw error;
    }
  }
  private busy() {
    return !!(
      this.pending ||
      this.state.prompt ||
      this.state.root ||
      (this.manual && !this.manual.settled && !this.manual.late)
    );
  }
  private async requireIdle() {
    if (!this.usable || this.busy()) throw new PiError("invalidState", "Pi session is busy");
    const state = await this.nativeState();
    if (
      state.sessionId !== this.nativeSessionId ||
      state.isStreaming ||
      state.isCompacting ||
      state.pendingMessageCount !== 0
    )
      throw new PiError("invalidState", "Pi session is busy");
    return state;
  }
  async selectModel(target: Model) {
    if (!this.usable) throw new PiError("invalidState", "Pi session unavailable");
    const split = target.id.indexOf("/");
    if (split < 1) throw new PiError("unsupported", "Expected provider/model");
    const level = thinkingLevel(target.options);
    if (this.model !== target.id) {
      const selected = v.parse(
        selectedModelSchema,
        (
          await this.ask("set_model", {
            provider: target.id.slice(0, split),
            modelId: target.id.slice(split + 1),
          })
        ).data,
      );
      if (`${selected.provider}/${selected.id}` !== target.id)
        throw new PiError("operationRejected", "Pi selected another model");
      this.model = target.id;
    }
    let available: string[] | null = null,
      reason: string | null = null;
    if (level !== null) {
      available = v.parse(
        levelsSchema,
        (await this.ask("get_available_thinking_levels")).data,
      ).levels;
      if (!available.includes(level)) reason = "Pi does not offer this thinking level here";
      else
        try {
          await this.ask("set_thinking_level", { level });
        } catch (error) {
          if (!(error instanceof PiError) || error.reason !== "operationRejected") throw error;
          reason = "Pi rejected this thinking level";
        }
    }
    const state = await this.nativeState();
    if (state.sessionId !== this.nativeSessionId || !state.model)
      throw new PiError("unsafeToRetry", "Pi session changed during the model switch");
    this.model = `${state.model.provider}/${state.model.id}`;
    this.thinkingLevel = state.thinkingLevel ?? null;
    const complete = this.model === target.id && (level === null || this.thinkingLevel === level);
    const actual: Model = {
      id: this.model,
      options: level === null || !this.thinkingLevel ? {} : { thinkingLevel: this.thinkingLevel },
    };
    return {
      actual,
      complete,
      available,
      reason: complete ? null : (reason ?? "Pi kept another model or level"),
    };
  }
  async changeModel(target: Model): Promise<InvocationResult> {
    this.selection = null;
    const effectiveAt = this.state.root ? "nextTurn" : "now";
    const { actual, complete, available, reason } = await this.selectModel(target);
    if (complete) return { kind: "service", result: { model: target, effectiveAt } };
    return {
      kind: "service",
      result: {
        model: actual,
        effectiveAt,
        partial: { requested: target, availableThinkingLevels: available, reason },
      },
    };
  }
  async setModelOptions(options: Model["options"]): Promise<InvocationResult> {
    if (!this.model) throw new PiError("invalidState", "Pi has no selected model");
    this.selection = null;
    const { actual, complete, available, reason } = await this.selectModel({
      id: this.model,
      options,
    });
    return {
      kind: "service",
      result: {
        model: actual.id,
        options: actual.options,
        complete,
        availableThinkingLevels: available,
        reason,
      },
    };
  }
  private compactResult(manual: ManualCompact, state: Compact["state"]): Compact {
    return {
      action: "compact",
      threadId: manual.threadId,
      deliveryId: manual.deliveryId,
      state,
    };
  }
  private compactEvidence(evidence: Partial<PiCompactEvidence>) {
    const manual = this.manual;
    if (!manual || manual.settled) return;
    manual.evidence = { ...manual.evidence, ...evidence };
    const { reply, event } = manual.evidence;
    if (manual.late || (reply && reply !== "rejected" && event)) void this.verifyCompact(manual);
    else this.joinCompact(manual);
  }
  private joinCompact(manual: ManualCompact) {
    const state = manual.settled ? null : joinPiCompaction(manual.evidence, Date.now());
    if (!state) return;
    manual.settled = true;
    if (manual.waiter) manual.waiter.resolve(state);
    else
      this.emit(this.position, 1, {
        kind: "contextOperation",
        result: this.compactResult(manual, state),
      });
  }
  private async verifyCompact(manual: ManualCompact) {
    if (manual.lost || manual.settled) return;
    const read = ++manual.reads;
    try {
      const state = await this.nativeState();
      const tree = await this.tree();
      if (read !== manual.reads || state.sessionId !== this.nativeSessionId) return;
      const branch = activeBranch(tree, tree.leafId) ?? [];
      const from = manual.leaf === null ? 0 : branch.findIndex((e) => e.id === manual.leaf) + 1;
      const stored: PiCompaction[] =
        manual.leaf !== null && from === 0
          ? []
          : branch
              .slice(from)
              .filter((e) => e.type === "compaction")
              .map((e) => ({
                summary: e.summary ?? null,
                firstKeptEntryId: e.firstKeptEntryId ?? null,
              }));
      manual.evidence = { ...manual.evidence, stored };
      this.joinCompact(manual);
    } catch {}
  }
  private loseCompact() {
    const manual = this.manual;
    if (!manual || manual.settled) return;
    manual.lost = true;
    manual.waiter?.resolve({ kind: "unknown", observedAt: Date.now() });
  }
  async compact(
    deliveryId: DeliveryId,
    threadId: ThreadId | undefined,
    instructions: string | null,
  ): Promise<{ kind: "contextOperation"; result: Compact }> {
    if (!threadId) throw new PiError("unsupported", "A compact needs its thread");
    if (!this.usable || (this.manual && !this.manual.settled && !this.manual.late))
      throw new PiError("invalidState", "Pi cannot compact now");
    const { leafId } = await this.tree();
    const waiter = Promise.withResolvers<Compact["state"]>();
    const manual: ManualCompact = {
      deliveryId,
      threadId,
      leaf: leafId,
      evidence: { reply: null, event: null, stored: null },
      waiter,
      settled: false,
      late: false,
      lost: false,
      reads: 0,
    };
    this.manual = manual;
    this.process.rpc.track(
      "compact",
      instructions === null ? {} : { customInstructions: instructions },
      (outcome) => {
        if (this.manual !== manual) return;
        if (outcome.kind === "ok") {
          this.position = outcome.position;
          const parsed = v.safeParse(compactionSchema, outcome.data);
          if (parsed.success) this.compactEvidence({ reply: parsed.output });
        } else if (outcome.kind === "rejected") this.compactEvidence({ reply: "rejected" });
        else this.loseCompact();
      },
    );
    const timer = setTimeout(() => {
      manual.late = true;
      void this.verifyCompact(manual).finally(() =>
        manual.waiter?.resolve({ kind: "unknown", observedAt: Date.now() }),
      );
    }, this.timeout);
    try {
      const state = await waiter.promise;
      return { kind: "contextOperation", result: this.compactResult(manual, state) };
    } finally {
      clearTimeout(timer);
      manual.waiter = null;
      manual.late = true;
    }
  }
  private async freshSession(prior: NativeSessionId) {
    const state = await this.nativeState();
    if (state.sessionId === prior) return "unchanged";
    if (state.messageCount !== 0 || state.isStreaming || !state.sessionFile) return null;
    try {
      const file = await verifiedFile(state.sessionFile, this.launch);
      return file.id === state.sessionId ? v.parse(NativeSessionIdSchema, state.sessionId) : null;
    } catch {
      return null;
    }
  }
  async clear(
    deliveryId: DeliveryId,
    threadId: ThreadId | undefined,
  ): Promise<{ kind: "contextOperation"; result: Clear }> {
    if (!threadId) throw new PiError("unsupported", "A clear needs its thread");
    await this.requireIdle();
    const result = (state: Clear["state"]): { kind: "contextOperation"; result: Clear } => ({
      kind: "contextOperation",
      result: { action: "clear", threadId, deliveryId, state },
    });
    const failed = (reason: string) => result({ kind: "failed", failedAt: Date.now(), reason });
    const unknown = () => result({ kind: "unknown", observedAt: Date.now() });
    const reply = Promise.withResolvers<
      { kind: "ok"; data: unknown } | { kind: "rejected" | "lost" }
    >();
    this.process.rpc.track("new_session", {}, reply.resolve);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const outcome = await Promise.race([
      reply.promise,
      new Promise<null>((done) => {
        timer = setTimeout(() => done(null), this.timeout);
      }),
    ]);
    clearTimeout(timer);
    const settle = async (
      arrived: Awaited<typeof reply.promise> | null,
    ): Promise<{ kind: "contextOperation"; result: Clear }> => {
      if (arrived?.kind === "rejected") return failed("rejected");
      if (arrived?.kind === "lost") return unknown();
      const parsed = arrived?.kind === "ok" ? v.safeParse(cancelledSchema, arrived.data) : null;
      const cancelled = parsed?.success ? parsed.output.cancelled : null;
      try {
        const fresh = await this.freshSession(this.nativeSessionId);
        if (fresh === "unchanged") return cancelled ? failed("cancelled") : unknown();
        this.moved = true;
        return fresh && cancelled === false
          ? result({ kind: "completed", completedAt: Date.now(), nativeSessionId: fresh })
          : unknown();
      } catch {
        return unknown();
      }
    };
    const settled = await settle(outcome);
    if (!outcome && settled.result.state.kind === "unknown")
      void reply.promise.then(async (late) => {
        const proved = await settle(late);
        if (proved.result.state.kind !== "unknown" && !this.closed)
          this.emit(this.position, 1, { kind: "contextOperation", result: proved.result });
      });
    return settled;
  }
  private completed(
    action: "fork" | "rollback",
    deliveryId: DeliveryId,
    root: Extract<AdapterCommand, { kind: "nativeAction" }>["target"],
    position: number,
  ) {
    this.emit(position, 1, {
      kind: "nativeActionCompleted",
      deliveryId,
      action,
      result: "completed",
      nativeRootTurnId: root,
    });
  }
  private async branch(boundary: Exclude<HistoryBoundary, { kind: "unsupported" }>) {
    const source = this.sessionFile;
    const reply =
      boundary.kind === "fork"
        ? await this.ask("fork", { entryId: boundary.entryId })
        : await this.ask("clone");
    if (v.parse(cancelledSchema, reply.data).cancelled)
      throw new PiError("operationRejected", "Pi cancelled the branch");
    this.moved = true;
    const state = await this.nativeState();
    if (state.sessionId === this.nativeSessionId || !state.sessionFile)
      throw new PiError("unsafeToRetry", "Pi did not report a new session");
    const file = await verifiedFile(state.sessionFile, this.launch);
    const { data, position } = await this.ask("get_entries");
    const expected = boundary.kind === "fork" ? boundary.parentId : boundary.leafId;
    if (
      file.id !== state.sessionId ||
      file.path === source ||
      v.parse(historySchema, data).leafId !== expected ||
      !(source && (await stat(source).catch(() => null)))
    )
      throw new PiError("unsafeToRetry", "Pi branch could not be verified");
    return {
      nativeSessionId: v.parse(NativeSessionIdSchema, state.sessionId),
      sessionFile: file.path,
      leafId: expected,
      position,
    };
  }
  private async boundary(
    targetEntryId: NativeItemId,
    inclusion: "before" | "through",
    nextEntryId?: NativeItemId | null,
  ) {
    await this.requireIdle();
    const tree = await this.tree();
    const boundary = selectHistoryBoundary({
      sessionFile: this.sessionFile,
      leafId: tree.leafId,
      targetEntryId,
      inclusion,
      ...(nextEntryId !== undefined && { nextEntryId }),
      tree,
    });
    if (boundary.kind === "unsupported") throw new PiError("unsupported", boundary.reason);
    return boundary;
  }
  async fork(cmd: Extract<AdapterCommand, { kind: "nativeAction" }>): Promise<InvocationResult> {
    if (!cmd.receipts)
      throw new PiError("unsupported", "This round has no verified Pi entry to fork at");
    const boundary = await this.boundary(cmd.receipts.entry, "through", cmd.receipts.next);
    const branch = await this.branch(boundary);
    this.completed("fork", cmd.deliveryId, cmd.target, branch.position);
    return { kind: "nativeBinding", nativeSessionId: branch.nativeSessionId };
  }
  async rewind(
    cmd: Extract<AdapterCommand, { kind: "rewind" }>,
    mayWrite: () => boolean,
  ): Promise<InvocationResult> {
    if (cmd.keep >= cmd.roots.length) return { kind: "rewind", outcome: "succeeded" };
    const first = cmd.receipts?.[cmd.keep];
    if (cmd.inspectOnly) return { kind: "rewind", outcome: "unknown" };
    if (!first || !mayWrite()) return { kind: "rewind", outcome: "failed" };
    let boundary: Awaited<ReturnType<PiSessionHandle["boundary"]>>;
    try {
      boundary = await this.boundary(first, "before");
    } catch (error) {
      if (error instanceof PiError && error.reason !== "unsafeToRetry")
        return { kind: "rewind", outcome: "failed" };
      throw error;
    }
    try {
      const branch = await this.branch(boundary);
      this.completed("rollback", cmd.deliveryId, null, branch.position);
      return { kind: "rewind", outcome: "succeeded", nativeSessionId: branch.nativeSessionId };
    } catch (error) {
      if (error instanceof PiError && error.reason === "operationRejected" && !this.moved)
        return { kind: "rewind", outcome: "failed" };
      return { kind: "rewind", outcome: "unknown" };
    }
  }
  async readHistory(cursor: string | null = null, limit = 200): Promise<InvocationResult> {
    if (this.closed || this.process.rpc.failure)
      throw new PiError("invalidState", "Pi session unavailable");
    const tree = await this.tree();
    const branch = activeBranch(tree, tree.leafId);
    if (!branch) throw new PiError("invalidState", "The Pi session tree is not a single chain");
    let from = 0;
    if (cursor !== null) {
      const at = v.safeParse(
        v.tuple([v.string(), v.number(), v.nullable(v.string()), v.number()]),
        JSON.parse(cursor),
      );
      if (
        !at.success ||
        at.output[0] !== this.nativeSessionId ||
        at.output[1] !== this.epoch ||
        at.output[2] !== tree.leafId
      )
        throw new PiError("invalidState", "The Pi history cursor belongs to another leaf");
      from = at.output[3];
    }
    const rows = branch.slice(from, from + limit).map((entry): AdapterJsonValue => {
      const content = entry.message?.content;
      return {
        id: entry.id,
        parentId: entry.parentId,
        type: entry.type,
        role: entry.message?.role ?? null,
        text:
          typeof content === "string"
            ? content
            : (content ?? [])
                .flatMap((block) => (block.type === "text" && block.text ? [block.text] : []))
                .join("") ||
              (entry.summary ?? null),
      };
    });
    return {
      kind: "history",
      rows,
      next:
        from + limit < branch.length
          ? JSON.stringify([this.nativeSessionId, this.epoch, tree.leafId, from + limit])
          : null,
    };
  }
  lostRoot(target: NativeRootTurnId): InvocationResult {
    const weak = /^weak:pi:(\d+):(.+)$/.exec(target);
    const epoch = Number(weak?.[1]);
    if (!weak || weak[2] !== this.attemptId || epoch >= this.epoch || this.sent.size)
      return { kind: "history", rows: [], next: null };
    if (!this.lost.has(target)) {
      this.lost.add(target);
      const endedAt = Date.now();
      this.emit(this.position, 1, {
        kind: "roundEnded",
        attemptId: this.attemptId,
        nativeRootTurnId: target,
        endedAt,
        endTimeEvidence: {
          source: "environmentObserved",
          environmentObservedAt: endedAt,
          executorEndedAt: null,
        },
        outcome: { reason: "unknown", nativeReason: null },
      });
    }
    return { kind: "history", rows: [{ id: target, epoch, outcome: "unknown" }], next: null };
  }
  inspectInput(attemptId: AttemptId): InvocationResult {
    const entry = this.delivery?.attemptId === attemptId ? this.delivery.entry : null;
    return {
      kind: "inspection",
      result: entry ? { kind: "found", nativeId: entry } : { kind: "unknown" },
    };
  }
  async usage(scope: "round" | "session"): Promise<InvocationResult> {
    if (scope === "round") {
      const { steps, input, output, cacheRead, cacheWrite, total } = this.round;
      return {
        kind: "service",
        result: { scope, steps, counters: { input, output, cacheRead, cacheWrite, total } },
      };
    }
    const stats = v.parse(statsSchema, (await this.ask("get_session_stats")).data);
    return {
      kind: "service",
      result: {
        scope,
        nativeSessionId: stats.sessionId,
        counters: {
          input: stats.tokens.input,
          output: stats.tokens.output,
          cacheRead: stats.tokens.cacheRead ?? null,
          cacheWrite: stats.tokens.cacheWrite ?? null,
          total: stats.tokens.total,
        },
      },
    };
  }
  async cost(scope: "round" | "session"): Promise<InvocationResult> {
    const amount = (value: number) =>
      value > 0 ? [{ amount: value, currency: "USD", priceSource: "providerEstimated" }] : [];
    if (scope === "round")
      return { kind: "service", result: { scope, amounts: amount(this.round.cost) } };
    const stats = v.parse(statsSchema, (await this.ask("get_session_stats")).data);
    return {
      kind: "service",
      result: { scope, nativeSessionId: stats.sessionId, amounts: amount(stats.cost ?? 0) },
    };
  }
  setPermission(selected: string, modes: readonly string[]): InvocationResult {
    if (!this.usable || this.busy())
      throw new PiError("invalidState", "Pi cannot detach its current work to change the mode");
    if (!modes.includes(selected))
      throw new PiError("unsupported", "The mode is above this instance's ceiling");
    return { kind: "service", result: { selected, effectiveAt: "restart" } };
  }
  provideTools(tools: readonly { name: string; configuration: unknown }[]): InvocationResult {
    if (!this.usable) throw new PiError("invalidState", "Pi session unavailable");
    const bridge = piToolBridge(tools, this.attemptId);
    if (!bridge) throw new PiError("unsupported", "Invalid private tool configuration");
    this.tools?.close();
    this.tools = bridge;
    return { kind: "service", result: { tools: bridge.names } };
  }
  private async callTool(native: UiRequest) {
    let body: object = { cancelled: true };
    try {
      if (this.tools && native.method === "input")
        body = { value: JSON.stringify(await this.tools.call(native.placeholder ?? "")) };
    } catch {}
    await this.process.rpc
      .write({ type: "extension_ui_response", id: native.id, ...body })
      .catch(() => {});
  }
  async *events(after: string | null) {
    const cursor = after === null ? -1 : this.log.findIndex((e) => e.eventId === after);
    if ((after !== null && cursor < 0) || (after === null && this.offset > 0))
      throw Error("Pi event cursor expired");
    let next = this.offset + cursor + 1;
    while (true) {
      if (next < this.offset) throw Error("Pi event cursor expired");
      const event = this.log[next - this.offset];
      if (event) {
        next++;
        yield event;
        continue;
      }
      if (this.closed || this.process.rpc.failure) return;
      await this.wake.promise;
    }
  }
  async close() {
    this.closed = true;
    this.callbacks.clear();
    this.tools?.close();
    this.deferred?.();
    this.loseCompact();
    this.wake.resolve();
    await this.process.close();
  }
}

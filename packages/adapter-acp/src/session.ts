import * as v from "valibot";
import {
  NativeItemIdSchema,
  NativeRootTurnIdSchema,
  NativeSessionIdSchema,
  type AttemptId,
  type ContextOperationObservation,
  type NativeSessionId,
  type DeliveryId,
  type NativeRequestId,
  type PermissionMode,
} from "@kraka/protocol";
import type {
  ActionPermit,
  AdapterCapability,
  AdapterCommand,
  AdapterEventPayload,
  AdapterEventEnvelope,
  AdapterInstance,
  AdapterFailure,
  AdapterRejectedReason,
  CapabilityDeclaration,
  SessionSetup,
} from "@kraka/environment";
import { AcpDuplex, type Reply, type RpcId } from "./rpc";
import { AcpExit, AcpProtocolError } from "./transport";
import {
  authMessage,
  compactResult,
  decodeConfigReply,
  decodePromptResult,
  permissionTool,
  sessionUpdate,
  reversePermission,
  type AcpCommand,
  type AcpConfigOption,
  type AcpModes,
} from "./native";
import {
  emptyCompactions,
  emptyLive,
  handoffPreamble,
  translateAcpClear,
  translateAcpCompaction,
  translateAcpFrame,
  translateAcpUpdate,
  type AcpCompactionState,
  type AcpLiveState,
  type AcpTurnState,
  type CompactionFrame,
  type HandoffText,
} from "./translate";
import { acpAttachmentBlocks, type AcpContentBlock } from "./attachments";
import { planManualCompact } from "./compact";
import type { AcpNegotiation } from "./negotiation";
import type { AcpToolBridge } from "./tools-bridge";
import type { AcpAgentProfile } from "./profiles";

export type AcpFamilyName = "acp" | "antigravity";
type Permission = NonNullable<ReturnType<typeof reversePermission>>;
type Rejected = Extract<AdapterRejectedReason, string>;
type Observation = ContextOperationObservation;
const denied = (reason: Rejected, message: string | null = null) =>
  ({ kind: "rejected", reason, message }) as const;
const narrowed = "The peer answered Method not found for this operation on this session.";
const order: readonly PermissionMode[] = ["ask", "edits", "open"];

export type AcpSessionContext<F extends AcpFamilyName = "acp"> = {
  negotiation: AcpNegotiation;
  declaration: CapabilityDeclaration<F>;
  workingDirectory: string;
  attached: boolean;
  history: { replayed: number; cursor: string | null };
  commands: readonly AcpCommand[];
  modes?: AcpModes | null;
  options: readonly AcpConfigOption[];
  bridge: AcpToolBridge | null;
  controlWait: number;
  profile?: AcpAgentProfile | null;
  permission?: SessionSetup["permission"];
  onOptions?: (options: readonly AcpConfigOption[]) => void;
};
export class AcpSessionHandle<F extends AcpFamilyName = "acp"> {
  private queue: AdapterEventEnvelope<F>[] = [];
  private wake = Promise.withResolvers<void>();
  private callbacks = new Map<NativeRequestId, Permission>();
  private deliveries = new Set<DeliveryId>();
  private turn: AcpTurnState | null = null;
  private live: AcpLiveState;
  private prompt: RpcId | null = null;
  private compactions: AcpCompactionState;
  private waiting = new Map<DeliveryId, { resolve(r: Observation): void; late(): Observation }>();
  private clearing: DeliveryId | null = null;
  private handoff: HandoffText | null = null;
  private steers = 0;
  readonly disabled = new Set<AdapterCommand["capability"]>();
  commands: readonly AcpCommand[];
  options: readonly AcpConfigOption[];
  modes: AcpModes | null;
  permission: PermissionMode;
  closed = false;
  constructor(
    readonly rpc: AcpDuplex,
    readonly instance: AdapterInstance<F>,
    readonly sessionId: NativeSessionId,
    readonly attemptId: AttemptId,
    readonly epoch: number,
    readonly generation: string,
    readonly context: AcpSessionContext<F>,
  ) {
    this.commands = context.commands;
    this.options = context.options;
    this.modes = context.modes ?? null;
    this.permission = context.permission?.selected ?? "ask";
    this.compactions = emptyCompactions(sessionId);
    this.live = emptyLive(attemptId, JSON.stringify([generation, sessionId]));
    rpc.onLost = (error) => {
      this.callbacks.clear();
      if (!this.closed) {
        let failure: AdapterFailure = {
          kind: "transportError",
          message: error.message || "ACP connection interrupted",
        };
        if (error instanceof AcpProtocolError)
          failure = { kind: "protocolError", message: error.message };
        else if (error instanceof AcpExit)
          failure = { kind: "unexpectedExit", code: error.code, signal: error.signal };
        this.publish("eof", [{ kind: "sessionLost", failure, observedAt: Date.now() }]);
        this.closed = true;
      }
      this.release();
      this.wake.resolve();
    };
    rpc.onCall = (call) => {
      if (call.method !== "session/request_permission") return false;
      const callback = reversePermission(call.params, call.id);
      if (callback.sessionId !== sessionId) return false;
      const live = this.turn && !this.turn.ended && !this.turn.cancelled;
      const auto =
        callback.allowOnce !== null &&
        (this.permission === "open" ||
          (this.permission === "edits" && permissionTool(callback.toolKind) === "file"));
      if (!live || !callback.payload || auto) {
        const outcome =
          live && auto && callback.allowOnce !== null
            ? { outcome: "selected", optionId: callback.allowOnce }
            : { outcome: "cancelled" };
        void this.rpc.reply(call.id, { result: { outcome } }).catch(() => {});
        this.publish(call.cursor, [
          this.observation(
            call.cursor,
            "request",
            live && auto
              ? `The ${this.permission} mode allowed a ${callback.toolKind ?? "tool"} request once.`
              : live
                ? "The agent asked for permission with no option this client understands; the request was cancelled."
                : "The agent asked for permission outside a live prompt; the request was cancelled.",
          ),
        ]);
        return true;
      }
      this.callbacks.set(callback.requestId, callback);
      this.publish(call.cursor, [{ ...callback.payload, attemptId }]);
      return true;
    };
    rpc.onNotice = (method, params, cursor) => {
      if (method === "$/cancel_request") {
        const parsed = v.safeParse(
          v.object({ requestId: v.union([v.string(), v.number()]) }),
          params,
        );
        if (!parsed.success) return;
        for (const [requestId, callback] of this.callbacks)
          if (callback.id === parsed.output.requestId) {
            this.callbacks.delete(requestId);
            void this.rpc
              .reply(callback.id, { error: { code: -32800, message: "Request cancelled" } })
              .catch(() => {});
            this.publish(cursor, [{ kind: "requestClosed", attemptId, requestId }]);
          }
        return;
      }
      if (method !== "session/update" || !context.attached) return;
      const { sessionId: target, update } = sessionUpdate(params);
      if (target !== sessionId) return;
      switch (update.kind) {
        case "commands":
          this.commands = update.commands;
          return;
        case "configOptions":
          this.setOptions(update.options);
          return;
        case "compaction": {
          const status =
            update.status === "in_progress" ||
            update.status === "completed" ||
            update.status === "failed"
              ? update.status
              : update.status === "cancelled"
                ? "failed"
                : null;
          if (!status) return;
          this.compact(cursor, {
            kind: "update",
            sessionId,
            compactionId: update.compactionId,
            status,
            summary: update.summary ?? null,
            firstKeptEntryId: update.firstKeptEntryId,
            reason: update.error ?? (update.status === "cancelled" ? "cancelled" : null),
            observedAt: Date.now(),
            sourceId: JSON.stringify([
              this.generation,
              sessionId,
              "compaction",
              update.compactionId,
            ]),
          });
          return;
        }
        case "compactionSummary":
          if (update.text !== null)
            this.compact(cursor, {
              kind: "summaryChunk",
              sessionId,
              compactionId: update.compactionId,
              text: update.text,
            });
          return;
        case "mode":
          if (this.modes) this.modes = { ...this.modes, current: update.modeId };
          break;
      }
      const translated = translateAcpUpdate(
        update,
        { ...this.live, root: this.turn && !this.turn.ended ? this.turn.root : null },
        { cursor, observedAt: Date.now() },
      );
      this.live = translated.state;
      if (translated.events.length) this.publish(cursor, translated.events);
    };
  }
  private observation(
    cursor: string,
    category: "request" | "other",
    summary: string,
  ): AdapterEventPayload {
    return {
      kind: "sessionObservation",
      sourceId: JSON.stringify([this.generation, this.sessionId, category, cursor]),
      category,
      observedAt: Date.now(),
      redactedSummary: summary,
    };
  }
  private setOptions(options: readonly AcpConfigOption[]) {
    this.options = options;
    this.context.onOptions?.(options);
  }
  pendingRoot = () => (this.turn && !this.turn.ended ? this.turn.root : null);
  get transport() {
    return this.rpc.transport;
  }
  get connection() {
    return this.rpc.connection;
  }
  get negotiation() {
    return this.context.negotiation;
  }
  get history() {
    return this.context.history;
  }
  get operations() {
    return {
      prompt: this.turn && !this.turn.ended ? this.turn.deliveryId : null,
      compact: this.compactions.pending.map((p) => p.deliveryId),
      clear: this.clearing,
    };
  }
  declaration(): CapabilityDeclaration<F> {
    const base = this.context.declaration;
    const matrix = { ...base.matrix };
    for (const capability of this.disabled)
      if (capability !== "generateText")
        matrix[capability] = { kind: "unsupported", reason: narrowed };
    return { ...base, matrix };
  }
  available = (id: NativeRequestId) => !this.closed && this.callbacks.has(id);
  private publish(cursor: string, payloads: AdapterEventPayload[]) {
    for (const [index, payload] of payloads.entries())
      this.queue.push({
        ...this.instance,
        sessionId: this.sessionId,
        epoch: this.epoch,
        eventId: cursor + "." + index,
        payload,
      });
    this.wake.resolve();
    this.wake = Promise.withResolvers<void>();
  }
  async *events() {
    for (;;) {
      const batch = this.queue;
      this.queue = [];
      yield* batch;
      if (this.queue.length) continue;
      if (this.closed) return;
      await this.wake.promise;
    }
  }
  private settle(cursor: string, result: Observation) {
    const waiter = this.waiting.get(result.deliveryId);
    if (waiter) {
      this.waiting.delete(result.deliveryId);
      waiter.resolve(result);
    } else if (result.state.kind !== "accepted")
      this.publish(cursor, [{ kind: "contextOperation", result }]);
  }
  private compact(cursor: string, frame: CompactionFrame) {
    const next = translateAcpCompaction(frame, this.compactions);
    this.compactions = next.state;
    if (next.events.length) this.publish(cursor, next.events);
    if (next.result) this.settle(cursor, next.result);
    return next.result;
  }
  private async awaited(deliveryId: DeliveryId, late: () => Observation) {
    const done = Promise.withResolvers<Observation>();
    this.waiting.set(deliveryId, { resolve: done.resolve, late });
    const timer = setTimeout(() => {
      if (this.waiting.delete(deliveryId)) done.resolve(late());
    }, this.context.controlWait);
    try {
      return await done.promise;
    } finally {
      clearTimeout(timer);
    }
  }
  private release() {
    for (const waiter of this.waiting.values()) waiter.resolve(waiter.late());
    this.waiting.clear();
  }
  private compactReply(deliveryId: DeliveryId, r: Reply) {
    if ("code" in r && r.code === -32601) this.disabled.add("compactContext");
    const decoded = "code" in r ? null : v.safeParse(compactResult, r.result);
    const out = decoded?.success ? decoded.output : null;
    this.compact(r.cursor, {
      kind: "reply",
      deliveryId,
      observedAt: Date.now(),
      reply:
        "code" in r
          ? { code: r.code }
          : !out
            ? { malformed: true }
            : {
                compactionId: out.compactionId,
                end:
                  out.status === "completed"
                    ? {
                        status: "completed",
                        summary: out.summary ?? null,
                        firstKeptEntryId: out.firstKeptEntryId ?? null,
                      }
                    : out.status === "failed"
                      ? { status: "failed", reason: out.reason ?? "operationRejected" }
                      : null,
              },
    });
  }
  private async call(method: string, params: object) {
    const call = this.rpc.request(method, params);
    await call.written;
    const reply = await call.reply;
    if ("code" in reply) throw new AcpCallError(reply.code, reply.message);
    return reply.result;
  }
  async applyPermission(selected: PermissionMode) {
    const ceiling = this.context.permission?.ceiling ?? "open";
    if (!order.includes(selected) || order.indexOf(selected) > order.indexOf(ceiling))
      return denied("unsupported", "The mode is above this instance's ceiling.");
    const target = this.context.profile?.modes?.[selected] ?? null;
    let enforcement: "native" | "adapter" = "adapter";
    if (target !== null) {
      const viaMode = this.modes?.available.some((m) => m.id === target);
      const viaOption = this.options.find(
        (o) =>
          o.kind === "select" && o.category === "mode" && o.values.some((x) => x.value === target),
      );
      try {
        if (viaMode) {
          await this.call("session/set_mode", { sessionId: this.sessionId, modeId: target });
          if (this.modes) this.modes = { ...this.modes, current: target };
          enforcement = "native";
        } else if (viaOption) {
          const reply = await this.call("session/set_config_option", {
            sessionId: this.sessionId,
            configId: viaOption.id,
            value: target,
          });
          const options = decodeConfigReply(reply);
          if (options) this.setOptions(options);
          enforcement = "native";
        }
      } catch {
        return denied("operationRejected", `The agent did not accept its "${target}" mode.`);
      }
    }
    this.permission = selected;
    return { kind: "ok", value: enforcement } as const;
  }
  async applyModel(model: SessionSetup["model"]) {
    const updates: { configId: string; value: string | boolean }[] = [];
    if (model.id !== "default") {
      const option = this.options.find((o) => o.kind === "select" && o.category === "model");
      if (option?.kind !== "select" || !option.values.some((x) => x.value === model.id))
        return denied("unsupported", "The agent does not offer this model in this session.");
      updates.push({ configId: option.id, value: model.id });
    }
    for (const [configId, value] of Object.entries(model.options)) {
      const option = this.options.find((o) => o.id === configId);
      if (
        !option ||
        (option.kind === "boolean"
          ? typeof value !== "boolean"
          : typeof value !== "string" || !option.values.some((x) => x.value === value))
      )
        return denied("unsupported", `The agent does not offer the value for ${configId}.`);
      updates.push({ configId, value: value as string | boolean });
    }
    try {
      for (const u of updates) {
        const reply = await this.call("session/set_config_option", {
          sessionId: this.sessionId,
          configId: u.configId,
          ...(typeof u.value === "boolean" ? { type: "boolean" } : {}),
          value: u.value,
        });
        const options = decodeConfigReply(reply);
        if (options) this.setOptions(options);
      }
    } catch {
      return denied("operationRejected", "The agent did not accept the model selection.");
    }
    return { kind: "ok", value: undefined } as const;
  }
  async invoke(cmd: AdapterCommand, permit: ActionPermit<F, AdapterCapability>) {
    if (this.closed) return denied("alreadyClosed");
    if (this.disabled.has(cmd.capability)) return denied("unsupported", narrowed);
    if (this.deliveries.has(cmd.deliveryId)) return denied("unsafeToRetry");
    const attached = this.context.attached;
    try {
      switch (cmd.kind) {
        case "deliverInput": {
          if (!attached)
            return denied("unsupported", "This peer cannot resume a session after its process.");
          if (cmd.input.references.length) return denied("unsupported");
          let blocks: AcpContentBlock[] = [];
          if (cmd.input.attachments.length) {
            if (cmd.capability === "submitTextInput" || !cmd.carriers)
              return denied(
                "unsupported",
                "This peer accepts no carrier for an attachment of this input, so nothing was sent.",
              );
            const carried = await acpAttachmentBlocks(cmd.input, cmd.carriers, this.negotiation);
            if (carried.kind === "refused") return denied("unsupported", carried.message);
            blocks = carried.blocks;
          }
          if (this.attemptId !== cmd.attemptId || this.turn) return denied("invalidState");
          this.deliveries.add(cmd.deliveryId);
          const preamble: AcpContentBlock[] = this.handoff
            ? [{ type: "text", text: handoffPreamble(this.handoff) }]
            : [];
          const call = this.rpc.request(
            "session/prompt",
            {
              sessionId: this.sessionId,
              prompt: [...preamble, { type: "text", text: cmd.input.text }, ...blocks],
            },
            {
              prepare: (id) => {
                this.prompt = id;
                this.handoff = null;
                const key = JSON.stringify([this.generation, this.sessionId, "out", id]);
                this.turn = {
                  sessionId: this.sessionId,
                  root: v.parse(NativeRootTurnIdSchema, key),
                  itemId: v.parse(NativeItemIdSchema, key),
                  attemptId: cmd.attemptId,
                  deliveryId: cmd.deliveryId,
                  cancelled: false,
                  ended: false,
                };
              },
              onReply: (r) => {
                if (!this.turn) return;
                if ("code" in r && r.code === -32601) this.disabled.add(cmd.capability);
                const observedAt = Date.now();
                const decoded = "code" in r ? null : v.safeParse(v.unknown(), r.result);
                let frame: Parameters<typeof translateAcpFrame>[0];
                if ("code" in r)
                  frame = {
                    code: r.code,
                    observedAt,
                    detail: r.detail,
                    safeMessage:
                      r.code === -32000
                        ? authMessage
                        : r.message
                          ? `The executor rejected the ACP prompt: ${r.message.slice(0, 500)}`
                          : "The executor rejected the ACP prompt.",
                  };
                else {
                  try {
                    const end = decodePromptResult(decoded?.success ? decoded.output : null);
                    frame = {
                      stopReason: end.stopReason,
                      usage: end.usage,
                      sourceId: JSON.stringify([this.generation, this.sessionId, "usage", r.id]),
                      observedAt,
                    };
                  } catch {
                    frame = {
                      code: -32603,
                      observedAt,
                      detail: null,
                      safeMessage: "The executor answered the ACP prompt without a stop reason.",
                    };
                  }
                }
                const translated = translateAcpFrame(frame, this.turn);
                this.turn = translated.state;
                for (const [requestId, c] of this.callbacks) {
                  void this.rpc
                    .reply(c.id, { result: { outcome: { outcome: "cancelled" } } })
                    .catch(() => {});
                  translated.events.unshift({
                    kind: "requestClosed",
                    attemptId: this.attemptId,
                    requestId,
                  });
                }
                this.callbacks.clear();
                this.publish(r.cursor, translated.events);
              },
            },
          );
          await call.written;
          break;
        }
        case "steer": {
          if (
            cmd.mode !== "insertCurrent" ||
            cmd.capability !== "steerCurrentRound" ||
            !this.context.profile?.steering
          )
            return denied("unsupported");
          if (cmd.input.attachments.length || cmd.input.references.length)
            return denied("unsupported", "Only text is inserted into a running prompt.");
          const turn = this.turn;
          if (!turn || turn.ended || turn.cancelled || cmd.attemptId !== this.attemptId)
            return denied("invalidState");
          this.deliveries.add(cmd.deliveryId);
          const itemId = v.parse(
            NativeItemIdSchema,
            JSON.stringify([this.generation, this.sessionId, "steer", ++this.steers]),
          );
          const call = this.rpc.request(
            "session/prompt",
            { sessionId: this.sessionId, prompt: [{ type: "text", text: cmd.input.text }] },
            {
              onReply: (r) => {
                if ("code" in r) return;
                this.publish(r.cursor, [
                  {
                    kind: "deliveryReceived",
                    attemptId: this.attemptId,
                    deliveryId: cmd.deliveryId,
                    receipt: { kind: "steer", sessionId: this.sessionId, itemId },
                  },
                  { kind: "steerRead", attemptId: this.attemptId, messageId: cmd.input.id },
                ]);
              },
            },
          );
          await call.written;
          break;
        }
        case "deliverAnswer": {
          const callback = this.callbacks.get(cmd.requestId);
          if (!callback) return denied("requestExpired");
          const reply = cmd.reply;
          if (
            reply?.kind !== "approval" ||
            !callback.choices.some(
              (c) =>
                c.choiceKey === reply.choiceKey &&
                c.scope === reply.scope &&
                c.decision === reply.decision,
            )
          )
            return denied("invalidState");
          this.callbacks.delete(cmd.requestId);
          this.deliveries.add(cmd.deliveryId);
          await this.rpc.reply(callback.id, {
            result: { outcome: { outcome: "selected", optionId: reply.choiceKey } },
          });
          break;
        }
        case "stop": {
          if (
            !this.turn ||
            this.turn.ended ||
            this.turn.cancelled ||
            cmd.attemptId !== this.attemptId ||
            this.prompt === null
          )
            return denied("invalidState");
          this.turn = { ...this.turn, cancelled: true };
          this.deliveries.add(cmd.deliveryId);
          await this.rpc.send({ method: "session/cancel", params: { sessionId: this.sessionId } });
          this.rpc.refreshDeadline(this.prompt);
          const closed: AdapterEventPayload[] = [];
          for (const [requestId, c] of this.callbacks) {
            await this.rpc.reply(c.id, { result: { outcome: { outcome: "cancelled" } } });
            closed.push({ kind: "requestClosed", attemptId: this.attemptId, requestId });
          }
          this.callbacks.clear();
          if (closed.length) this.publish(`stop:${cmd.deliveryId}`, closed);
          break;
        }
        case "setPermission": {
          const selected = v.safeParse(v.picklist(order), cmd.selected);
          if (!selected.success) return denied("unsupported", "Unknown permission mode.");
          const applied = await this.applyPermission(selected.output);
          if (applied.kind === "rejected") return applied;
          this.deliveries.add(cmd.deliveryId);
          this.publish(`permission:${cmd.deliveryId}`, [
            {
              kind: "permissionApplied",
              attemptId: this.attemptId,
              effectiveAt: "nextTool",
              toolId: null,
              mode: selected.output,
              enforcement: applied.value,
            },
          ]);
          return {
            kind: "ok",
            value: {
              kind: "service",
              result: { selected: selected.output, effectiveAt: "nextTool" },
            },
          } as const;
        }
        case "service": {
          const request = cmd.request;
          if (request.kind === "changeModel" || request.kind === "setModelOptions") {
            if (!attached) return denied("unsupported");
            if (this.turn && !this.turn.ended) return denied("invalidState");
            const model =
              request.kind === "changeModel"
                ? request.model
                : { id: "default", options: request.options };
            const applied = await this.applyModel(model);
            if (applied.kind === "rejected") return applied;
            this.deliveries.add(cmd.deliveryId);
            return {
              kind: "ok",
              value: {
                kind: "service",
                result: { model: model.id, options: { ...model.options } },
              },
            } as const;
          }
          if (request.kind === "provideTools") {
            if (!attached || !this.context.bridge) return denied("unsupported");
            if (!this.context.bridge.provide(request.tools)) return denied("invalidState");
            this.deliveries.add(cmd.deliveryId);
            return { kind: "ok", value: { kind: "service", result: null } } as const;
          }
          if (request.kind === "handoff") {
            if (!attached || (this.turn && !this.turn.ended) || this.handoff)
              return denied("invalidState");
            this.deliveries.add(cmd.deliveryId);
            this.handoff = {
              entries: request.entries ?? [],
              omittedItems: request.history.omittedItems,
              coverage: request.history.coverage,
            };
            return {
              kind: "ok",
              value: {
                kind: "service",
                result: {
                  kind: "injected",
                  deliveryId: cmd.deliveryId,
                  transferId: request.transferId,
                  nativeSessionId: this.sessionId,
                },
              },
            } as const;
          }
          if (request.kind !== "compact" || permit.capability !== "compactContext")
            return denied("unsupported");
          if (!attached) return denied("unsupported");
          const plan = planManualCompact({
            binding: { ...this.instance, nativeSessionId: this.sessionId, epoch: this.epoch },
            permit: { ...permit, capability: "compactContext" },
            commands: this.commands,
            extension: this.negotiation.manualCompact,
            instructions: request.instructions,
            selectedFallback: null,
          });
          if (plan.kind === "refused") return denied(plan.reason, plan.message);
          if (plan.kind === "substitute") return denied("unsupported", plan.loss);
          const threadId = request.threadId;
          if (!threadId) return denied("invalidState", "A compaction reports on a host thread.");
          const deliveryId = cmd.deliveryId;
          this.deliveries.add(deliveryId);
          this.compact("compact", {
            kind: "requested",
            compactionId: deliveryId,
            deliveryId,
            threadId,
          });
          const call = this.rpc.request(
            plan.method,
            {
              sessionId: this.sessionId,
              compactionId: deliveryId,
              instructions: plan.instructions,
            },
            { deadline: false, onReply: (r) => this.compactReply(deliveryId, r) },
          );
          const expired = (): Observation =>
            translateAcpCompaction(
              { kind: "expired", deliveryId, observedAt: Date.now() },
              this.compactions,
            ).result ?? {
              action: "compact",
              threadId,
              deliveryId,
              state: { kind: "unknown", observedAt: Date.now() },
            };
          const result = this.awaited(deliveryId, expired);
          await call.written;
          return { kind: "ok", value: { kind: "contextOperation", result: await result } } as const;
        }
        case "nativeAction": {
          if (cmd.action !== "clear" || cmd.capability !== "clearSession")
            return denied("unsupported");
          const threadId = cmd.threadId;
          if (!threadId) return denied("invalidState", "A clear reports on a host thread.");
          if ((this.turn && !this.turn.ended) || this.clearing) return denied("invalidState");
          const deliveryId = cmd.deliveryId;
          const bound = { sessionId: this.sessionId, threadId, deliveryId };
          this.deliveries.add(deliveryId);
          this.clearing = deliveryId;
          const call = this.rpc.request(
            "session/new",
            { cwd: this.context.workingDirectory, mcpServers: [] },
            {
              deadline: false,
              onReply: (r) => {
                this.clearing = null;
                const observedAt = Date.now();
                if ("code" in r) {
                  this.settle(r.cursor, translateAcpClear({ code: r.code, observedAt }, bound));
                  return;
                }
                const shape = v.safeParse(v.object({ sessionId: v.unknown() }), r.result);
                const id = v.safeParse(
                  NativeSessionIdSchema,
                  shape.success ? shape.output.sessionId : null,
                );
                this.settle(
                  r.cursor,
                  translateAcpClear(
                    { sessionId: id.success ? id.output : null, observedAt },
                    bound,
                  ),
                );
              },
            },
          );
          const result = this.awaited(deliveryId, () => ({
            action: "clear",
            threadId,
            deliveryId,
            state: { kind: "accepted", acceptedAt: Date.now() },
          }));
          await call.written;
          return { kind: "ok", value: { kind: "contextOperation", result: await result } } as const;
        }
        default:
          return denied("unsupported");
      }
      return { kind: "ok", value: { kind: "written", deliveryId: cmd.deliveryId } } as const;
    } catch {
      return denied("unsafeToRetry");
    }
  }
  async close() {
    this.closed = true;
    this.callbacks.clear();
    this.release();
    this.wake.resolve();
    this.context.bridge?.close();
    if (this.context.negotiation.close && this.context.attached && !this.rpc.failure)
      try {
        const call = this.rpc.request(
          "session/close",
          { sessionId: this.sessionId },
          { timeout: 2000 },
        );
        await call.written;
        await call.reply;
      } catch {}
    return this.rpc.close();
  }
}
export class AcpCallError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message || `ACP error ${code}`);
  }
}

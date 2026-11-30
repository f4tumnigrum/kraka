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
} from "@kraka/environment";
import { AcpDuplex, type Reply, type RpcId } from "./rpc";
import { AcpExit, AcpProtocolError } from "./transport";
import {
  authMessage,
  compactResult,
  freshSession,
  terminal,
  validated,
  sessionUpdate,
  reversePermission,
  type AcpCommand,
} from "./native";
import {
  emptyCompactions,
  handoffPreamble,
  translateAcpClear,
  translateAcpCompaction,
  translateAcpFrame,
  type AcpCompactionState,
  type AcpTurnState,
  type CompactionFrame,
  type HandoffText,
} from "./translate";
import { acpAttachmentBlocks, type AcpContentBlock } from "./attachments";
import { planManualCompact } from "./compact";
import type { AcpNegotiation } from "./negotiation";
import type { AcpToolBridge } from "./tools-bridge";

type Event = AdapterEventEnvelope<"acp">;
type Permission = NonNullable<ReturnType<typeof reversePermission>>;
type Rejected = Extract<AdapterRejectedReason, string>;
type Observation = ContextOperationObservation;
const denied = (reason: Rejected, message: string | null = null) =>
  ({ kind: "rejected", reason, message }) as const;
const narrowed = "The peer answered Method not found for this operation on this session.";

/** What the handle keeps beyond the pipe: the negotiated facts and how the session was reached. */
export type AcpSessionContext = {
  negotiation: AcpNegotiation;
  declaration: CapabilityDeclaration<"acp">;
  workingDirectory: string;
  /** False when the connection was opened only to replace the binding with a fresh session. */
  attached: boolean;
  /** Frames replayed while the session loaded. They are history and were never dispatched as live. */
  history: { replayed: number; cursor: string | null };
  commands: readonly AcpCommand[];
  /** Mode and configuration listings as the session reply gave them. */
  options: readonly unknown[];
  bridge: AcpToolBridge | null;
  /** How long a control request may stay unanswered before its result counts as unknown. */
  controlWait: number;
};
export class AcpSessionHandle {
  private queue: Event[] = [];
  private wake = Promise.withResolvers<void>();
  private callbacks = new Map<NativeRequestId, Permission>();
  private deliveries = new Set<DeliveryId>();
  private turn: AcpTurnState | null = null;
  private prompt: RpcId | null = null;
  private compactions: AcpCompactionState;
  private waiting = new Map<DeliveryId, { resolve(r: Observation): void; late(): Observation }>();
  private clearing: DeliveryId | null = null;
  private handoff: HandoffText | null = null;
  readonly disabled = new Set<AdapterCommand["capability"]>();
  commands: readonly AcpCommand[];
  closed = false;
  constructor(
    readonly rpc: AcpDuplex,
    readonly instance: AdapterInstance<"acp">,
    readonly sessionId: NativeSessionId,
    readonly attemptId: AttemptId,
    readonly epoch: number,
    readonly generation: string,
    readonly context: AcpSessionContext,
  ) {
    this.commands = context.commands;
    this.compactions = emptyCompactions(sessionId);
    rpc.onLost = (error) => {
      this.callbacks.clear();
      if (!this.closed) {
        let failure: AdapterFailure = {
          kind: "transportError",
          message: "ACP connection interrupted",
        };
        if (error instanceof AcpProtocolError)
          failure = { kind: "protocolError", message: error.message };
        else if (error instanceof AcpExit)
          failure = { kind: "unexpectedExit", code: error.code, signal: error.signal };
        this.publish("eof", [{ kind: "sessionLost", failure }]);
        this.closed = true;
      }
      this.release();
      this.wake.resolve();
    };
    rpc.onCall = (call) => {
      if (
        call.method !== "session/request_permission" ||
        !this.turn ||
        this.turn.ended ||
        this.turn.cancelled
      )
        return false;
      const callback = reversePermission(call.params, call.id);
      if (!callback || callback.sessionId !== sessionId) return false;
      this.callbacks.set(callback.requestId, callback);
      this.publish(call.cursor, [{ ...callback.payload, attemptId }]);
      return true;
    };
    rpc.onNotice = (method, params, cursor) => {
      if (method !== "session/update" || !context.attached) return;
      const value = sessionUpdate(params);
      if (!value || value.sessionId !== sessionId) return;
      if (value.kind === "commands") {
        this.commands = value.commands;
        return;
      }
      if (value.kind === "compaction") {
        this.compact(cursor, {
          ...value,
          kind: "update",
          observedAt: Date.now(),
          sourceId: JSON.stringify([this.generation, sessionId, "compaction", value.compactionId]),
        });
        return;
      }
      if (value.kind === "compactionSummary") {
        this.compact(cursor, { ...value, kind: "summaryChunk" });
        return;
      }
      if (!this.turn || this.turn.ended) return;
      if (value.kind === "content") {
        const itemId =
          value.itemId ?? v.parse(NativeItemIdSchema, JSON.stringify([this.turn.root, value.role]));
        this.publish(cursor, [
          {
            kind: "contentDelta",
            attemptId,
            itemId,
            role: value.role,
            text: value.text,
            finalText: null,
          },
        ]);
      } else
        this.publish(cursor, [
          {
            kind: "toolActivity",
            attemptId,
            callId: value.callId,
            relationship: { kind: "root", nativeRootTurnId: this.turn.root },
            phase: value.phase,
            input: value.input,
            output: value.output === null ? null : { text: value.output },
          },
        ]);
    };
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
  /** Loading history is not a live prompt. This stays apart from the turn and its approvals. */
  get history() {
    return this.context.history;
  }
  /** The operations whose native result is still open on this connection. */
  get operations() {
    return {
      prompt: this.turn && !this.turn.ended ? this.turn.deliveryId : null,
      compact: this.compactions.pending.map((p) => p.deliveryId),
      clear: this.clearing,
    };
  }
  /** The instance's declaration, narrowed by what this session's peer has since refused. */
  declaration(): CapabilityDeclaration<"acp"> {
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
  /** A result goes to the call still waiting for it. One that arrives later is published as an event. */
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
  /** Waits for the operation's own result. The pending request stays registered after the wait ends. */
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
  /** A closed or lost connection can deliver nothing more, so every wait ends with what is known. */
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
  async invoke(cmd: AdapterCommand, permit: ActionPermit<"acp", AdapterCapability>) {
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
                const result =
                  "code" in r
                    ? {
                        code: r.code,
                        safeMessage:
                          r.code === -32000 ? authMessage : "The executor rejected the ACP prompt.",
                      }
                    : validated(terminal, r.result);
                const translated = translateAcpFrame(
                  { ...result, observedAt: Date.now() },
                  this.turn,
                );
                this.turn = translated.state;
                this.callbacks.clear();
                this.publish(r.cursor, translated.events);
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
          for (const c of this.callbacks.values())
            await this.rpc.reply(c.id, { result: { outcome: { outcome: "cancelled" } } });
          this.callbacks.clear();
          break;
        }
        case "service": {
          const request = cmd.request;
          if (request.kind === "provideTools") {
            if (!attached || !this.context.bridge) return denied("unsupported");
            if (!this.context.bridge.provide(request.tools)) return denied("invalidState");
            this.deliveries.add(cmd.deliveryId);
            return { kind: "ok", value: { kind: "service", result: null } } as const;
          }
          if (request.kind === "handoff") {
            // The visible history is written with this session's first prompt, on this handle.
            if (!attached || this.turn || this.handoff) return denied("invalidState");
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
          // The summary handoff needs the frozen visible history, which this command does not carry.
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
                const shape = v.safeParse(freshSession, r.result);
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
          // A held reply leaves the operation accepted. The host decides when it becomes unknown.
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
    return this.rpc.close();
  }
}

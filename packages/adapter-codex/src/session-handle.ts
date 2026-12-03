import { historyUsage } from "./usage-history";
import * as v from "valibot";
import { codexInput } from "./input";
import { toolRefusal, type CodexToolBridge } from "./tools-bridge";
import {
  NativeRootTurnIdSchema,
  type AttemptId,
  type ContextOperationObservation,
  type DeliveryId,
  type NativeSessionId,
  type ThreadId,
} from "@kraka/protocol";
import type {
  AdapterCommand,
  AdapterEventEnvelope,
  AdapterInstance,
  SessionSetup,
} from "@kraka/environment";
import { quotaDetails, quotaWindows, readSessionFee } from "./account-usage";
import { approvalWithItem, Callbacks, serverRequest } from "./requests";
import type { AdapterEventPayload } from "@kraka/environment";
import { OwnedChild, type ChildBinding } from "@kraka/environment";
import { CodexConnection } from "./stdio";
import { type CodexNativeFrame, NativeError, notification, object } from "./native";
import { type CodexProbe } from "./discovery";
import {
  codexPolicy,
  compactionWatch,
  policyRequestIssued,
  policySelected,
  translateCodexFrame,
  translateCompactionFrame,
  type CodexCompactionLimits,
  type CodexPolicyState,
  type CodexTurnState,
  type CompactionWatch,
} from "./translate";
import { denied, ok } from "./call-results";

type Instance = AdapterInstance<"codex">;
type Compact = Extract<ContextOperationObservation, { action: "compact" }>;
type Frame = { frame: CodexNativeFrame; ordinal: number; observedAt: number | null };
type Event = AdapterEventEnvelope<"codex">;
const approvalCapabilities = {
  "item/commandExecution/requestApproval": "requestCommandApproval",
  "item/fileChange/requestApproval": "requestFileApproval",
  "item/tool/requestUserInput": "askStructuredQuestion",
  "mcpServer/elicitation/request": "requestCommandApproval",
} as const;
const observationCategory = (method: string) =>
  method.startsWith("turn/")
    ? ("turn" as const)
    : method.startsWith("item/agentMessage") || method.startsWith("item/reasoning")
      ? ("content" as const)
      : method.startsWith("item/")
        ? ("toolActivity" as const)
        : ("other" as const);
export class CodexSessionHandle {
  readonly events: Event[] = [];
  private readonly positions = new Map<string, number>();
  private finished = false;
  private readonly unread = new Set<string>();
  model: string | null;
  limits: CodexCompactionLimits | undefined;
  fresh = false;
  sessionFees = false;
  private fee: Extract<AdapterEventPayload, { kind: "usageUpdated" }> | null = null;
  private wake = Promise.withResolvers<void>();
  private early: Frame[] = [];
  readonly callbacks = new Callbacks();
  private readonly approvable = new Map<
    string,
    { command?: string; cwd?: string; paths?: readonly string[] }
  >();
  state: CodexTurnState | null = null;
  readonly compactions = new Map<DeliveryId, { watch: CompactionWatch; reported: Compact }>();
  policyState: CodexPolicyState;
  tools: CodexToolBridge | null = null;
  accepts = { image: false, file: false };
  busy = false;
  closed = false;
  lost: Error | null = null;
  owner: OwnedChild | null = null;
  readonly binding: ChildBinding;
  constructor(
    readonly rpc: CodexConnection,
    readonly instance: Instance,
    readonly nativeSessionId: NativeSessionId,
    readonly epoch: number,
    readonly attemptId: AttemptId,
    readonly secrets: readonly string[],
    readonly policy: import("@kraka/protocol").CodexEffectivePolicy,
    capabilities: CodexProbe["declaration"]["matrix"],
    quotaAccount?: string | null,
    readonly history?: { path: string; root: string } | null,
    mode = "ask",
    readonly openedModel: string | null = null,
  ) {
    this.model = openedModel;
    this.policyState = codexPolicy(mode);
    this.binding = { sessionId: nativeSessionId, attemptId };
    rpc.onNotice = (method, params, ordinal, observedAt) => {
      if (method === "account/updated") {
        quotaAccount = null;
        return;
      }
      if (
        method === "account/rateLimits/updated" &&
        quotaAccount &&
        capabilities.reportQuota.kind === "native"
      ) {
        let windows: ReturnType<typeof quotaWindows>, details: ReturnType<typeof quotaDetails>;
        try {
          windows = quotaWindows(params);
          details = quotaDetails(params, true);
        } catch {
          return;
        }
        this.publish(ordinal, [
          {
            kind: "quotaUpdated",
            attemptId: this.attemptId,
            account: quotaAccount,
            windows,
            ...details,
          },
        ]);
        return;
      }
      if (!this.busy && !this.compactions.size) return;
      let frame: ReturnType<typeof notification>;
      try {
        frame = notification(method, params, this.secrets);
      } catch {
        this.unreadable(method, params, ordinal, observedAt);
        return;
      }
      if (!frame) return;
      const entry = { frame, ordinal, observedAt };
      if (frame.threadId !== nativeSessionId) {
        if ("turn" in frame && this.state?.children?.has(frame.threadId)) this.accept(entry);
        return;
      }
      this.maintenance(entry);
      if (!this.busy) return;
      if (this.state) this.accept(entry);
      else this.early.push(entry);
    };
    rpc.onRequest = (method, params, id, ordinal) => {
      if (this.closed) return false;
      try {
        if (
          method === "item/tool/call" &&
          capabilities.provideTools.kind === "native" &&
          this.busy
        ) {
          const call = object(params);
          const answer =
            call.threadId !== nativeSessionId || !this.state || call.turnId !== this.state.root
              ? Promise.resolve(toolRefusal("The call does not belong to this turn"))
              : this.tools
                ? this.tools.call(call)
                : Promise.resolve(toolRefusal("No tools are installed for this attempt"));
          void answer.then((result) => this.rpc.respond(id, result)).catch(() => {});
          return true;
        }
        const capability = Object.hasOwn(approvalCapabilities, method)
          ? approvalCapabilities[method as keyof typeof approvalCapabilities]
          : null;
        if (capability && this.busy && capabilities[capability].kind === "native") {
          const frame = serverRequest(method, params, id);
          if (frame && frame.threadId === nativeSessionId) {
            const entry = { frame, ordinal, observedAt: this.rpc.clock() };
            if (this.state) this.accept(entry);
            else this.early.push(entry);
            return true;
          }
        }
      } catch {}
      this.decline(method, id, ordinal);
      return true;
    };
    rpc.onLost = (error) => {
      this.callbacks.clear();
      this.lost = error;
      this.wake.resolve();
    };
  }
  private decline(method: string, id: string | number, ordinal: number) {
    const refusal = this.rpc.refuse(method, id);
    this.publish(
      ordinal,
      [
        {
          kind: "sessionObservation",
          sourceId: this.nativeSessionId,
          category: "request",
          observedAt: this.rpc.clock() ?? Date.now(),
          redactedSummary: refusal.summary,
        },
      ],
      "r",
    );
  }
  private unreadable(method: string, params: unknown, ordinal: number, at: number | null) {
    const thread =
      params && typeof params === "object" && "threadId" in params ? params.threadId : undefined;
    if ((thread !== undefined && thread !== this.nativeSessionId) || this.unread.has(method))
      return;
    this.unread.add(method);
    this.publish(
      ordinal,
      [
        {
          kind: "sessionObservation",
          sourceId: this.nativeSessionId,
          category: observationCategory(method),
          observedAt: at ?? Date.now(),
          redactedSummary: `Codex sent a ${method.slice(0, 80)} notice in a shape this adapter does not read; it was skipped`,
        },
      ],
      "u",
    );
  }
  private accept({ frame, ordinal, observedAt }: Frame) {
    if (!this.state) return;
    let result: ReturnType<typeof translateCodexFrame>;
    try {
      result = translateCodexFrame(frame, this.state, observedAt);
    } catch {
      this.unreadable(frame.method, { threadId: frame.threadId }, ordinal, observedAt);
      return;
    }
    this.state = result.state;
    const events: AdapterEventPayload[] = result.events;
    if (frame.method === "item/started" && frame.threadId === this.nativeSessionId) {
      const { item } = frame;
      if (item.type === "commandExecution")
        this.approvable.set(item.id, {
          command: item.command,
          ...(item.cwd ? { cwd: item.cwd } : {}),
        });
      if (item.type === "fileChange")
        this.approvable.set(item.id, { paths: item.changes.map((change) => change.path) });
    }
    if (
      frame.method === "callback" &&
      (this.state.ended || this.state.terminal || frame.turnId !== this.state.root) &&
      !this.callbacks.known(frame.requestId)
    ) {
      this.callbacks.refuse(frame.requestId);
      this.decline(frame.nativeMethod, frame.id, ordinal);
    } else if (
      frame.method === "callback" &&
      !this.state.ended &&
      !this.state.terminal &&
      frame.turnId === this.state.root &&
      this.callbacks.open(frame)
    ) {
      this.policyState = policyRequestIssued(this.policyState, frame.requestId);
      events.push({
        kind: "requestOpened",
        attemptId: this.attemptId,
        requestId: frame.requestId,
        ...approvalWithItem(frame.opened, this.approvable.get(frame.itemId)),
        ...(frame.opened.recovery === "messageFallback" ? { nativeNode: frame.itemId } : {}),
      });
    }
    if (frame.method === "serverRequest/resolved") {
      this.callbacks.close(frame.requestId);
      events.push({ kind: "requestClosed", attemptId: this.attemptId, requestId: frame.requestId });
    }
    if (this.state.ended) {
      this.callbacks.clear();
      this.approvable.clear();
    }
    const ending = events.findIndex((event) => event.kind === "roundEnded");
    if (ending >= 0 && this.sessionFees) {
      this.publish(ordinal, events.slice(0, ending));
      const rest = events.slice(ending);
      void this.sessionFee().then((fee) => {
        this.fee = fee;
        this.publish(ordinal, fee ? [fee, ...rest] : rest, "e");
      });
    } else this.publish(ordinal, events);
    if (result.lookup) void this.lookup(this.state.root).catch(() => {});
  }
  private async sessionFee() {
    const state = this.state;
    if (!state) return null;
    try {
      const { amounts } = await readSessionFee(this.rpc, this.nativeSessionId, 5000);
      const pick =
        amounts.find((a) => a.priceSource === "reported") ??
        amounts.find((a) => a.currency === "USD") ??
        amounts[0];
      if (!pick) return null;
      const counters = state.usage?.round ?? {
        uncachedInput: null,
        cacheRead: null,
        cacheWrite: null,
        output: null,
        reasoning: null,
        total: null,
      };
      return {
        kind: "usageUpdated" as const,
        attemptId: this.attemptId,
        scope: "round" as const,
        sourceId: state.root,
        ...(state.model ? { model: state.model } : {}),
        counters,
        cost: null,
        currency: pick.currency,
        priceSource:
          pick.priceSource === "reported" ? ("reported" as const) : ("estimated" as const),
        sessionCost: { total: pick.amount, fresh: this.fresh },
      };
    } catch {
      return null;
    }
  }
  private maintenance({ frame, ordinal }: Frame) {
    for (const entry of this.compactions.values()) {
      const before = entry.watch,
        settled = entry.reported.state.kind;
      const { watch, outcome } = translateCompactionFrame(
        frame,
        before,
        { nativeSessionId: this.nativeSessionId, epoch: this.epoch },
        this.state?.root ?? null,
      );
      entry.watch = watch;
      const repeat =
        watch === before &&
        (settled === "completed" || settled === "failed") &&
        (("turn" in frame &&
          frame.method === "turn/completed" &&
          frame.turn.id === watch.nativeTurnId) ||
          (frame.method === "item/completed" && frame.item.id === watch.compactionItemId));
      if (repeat) {
        this.publish(ordinal, [{ kind: "contextOperation", result: entry.reported }], "c");
        continue;
      }
      if (
        watch === before ||
        outcome.kind === "pending" ||
        outcome.kind === "isolated" ||
        settled === "completed" ||
        settled === "failed" ||
        settled === outcome.kind
      )
        continue;
      const at = this.rpc.clock() ?? Date.now();
      entry.reported = {
        ...entry.reported,
        state:
          outcome.kind === "completed"
            ? {
                kind: "completed",
                completedAt: at,
                summary: watch.summary,
                firstKeptEntryId: watch.firstKeptEntryId,
              }
            : outcome.kind === "failed"
              ? { kind: "failed", failedAt: at, reason: outcome.reason }
              : { kind: "unknown", observedAt: at },
      };
      this.publish(ordinal, [{ kind: "contextOperation", result: entry.reported }], "c");
    }
  }
  async compact(
    deliveryId: DeliveryId,
    threadId: ThreadId | undefined,
    instructions: string | null,
  ) {
    if (instructions !== null)
      return denied("unsupported", "Codex compacts a thread without custom instructions");
    const known = this.compactions.get(deliveryId);
    if (known) return ok({ kind: "contextOperation", result: known.reported } as const);
    if (
      !threadId ||
      this.lost ||
      (this.busy && !this.state) ||
      [...this.compactions.values()].some(
        (c) => c.reported.state.kind === "accepted" || c.reported.state.kind === "unknown",
      )
    )
      return denied("invalidState", "Codex thread cannot start a compact now");
    const accepted = this.rpc.clock() ?? Date.now();
    const entry = {
      watch: compactionWatch(
        { nativeSessionId: this.nativeSessionId, epoch: this.epoch },
        deliveryId,
      ),
      reported: {
        action: "compact",
        threadId,
        deliveryId,
        state: { kind: "accepted", acceptedAt: accepted },
      } as Compact,
    };
    this.compactions.set(deliveryId, entry);
    try {
      object(await this.rpc.request("thread/compact/start", { threadId: this.nativeSessionId }));
    } catch (error) {
      if (error instanceof NativeError && error.reason !== "unsafeToRetry") {
        this.compactions.delete(deliveryId);
        return denied(error.reason, error.message);
      }
      if (entry.reported.state.kind === "accepted")
        entry.reported = {
          ...entry.reported,
          state: { kind: "unknown", observedAt: this.rpc.clock() ?? Date.now() },
        };
    }
    return ok({ kind: "contextOperation", result: entry.reported } as const);
  }
  selectPermission(selected: string) {
    const next = policySelected(this.policyState, selected, {
      turnActive: !!this.state && !this.state.ended,
      reviewerUpdate: false,
    });
    this.policyState = next.state;
    this.notice([
      {
        kind: "permissionApplied",
        attemptId: this.attemptId,
        effectiveAt: next.effectiveAt,
        toolId: null,
        mode: selected,
        enforcement: "native",
      },
    ]);
    return next.effectiveAt;
  }
  private noticed = 0;
  notice(events: AdapterEventPayload[]) {
    this.publish(++this.noticed, events, "h");
  }
  private publish(ordinal: number, events: AdapterEventPayload[], tag = "") {
    for (const [i, payload] of events.entries()) {
      const eventId = `${ordinal}.${tag}${i + 1}`;
      this.positions.set(eventId, this.events.length);
      this.events.push({
        ...this.instance,
        sessionId: this.nativeSessionId,
        epoch: this.epoch,
        eventId,
        payload,
      });
      if (payload.kind === "roundEnded") this.finished = true;
    }
    this.wake.resolve();
    this.wake = Promise.withResolvers<void>();
  }
  private async historyEnd(root: string) {
    const { result, ordinal } = await this.rpc.reply("thread/read", {
      threadId: this.nativeSessionId,
      includeTurns: true,
    });
    const r = object(result);
    const thread = object(r.thread);
    if (thread.id !== this.nativeSessionId || !Array.isArray(thread.turns)) return;
    const turn = thread.turns.map(object).find((t) => t.id === root && t.status !== "inProgress");
    if (!turn) return;
    const frame = notification("turn/completed", { threadId: thread.id, turn }, this.secrets);
    return frame ? { frame, ordinal, observedAt: null } : null;
  }
  private turn(
    root: CodexTurnState["root"],
    deliveryId: CodexTurnState["deliveryId"],
  ): CodexTurnState {
    return {
      sessionId: this.nativeSessionId,
      root,
      attemptId: this.attemptId,
      deliveryId,
      startedAt: null,
      received: false,
      ended: false,
      finals: new Set(),
      tools: new Set(),
      terminal: null,
      ...(this.model ? { model: this.model } : {}),
      ...(this.limits ? { compaction: this.limits } : {}),
    };
  }
  async lookup(root: CodexTurnState["root"], deliveryId?: CodexTurnState["deliveryId"]) {
    if (this.state && this.state.root !== root) return false;
    const end = await this.historyEnd(root);
    if (end) {
      if (!this.state && deliveryId) this.state = this.turn(root, deliveryId);
      this.accept(end);
    }
    return this.state?.ended === true;
  }
  async deliver(
    command: Extract<AdapterCommand, { kind: "deliverInput" }>,
    model: SessionSetup["model"],
  ) {
    if (this.busy || command.attemptId !== this.attemptId) return denied("invalidState");
    if (command.input.references.length) return denied("unsupported");
    const input = await codexInput(command.input, command.carriers, this.accepts);
    if (!input) return denied("unsupported", "An attachment cannot be sent as it was uploaded");
    if (this.busy) return denied("invalidState");
    this.busy = true;
    this.model = model.id;
    try {
      const r = object(
        await this.rpc.request("turn/start", {
          threadId: this.nativeSessionId,
          clientUserMessageId: command.deliveryId,
          input,
          ...(this.openedModel !== model.id && { model: model.id }),
          ...model.options,
        }),
      );
      const turn = object(r.turn),
        root = v.parse(NativeRootTurnIdSchema, turn.id);
      if (turn.rootTurnId != null && turn.rootTurnId !== root)
        throw new Error("Foreign root in start response");
      this.state = this.turn(root, command.deliveryId);
      for (const frame of this.early) this.accept(frame);
      return ok({ kind: "written", deliveryId: command.deliveryId } as const);
    } catch (error) {
      if (error instanceof NativeError)
        return {
          kind: "rejected" as const,
          reason: error.reason,
          message: error.message,
          ...(error.reason === "usageLimited" ? { resetAt: error.resetAt } : {}),
        };
      return {
        kind: "rejected" as const,
        reason: "unsafeToRetry" as const,
        message: "Codex input could not be confirmed",
      };
    } finally {
      this.early = [];
    }
  }
  async *stream(after: string | null) {
    let offset = 0;
    if (after !== null) {
      const at = this.positions.get(after);
      if (at === undefined) throw new Error("Unknown Codex event cursor");
      offset = at + 1;
    }
    while (true) {
      const entry = this.events[offset];
      if (entry) {
        offset++;
        if (entry.payload.kind === "roundEnded" && this.history && this.state) {
          const clean = { ...this.state, ended: false, terminal: null };
          delete clean.usage;
          let scan: CodexTurnState = clean;
          try {
            for await (const frame of historyUsage(
              this.history,
              this.nativeSessionId,
              this.state.root,
            ))
              scan = translateCodexFrame(frame, scan).state;
          } catch {}
          const historyTotal = scan.usage?.total.total,
            liveTotal = this.state.usage?.total.total;
          if (
            scan.usage &&
            (!this.state.usage ||
              (historyTotal != null && liveTotal != null && historyTotal > liveTotal))
          ) {
            for (const [scope, counters] of [
              ["round", scan.usage.round],
              ["session", scan.usage.total],
            ] as const)
              yield {
                ...entry,
                eventId: entry.eventId + ".history." + scope,
                payload: <AdapterEventPayload>{
                  kind: "usageUpdated" as const,
                  attemptId: this.attemptId,
                  scope,
                  sourceId: scope === "round" ? this.state.root : this.nativeSessionId,
                  counters,
                  ...(this.state.model ? { model: this.state.model } : {}),
                  cost: null,
                  ...(scope === "round" && this.fee
                    ? {
                        currency: this.fee.currency,
                        priceSource: this.fee.priceSource,
                        sessionCost: this.fee.sessionCost,
                      }
                    : { currency: null, priceSource: "unknown" as const }),
                },
              };
          }
        }
        yield entry;
        continue;
      }
      if (this.closed || this.finished) return;
      if (this.lost) throw this.lost;
      await this.wake.promise;
    }
  }
  async close() {
    this.callbacks.clear();
    this.closed = true;
    this.tools?.close();
    this.tools = null;
    this.wake.resolve();
    this.owner?.release();
    await this.rpc.close();
  }
}

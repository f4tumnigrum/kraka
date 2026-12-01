// One open Codex session: its connection, its event queue, and the commands a session takes.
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
import { quotaWindows } from "./account-usage";
import { Callbacks, serverRequest } from "./requests";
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
  type CodexPolicyState,
  type CodexTurnState,
  type CompactionWatch,
} from "./translate";
import { denied, ok } from "./call-results";

type Instance = AdapterInstance<"codex">;
type Compact = Extract<ContextOperationObservation, { action: "compact" }>;
type Frame = { frame: CodexNativeFrame; ordinal: number; observedAt: number | null };
type Event = AdapterEventEnvelope<"codex">;
export class CodexSessionHandle {
  readonly events: Event[] = [];
  private discarded = 0;
  private wake = Promise.withResolvers<void>();
  private early: Frame[] = [];
  readonly callbacks = new Callbacks();
  state: CodexTurnState | null = null;
  /** One manual compact at a time, kept until the handle closes so late proof finds its delivery. */
  readonly compactions = new Map<DeliveryId, { watch: CompactionWatch; reported: Compact }>();
  policyState: CodexPolicyState;
  /** Installed by the environment for this attempt. Calls before that are refused, not dropped. */
  tools: CodexToolBridge | null = null;
  /** What `turn/start` may carry besides text, from this instance's published rows. */
  accepts = { image: false, file: false };
  busy = false;
  closed = false;
  lost: Error | null = null;
  /** Set once by open. It owns the app-server child this session started. */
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
        let windows: ReturnType<typeof quotaWindows>;
        try {
          windows = quotaWindows(params);
        } catch {
          return;
        }
        this.publish(ordinal, [
          { kind: "quotaUpdated", attemptId: this.attemptId, account: quotaAccount, windows },
        ]);
        return;
      }
      if (!this.busy && !this.compactions.size) return;
      const frame = notification(method, params, this.secrets);
      if (!frame) return;
      const entry = { frame, ordinal, observedAt };
      if (frame.threadId !== nativeSessionId) {
        // A native child reports on its own thread. Only the roots of threads this turn named count.
        if ("turn" in frame && this.state?.children?.has(frame.threadId)) this.accept(entry);
        return;
      }
      this.maintenance(entry);
      if (!this.busy) return;
      if (this.state) this.accept(entry);
      else this.early.push(entry);
    };
    rpc.onRequest = (method, params, id, ordinal) => {
      if (!this.busy || this.closed) return false;
      if (method === "item/tool/call") {
        if (capabilities.provideTools.kind !== "native") return false;
        const call = object(params);
        // The reply is the environment's own receipt. A call for another thread or turn gets none.
        const answer =
          call.threadId !== nativeSessionId || !this.state || call.turnId !== this.state.root
            ? Promise.resolve(toolRefusal("The call does not belong to this turn"))
            : this.tools
              ? this.tools.call(call)
              : Promise.resolve(toolRefusal("No tools are installed for this attempt"));
        void answer
          .then((result) => this.rpc.respond(id, result))
          .catch(() => {
            /* The connection reports its own loss. */
          });
        return true;
      }
      const capability =
        method === "item/commandExecution/requestApproval"
          ? "requestCommandApproval"
          : method === "item/fileChange/requestApproval"
            ? "requestFileApproval"
            : "askStructuredQuestion";
      if (capabilities[capability].kind !== "native") return false;
      const frame = serverRequest(method, params, id);
      if (!frame || frame.threadId !== nativeSessionId) return false;
      const entry = { frame, ordinal, observedAt: null };
      if (this.state) this.accept(entry);
      else this.early.push(entry);
      return true;
    };
    rpc.onLost = (error) => {
      this.callbacks.clear();
      this.lost = error;
      this.wake.resolve();
    };
  }
  private accept({ frame, ordinal, observedAt }: Frame) {
    if (!this.state) return;
    const result = translateCodexFrame(frame, this.state, observedAt);
    this.state = result.state;
    const events: AdapterEventPayload[] = result.events;
    if (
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
        ...frame.opened,
        ...(frame.opened.recovery === "messageFallback" ? { nativeNode: frame.itemId } : {}),
      });
    }
    if (frame.method === "serverRequest/resolved") {
      this.callbacks.close(frame.requestId);
      events.push({ kind: "requestClosed", attemptId: this.attemptId, requestId: frame.requestId });
    }
    if (this.state.ended) this.callbacks.clear();
    this.publish(ordinal, events);
    if (result.lookup) void this.lookup(this.state.root).catch(() => {});
  }
  /** Maintenance frames settle only their compact delivery. The business root is translated separately. */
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
  /** `thread/compact/start` answers with an empty object. That reply is acceptance, never completion. */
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
    // Registered before the write so a maintenance frame that overtakes the reply still pairs.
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
  /** A selected mode is submitted and verified when the next turn opens. Issued requests keep theirs. */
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
  /** Reports that follow a host command have no native frame of their own. */
  notice(events: AdapterEventPayload[]) {
    this.publish(++this.noticed, events, "h");
  }
  private publish(ordinal: number, events: AdapterEventPayload[], tag = "") {
    for (const [i, payload] of events.entries()) {
      this.events.push({
        ...this.instance,
        sessionId: this.nativeSessionId,
        epoch: this.epoch,
        eventId: `${ordinal}.${tag}${i + 1}`,
        payload,
      });
      if (this.events.length > 1024) {
        this.events.shift();
        this.discarded++;
      }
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
    try {
      const r = object(
        await this.rpc.request("turn/start", {
          threadId: this.nativeSessionId,
          clientUserMessageId: command.deliveryId,
          input,
          // A model selected after the thread opened overrides it from this turn on.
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
      const at = this.events.findIndex((e) => e.eventId === after);
      if (at < 0) throw new Error("Codex event cursor gap");
      offset = this.discarded + at + 1;
    }
    while (true) {
      if (offset < this.discarded) throw new Error("Codex event cursor gap");
      const entry = this.events[offset - this.discarded];
      if (entry) {
        offset++;
        if (entry.payload.kind === "roundEnded" && this.history && this.state) {
          // Fold the independent history stream from its own baseline, then replace the same native records.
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
          } catch {
            /* Native history can disappear while a session is open. */
          }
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
                payload: {
                  kind: "usageUpdated" as const,
                  attemptId: this.attemptId,
                  scope,
                  sourceId: scope === "round" ? this.state.root : this.nativeSessionId,
                  counters,
                  cost: null,
                  currency: null,
                  priceSource: "unknown" as const,
                },
              };
          }
        }
        yield entry;
        continue;
      }
      if (this.closed || this.state?.ended) return;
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

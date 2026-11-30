import { historyUsage } from "./usage-history";
import { discoverCodexHistory } from "./history";
import * as v from "valibot";
import { rewindCodex } from "./rollback";
import { forkCodex, revertCodex } from "./session-actions";
import { codexInput } from "./input";
import {
  codexDynamicTools,
  codexToolBridge,
  toolRefusal,
  type CodexToolBridge,
} from "./tools-bridge";
import {
  NativeRootTurnIdSchema,
  PermissionModeSchema,
  type AttemptId,
  type ContextOperationObservation,
  type DeliveryId,
  type NativeSessionId,
  type ThreadId,
} from "@kraka/protocol";
import type {
  ActionPermit,
  AdapterCapability,
  AdapterCallResult,
  AdapterCommand,
  AdapterEventEnvelope,
  AdapterInstance,
  AdapterSession,
  InstanceServiceCommand,
  InstanceServiceResult,
  InvocationResult,
  ProviderAdapter,
  SessionInvocationResult,
  SessionSetup,
} from "@kraka/environment";
import {
  quotaWindows,
  verifiedQuotaAccount,
  QuotaAccountChanged,
  readCodexQuota,
  readSessionFee,
} from "./account-usage";
import { CodexLogins, checkAccount, requireAccess } from "./login";
import { Callbacks, serverRequest } from "./requests";
import type { AdapterEventPayload } from "@kraka/environment";
import { OwnedChild, type ChildBinding } from "@kraka/environment";
import { CodexConnection, type Launch } from "./stdio";
import { type CodexNativeFrame, NativeError, notification, object } from "./native";
import {
  accountFingerprint,
  listModels,
  openThread,
  selectedModel,
  type CodexProbe,
} from "./discovery";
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
type Compact = Extract<ContextOperationObservation, { action: "compact" }>;
const modeRank = { ask: 0, edits: 1, open: 2 } as const;
type Frame = { frame: CodexNativeFrame; ordinal: number; observedAt: number | null };
type Event = AdapterEventEnvelope<"codex">;
type Instance = AdapterInstance<"codex">;
type Session = AdapterSession<"codex", CodexSessionHandle>;
const denied = (
  reason:
    | "unsupported"
    | "invalidState"
    | "invalidCapabilitySnapshot"
    | "alreadyClosed"
    | "unsafeToRetry"
    | "operationRejected"
    | "notAuthenticated"
    | "usageLimited",
  message: string | null = null,
) => ({ kind: "rejected", reason, message }) as const;
const ok = <T>(value: T) => ({ kind: "ok", value }) as const;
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
export async function stopBoundRoot(session: CodexSessionHandle, attempt: AttemptId, root: string) {
  if (session.state?.root !== root || session.state.attemptId !== attempt || session.state.ended)
    throw Error("Stop target changed");
  await session.rpc.request("turn/interrupt", { threadId: session.nativeSessionId, turnId: root });
}
export function createCodexAdapter(
  instance: Instance,
  launch: Launch,
  probe: CodexProbe,
  previousEpoch = 0,
  now: () => number = Date.now,
): ProviderAdapter<"codex", CodexSessionHandle> {
  const logins = new CodexLogins(launch);
  let epoch = previousEpoch;
  const handles = new WeakMap<CodexSessionHandle, SessionSetup["model"]>();
  const setups = new WeakMap<CodexSessionHandle, SessionSetup>();
  const advertised = (method: string) => probe.nativeMethods?.includes(method) === true;
  const tools = probe.declaration.matrix.provideTools.kind === "native" ? codexDynamicTools : null;
  const matches = (i: AdapterInstance) =>
    i.family === instance.family && i.instanceId === instance.instanceId;
  const owns = (s: Session) =>
    matches(s) &&
    handles.has(s.handle) &&
    s.nativeSessionId === s.handle.nativeSessionId &&
    s.epoch === s.handle.epoch;
  async function invoke<C extends InstanceServiceCommand>(
    i: Instance,
    p: ActionPermit<"codex", NoInfer<C["capability"]>>,
    c: C,
  ): Promise<AdapterCallResult<InstanceServiceResult<C>>>;
  async function invoke<C extends AdapterCommand>(
    s: Session,
    p: ActionPermit<"codex", NoInfer<C["capability"]>>,
    c: C,
  ): Promise<AdapterCallResult<SessionInvocationResult<C>>>;
  async function invoke(
    target: Session | Instance,
    permit: ActionPermit<"codex", AdapterCapability>,
    cmd: AdapterCommand,
  ): Promise<AdapterCallResult<InvocationResult | InstanceServiceResult<InstanceServiceCommand>>> {
    if (
      !matches(target) ||
      !matches(permit) ||
      permit.capabilityVersion !== probe.declaration.version ||
      permit.capability !== cmd.capability
    )
      return denied("invalidCapabilitySnapshot");
    if (
      cmd.capability === "generateText" ||
      probe.declaration.matrix[cmd.capability].kind === "unsupported"
    )
      return denied("unsupported");
    if (!("handle" in target)) {
      if (cmd.kind !== "service") return denied("unsupported");
      if (cmd.request.kind === "discover") {
        if (cmd.request.instance.instanceId !== instance.instanceId)
          return denied("invalidCapabilitySnapshot");
        const page = await discoverCodexHistory(launch, probe, cmd.request, now);
        return page.kind === "ok" ? ok({ kind: "service", result: page.value }) : page;
      }
      let rpc: CodexConnection | undefined;
      try {
        const request = cmd.request;
        if (cmd.capability === "reportQuota" && probe.quotaAccount) {
          try {
            return ok({
              kind: "service",
              result: await readCodexQuota(launch, probe.quotaAccount, cmd.request.signal),
            });
          } catch (error) {
            return error instanceof QuotaAccountChanged
              ? denied("invalidCapabilitySnapshot", "Quota account changed")
              : denied("invalidState", "Quota probe failed");
          }
        }

        if (request.kind === "login" || request.kind === "cancelLogin") {
          if (request.kind === "login" && request.flow.interaction === "nativeCli")
            return denied("unsupported");
          if (
            request.flow.instanceId !== instance.instanceId ||
            Number(request.flow.configVersion) !== permit.capabilityVersion
          )
            return denied("invalidCapabilitySnapshot");
          return ok({ kind: "service", result: await logins.invoke(request) });
        }
        if (request.kind === "listModels") {
          if (!request.verifiedAccount)
            return probe.models
              ? ok({ kind: "service", result: probe.models })
              : denied("invalidState");
          const accountPermit = request.verifiedAccount.authenticationPermit;
          if (
            !matches(accountPermit) ||
            accountPermit.capabilityVersion !== permit.capabilityVersion ||
            accountPermit.capability !== "checkAuthentication" ||
            probe.declaration.matrix.checkAuthentication.kind !== "native"
          )
            return denied("invalidCapabilitySnapshot");
        }
        if (request.kind !== "checkAuthentication" && request.kind !== "listModels")
          return denied("unsupported");
        const authorize =
          (request.kind === "checkAuthentication"
            ? request.authorize
            : request.verifiedAccount?.authorize) ?? (() => true);
        requireAccess(authorize);
        rpc = new CodexConnection(launch, now, authorize);
        await rpc.initialize();
        requireAccess(authorize);
        const auth = await checkAccount(rpc, now);
        requireAccess(authorize);
        if (request.kind === "checkAuthentication") return ok({ kind: "service", result: auth });
        if (
          !request.verifiedAccount ||
          auth.status.state !== "yes" ||
          auth.account !== request.verifiedAccount.expectedAccount
        )
          return denied("invalidState");
        const models = await listModels(rpc, now, () => requireAccess(authorize));
        requireAccess(authorize);
        return ok({ kind: "service", result: models });
      } catch {
        return denied("invalidState", "Instance service unavailable");
      } finally {
        await rpc?.close();
      }
    }
    if (cmd.kind === "forceStop") {
      // No Codex wire method is involved. The live child handle is the only authority.
      const { handle } = target;
      if (
        !owns(target) ||
        handle.attemptId !== cmd.attemptId ||
        handle.state?.root !== cmd.root ||
        !handle.owner
      )
        return denied("invalidState");
      const action = handle.owner.force({
        process: cmd.process,
        binding: handle.binding,
        dispatchId: cmd.deliveryId,
      });
      return action ? ok({ kind: "forceStop", action }) : denied("invalidState");
    }
    if (!owns(target) || target.handle.closed) return denied("invalidState");
    const h = target.handle;
    if (cmd.capability === "reportCost" && cmd.request.scope === "session") {
      try {
        return ok({ kind: "service", result: await readSessionFee(h.rpc, h.nativeSessionId) });
      } catch {
        return denied("invalidState", "Session cost unavailable");
      }
    }
    if (cmd.kind === "service" && cmd.request.kind === "provideTools") {
      const bridge = codexToolBridge(cmd.request.tools);
      if (!bridge) return denied("invalidState", "Unusable tool configuration");
      h.tools?.close();
      h.tools = bridge;
      return ok({ kind: "service", result: { installed: cmd.request.tools.map((t) => t.name) } });
    }
    if (
      cmd.kind === "service" &&
      (cmd.request.kind === "changeModel" || cmd.request.kind === "setModelOptions")
    ) {
      // `turn/start` carries the model and its options, so a change applies from the next turn.
      const current = handles.get(h);
      if (!current || h.busy) return denied("invalidState", "The turn has already been sent");
      const next = selectedModel(
        probe.models,
        cmd.request.kind === "changeModel"
          ? cmd.request.model
          : { id: current.id, options: cmd.request.options },
      );
      if (!next) return denied("unsupported", "The catalog does not offer this selection");
      handles.set(h, next);
      return ok({
        kind: "service",
        result:
          cmd.request.kind === "changeModel"
            ? { model: cmd.request.model, effectiveAt: "nextTurn" }
            : { options: cmd.request.options, effectiveAt: "nextTurn" },
      });
    }
    if (cmd.kind === "service" && cmd.request.kind === "compact")
      return h.compact(cmd.deliveryId, cmd.request.threadId, cmd.request.instructions);
    if (cmd.kind === "setPermission") {
      const mode = v.safeParse(PermissionModeSchema, cmd.selected),
        ceiling = setups.get(h)?.permission.ceiling;
      if (!mode.success || !ceiling || modeRank[mode.output] > modeRank[ceiling])
        return denied("unsupported", "Mode is outside this session's ceiling");
      h.selectPermission(mode.output);
      return ok({ kind: "written", deliveryId: cmd.deliveryId });
    }
    if (cmd.kind === "nativeAction" && cmd.action === "fork") {
      if (!cmd.target || (h.state && !h.state.ended)) return denied("invalidState");
      const done = (result: "completed" | "failed") =>
        h.notice([
          {
            kind: "nativeActionCompleted",
            deliveryId: cmd.deliveryId,
            action: "fork",
            result,
            nativeRootTurnId: cmd.target,
          },
        ]);
      try {
        const child = await forkCodex(h, cmd.target, advertised("thread/turns/list"));
        done("completed");
        return ok({ kind: "nativeBinding", nativeSessionId: child });
      } catch (error) {
        if (!(error instanceof NativeError) || error.reason === "unsafeToRetry")
          return denied("unsafeToRetry", "Codex fork could not be confirmed");
        done("failed");
        return denied(error.reason, error.message);
      }
    }
    if (cmd.kind === "nativeAction" && cmd.action === "clear") {
      const setup = setups.get(h),
        model = handles.get(h);
      if (!cmd.threadId || !setup || !model || (h.state && !h.state.ended))
        return denied("invalidState", "Codex clear needs an idle session and its thread");
      try {
        // An empty native thread on the same account and directory. Host history is untouched.
        const fresh = await openThread(
          h.rpc,
          launch.cwd,
          model,
          false,
          setup.permission.selected,
          null,
          probe.historyRoot,
          tools,
        );
        if (fresh.nativeSessionId === h.nativeSessionId)
          return denied("unsafeToRetry", "Codex returned the old thread");
        h.notice([
          {
            kind: "nativeActionCompleted",
            deliveryId: cmd.deliveryId,
            action: "clear",
            result: "completed",
            nativeSessionId: fresh.nativeSessionId,
          },
        ]);
        return ok({
          kind: "contextOperation",
          result: {
            action: "clear",
            threadId: cmd.threadId,
            deliveryId: cmd.deliveryId,
            state: {
              kind: "completed",
              completedAt: now(),
              nativeSessionId: fresh.nativeSessionId,
            },
          },
        });
      } catch (error) {
        return error instanceof NativeError
          ? denied(error.reason, error.message)
          : denied("unsafeToRetry", "Codex clear could not be confirmed");
      }
    }
    if (cmd.kind === "rewind") {
      const allowed = () => permit.stillAllowed?.() === true;
      if (!advertised("thread/revert"))
        return ok({
          kind: "rewind",
          outcome: await rewindCodex(h, cmd.roots, cmd.keep, cmd.inspectOnly, allowed),
        });
      try {
        const reverted = await revertCodex(
          h,
          cmd.roots,
          cmd.keep,
          cmd.inspectOnly,
          allowed,
          advertised("thread/turns/list"),
        );
        // The rollback command's own ID stays on the native result for later reconciliation.
        if (reverted.wrote && reverted.outcome === "succeeded")
          h.notice([
            {
              kind: "nativeActionCompleted",
              deliveryId: cmd.deliveryId,
              action: "rollback",
              result: "completed",
              nativeRootTurnId: reverted.boundary,
            },
          ]);
        return ok({ kind: "rewind", outcome: reverted.outcome });
      } catch (error) {
        return ok({
          kind: "rewind",
          outcome:
            error instanceof NativeError && error.reason !== "unsafeToRetry" ? "failed" : "unknown",
        });
      }
    }
    if (cmd.kind === "deliverAnswer")
      return h.callbacks.replyToNative(cmd, (id, body) => h.rpc.respond(id, body));
    if (cmd.kind === "nativeAction" && cmd.action === "readHistory" && cmd.target) {
      try {
        const ended = await h.lookup(cmd.target, cmd.deliveryId);
        return ok({ kind: "history", rows: ended ? [{ id: cmd.target, ended }] : [], next: null });
      } catch {
        return denied("invalidState", "Original Codex history unavailable");
      }
    }
    if (cmd.kind === "stop" || cmd.kind === "steer") {
      const state = h.state;
      if (!state || state.attemptId !== cmd.attemptId || state.ended || h.lost)
        return denied("invalidState");
      try {
        if (cmd.kind === "stop") await stopBoundRoot(h, cmd.attemptId, state.root);
        else {
          if (cmd.mode !== "insertCurrent" || cmd.input.references.length)
            return denied("unsupported");
          const attached = probe.declaration.matrix.steerCurrentWithAttachments.kind === "native";
          const input = await codexInput(cmd.input, cmd.carriers, {
            image: attached && h.accepts.image,
            file: attached && h.accepts.file,
          });
          if (!input)
            return denied("unsupported", "An attachment cannot be sent as it was uploaded");
          const reply = object(
            await h.rpc.request("turn/steer", {
              threadId: h.nativeSessionId,
              expectedTurnId: state.root,
              input,
            }),
          );
          if (reply.turnId !== state.root)
            return {
              kind: "rejected",
              reason: "unsafeToRetry",
              message: "Unmatched Codex steer response",
            };
        }
        return ok({ kind: "written", deliveryId: cmd.deliveryId });
      } catch (error) {
        return {
          kind: "rejected",
          reason: error instanceof NativeError ? error.reason : "unsafeToRetry",
          message: null,
        };
      }
    }
    const model = handles.get(target.handle);
    if (cmd.kind !== "deliverInput" || !model) return denied("unsupported");
    return target.handle.deliver(cmd, model);
  }
  return {
    async capabilities(i) {
      return matches(i) ? ok(probe.declaration) : denied("invalidState");
    },
    invoke,
    async open({ instance: i, attemptId, resume, setup }) {
      if (
        !matches(i) ||
        (resume !== null &&
          probe.declaration.matrix.resumeSessionAfterProcessExit.kind !== "native") ||
        !probe.declaration.permission.modes.includes(setup.permission.selected) ||
        setup.workingDirectory !== launch.cwd ||
        setup.additionalDirectories.length ||
        Object.values(probe.declaration.readiness).some((l) => l.state !== "yes") ||
        Date.now() >= probe.retryAt
      )
        return denied("unsupported");
      const model = selectedModel(probe.models, setup.model);
      if (!model) return denied("unsupported");
      let rpc: CodexConnection | undefined;
      try {
        rpc = new CodexConnection(launch);
        const owner = new OwnedChild(rpc.child, epoch + 1, now);
        if ((await rpc.initialize(tools !== null)) !== probe.nativeHome)
          throw new NativeError("invalidState", "Codex history location changed");
        const account = object(await rpc.request("account/read", { refreshToken: false }));
        if (
          accountFingerprint(account) !== probe.accountContext ||
          (probe.quotaAccount && verifiedQuotaAccount(account) !== probe.quotaAccount)
        )
          throw new NativeError("invalidState", "Codex account changed");
        const { nativeSessionId, policy, history } = await openThread(
          rpc,
          launch.cwd,
          model,
          false,
          setup.permission.selected,
          resume,
          probe.historyRoot,
          tools,
        );
        const handle = new CodexSessionHandle(
          rpc,
          i,
          nativeSessionId,
          ++epoch,
          attemptId,
          Object.values(launch.env),
          policy,
          probe.declaration.matrix,
          probe.quotaAccount,
          history,
          setup.permission.selected,
          model.id,
        );
        handle.accepts = {
          image: probe.declaration.matrix.submitImageInput.kind !== "unsupported",
          file: probe.declaration.matrix.submitFileInput.kind !== "unsupported",
        };
        handle.owner = owner;
        owner.bind(handle.binding);
        handles.set(handle, model);
        setups.set(handle, setup);
        return ok({ ...i, epoch, nativeSessionId, handle });
      } catch (error) {
        await rpc?.close();
        return error instanceof NativeError
          ? { kind: "rejected", reason: error.reason, message: error.message }
          : denied("invalidState", "Codex session could not be opened");
      }
    },
    events(s, after) {
      if (!owns(s)) throw new Error("Foreign Codex session");
      return s.handle.stream(after);
    },
    async close(s) {
      if (!owns(s)) return denied("invalidState");
      if (s.handle.closed) return denied("alreadyClosed");
      await s.handle.close();
      return ok(undefined);
    },
  };
}

export type CodexAdapterFactory = typeof createCodexAdapter;

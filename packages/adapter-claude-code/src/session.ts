import { traceClaudeChild } from "./child-timing";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { realpathSync } from "node:fs";
import {
  query,
  type Options,
  type Query,
  type SDKUserMessage,
  type CanUseTool,
  type ModelInfo,
} from "@anthropic-ai/claude-agent-sdk";
import {
  claudeAccountKey,
  claudeEffort,
  claudeModelMatches,
  claudeSignIn,
} from "./instance-services";
import type {
  AdapterAttachment,
  AdapterEventPayload,
  AdapterInput,
  AdapterSessionBinding,
  OpenSessionInput,
  AdapterCommand,
  AdapterEventEnvelope,
  AdapterFailure,
} from "@kraka/environment";
import {
  ContextOperationObservationSchema,
  InstancePermissionSchema,
  NativeSessionIdSchema,
  type ContextOperationObservation,
  type DeliveryId,
  type NativeSessionId,
  type ThreadId,
} from "@kraka/protocol";
import * as v from "valibot";
import { ClaudeApprovals, claudeApprovable, ok, rejected } from "./approvals";
import { claudeHistoryAct } from "./history";
import {
  decodeClaudeCodeFrame,
  decodeClaudeSessionFrame,
  nativeInputIds,
  type ClaudeInit,
  type ClaudeSessionFrame,
} from "./native";
import { claudeToolBridge, claudeToolServer } from "./tools-bridge";
import {
  emptyClaudeTasks,
  runningClaudeWorkflow,
  linkClaudeTask,
  claudeSignInStartup,
  translateClaudeCodeFrame,
  translateClaudeTask,
  type ClaudeTurnState,
} from "./translate";

export const sdkMode = { ask: "default", edits: "acceptEdits", open: "bypassPermissions" } as const;
const askRules = ["Bash", "Edit", "Write", "MultiEdit"];
export const namedStopDeliveryMs = 15000;
const deadline = "Control deadline elapsed";
export async function within<T>(work: Promise<T>, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error(deadline)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
function inputUUID(id: string): id is `${string}-${string}-${string}-${string}-${string}` {
  return /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);
}
type Input = Extract<AdapterCommand, { kind: "deliverInput" }>;
type Stop = Extract<AdapterCommand, { kind: "stop" }>;
type Compact = Extract<AdapterCommand, { capability: "compactContext" }>;
type Native = Extract<AdapterCommand, { kind: "nativeAction" }>;
type Rewind = Extract<AdapterCommand, { kind: "rewind" }>;
type StopChild = Extract<AdapterCommand, { kind: "service"; capability: "stopRound" }>;
type Tools = Extract<AdapterCommand, { capability: "provideTools" }>;
type Steer = Extract<AdapterCommand, { kind: "steer" }>;
type SetPermission = Extract<AdapterCommand, { kind: "setPermission" }>;
type ChangeModel = Extract<AdapterCommand, { capability: "changeModel" }>;
type ModelOptions = Extract<AdapterCommand, { capability: "setModelOptions" }>;
const modes = ["ask", "edits", "open"] as const;
const images = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;
type Block =
  | { type: "text"; text: string }
  | {
      type: "image";
      source: { type: "base64"; media_type: (typeof images)[number]; data: string };
    };
type Content = string | Block[];
async function content(
  text: string,
  attachments: AdapterInput["attachments"],
  carriers: readonly AdapterAttachment[] = [],
): Promise<Content | null> {
  if (!attachments.length) return text;
  const blocks: Block[] = [];
  for (const reference of attachments) {
    const carrier = carriers.find((c) => Bun.deepEquals(c.reference, reference));
    if (!carrier) return null;
    const bytes = await Bun.file(carrier.path)
      .bytes()
      .catch(() => null);
    if (
      !bytes ||
      bytes.length !== carrier.byteLength ||
      new Bun.CryptoHasher("sha256").update(bytes).digest("hex") !== carrier.digest
    )
      return null;
    if (reference.kind === "image") {
      const media = images.find((type) => type === carrier.mediaType);
      if (!media) return null;
      blocks.push({
        type: "image",
        source: { type: "base64", media_type: media, data: Buffer.from(bytes).toString("base64") },
      });
    } else if (reference.kind === "text")
      blocks.push({ type: "text", text: new TextDecoder().decode(bytes) });
    else
      blocks.push({
        type: "text",
        text: `Attached file ${carrier.path} (${carrier.mediaType}, ${carrier.byteLength} bytes)`,
      });
  }
  blocks.push({ type: "text", text });
  return blocks;
}
type Binding = AdapterSessionBinding<"claude-code"> & { nativeSessionId: NativeSessionId };
type ContextWrite = {
  deliveryId: DeliveryId;
  threadId: ThreadId;
  instructions: string | null;
  input: string;
  acceptedAt: number;
  uncertain: boolean;
};
type Outgoing = {
  message: SDKUserMessage;
  picked: ReturnType<typeof Promise.withResolvers<boolean>>;
};

export class ClaudeCodeSessionHandle {
  readonly family = "claude-code";
  readonly connection: Query;
  readonly controller = new AbortController();
  readonly input: AsyncGenerator<SDKUserMessage>;
  readonly records: AdapterEventEnvelope<"claude-code">[] = [];
  readonly sdkVersion: string;
  private current: Binding;
  private attempt: Input["attemptId"];
  private approver: ClaudeApprovals;
  private readonly gone = Promise.withResolvers<void>();
  init: ClaudeInit | null = null;
  state: ClaudeTurnState | null = null;
  interruptIntent: Stop | null = null;
  closed = false;
  failure: AdapterFailure | null = null;
  private readonly outbox: Outgoing[] = [];
  private inputWake = Promise.withResolvers<void>();
  private readonly policyReady = Promise.withResolvers<boolean>();
  cliVersion: string | null;
  private readonly children = new Set<ChildProcessWithoutNullStreams>();
  private readonly childClosures = new Set<Promise<void>>();
  private readonly consumed = new Map<string, string>();
  private readonly namedStops = new Map<string, DeliveryId>();
  private child: ChildProcessWithoutNullStreams | undefined;
  private reader: Promise<void> | undefined;
  private closing: Promise<void> | undefined;
  private notice = Promise.withResolvers<void>();
  private initTimer: ReturnType<typeof setTimeout> | undefined;
  private delivery: Input | null = null;
  private delivered = false;
  private readonly steered = new Map<string, DeliveryId>();
  private reported: {
    cost: number | null;
    counters: Readonly<Record<string, number | null>> | null;
  } = { cost: null, counters: null };
  private compacting: ContextWrite | null = null;
  private clearing: ContextWrite | null = null;
  private tools: ReturnType<typeof claudeToolBridge> = null;
  private handed = false;
  private early: { raw: unknown; observedAt: number }[] = [];
  private offered: readonly ModelInfo[] = [];
  private account: string | null = null;
  private chain: Promise<void> = Promise.resolve();
  private readonly unread = new Set<string>();

  get processId() {
    return this.child?.pid ?? null;
  }
  get binding() {
    return this.current;
  }
  get attemptId() {
    return this.attempt;
  }
  get approvals() {
    return this.approver;
  }
  get ended() {
    return this.gone.promise;
  }
  get nativeSessionId() {
    return this.current.nativeSessionId;
  }

  constructor(
    binding: Binding,
    attemptId: Input["attemptId"],
    private setup: OpenSessionInput<"claude-code">["setup"],
    readonly executable: string,
    sdkVersion: string,
    cliVersion: string | null,
    readonly resumed = false,
  ) {
    this.current = binding;
    this.attempt = attemptId;
    this.cliVersion = cliVersion;
    this.sdkVersion = sdkVersion;
    this.approver = this.approvalsFor(binding, attemptId);
    this.input = this.inputs();
    const canUseTool: CanUseTool = async (name, input, options) => {
      if (
        !(await this.policyReady.promise) ||
        this.closed ||
        this.failure ||
        !this.state?.answered ||
        this.state.ended ||
        options.agentID ||
        !(this.init?.tools.includes(name) || claudeApprovable.includes(name))
      )
        return { behavior: "deny", message: "Request unavailable" };
      return this.approvals.open(name, input, options);
    };
    this.connection = query({
      prompt: this.input,
      options: this.options({ abortController: this.controller, canUseTool }, true),
    });
  }
  private approvalsFor(binding: Binding, attemptId: Input["attemptId"]) {
    return new ClaudeApprovals(
      binding,
      attemptId,
      (source, event) => {
        if (event.kind === "permissionApplied") this.selectMode(event.mode);
        this.publish(source, [event]);
      },
      this.setup.permission.ceiling,
    );
  }
  usable() {
    const child = this.child;
    return (
      !this.closed &&
      !this.failure &&
      !this.records.length &&
      !this.delivery &&
      !this.state &&
      !this.compacting &&
      !this.clearing &&
      !this.approver.pending.size &&
      (!child || (child.exitCode === null && child.signalCode === null))
    );
  }
  adopt(binding: Binding, attemptId: Input["attemptId"]) {
    const { family, instanceId, nativeSessionId } = this.current;
    if (
      !this.usable() ||
      binding.family !== family ||
      binding.instanceId !== instanceId ||
      binding.nativeSessionId !== nativeSessionId
    )
      return false;
    this.current = binding;
    this.attempt = attemptId;
    this.approver = this.approvalsFor(binding, attemptId);
    this.records.length = 0;
    this.state = null;
    this.interruptIntent = null;
    this.delivery = null;
    this.delivered = false;
    this.steered.clear();
    this.namedStops.clear();
    this.reported = { cost: null, counters: null };
    this.compacting = null;
    this.clearing = null;
    return true;
  }
  followable() {
    const turn = this.state;
    return (
      !this.closed &&
      !this.failure &&
      !this.interruptIntent &&
      !this.setup.purpose &&
      !!turn?.ended &&
      this.records.some(
        (record) =>
          record.payload.kind === "roundEnded" &&
          record.payload.attemptId === this.attempt &&
          record.payload.outcome.reason === "completed",
      )
    );
  }
  get sessionSetup() {
    return this.setup;
  }
  kill() {
    for (const child of this.children)
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
  }
  private options(extra: Options, main: boolean): Options {
    const { setup, executable, binding } = this,
      mode = setup.permission.selected;
    return {
      cwd: setup.workingDirectory,
      additionalDirectories: [...setup.additionalDirectories],
      model: setup.model.id,
      ...claudeEffort(setup.model.options.effort),
      env: { ...setup.environment },
      ...(this.resumed
        ? { resume: binding.nativeSessionId }
        : { sessionId: binding.nativeSessionId }),
      pathToClaudeCodeExecutable: executable,
      permissionMode: sdkMode[mode],
      allowDangerouslySkipPermissions: mode === "open",
      includePartialMessages: true,
      extraArgs: { "thinking-display": "summarized" },
      settingSources: [],
      hooks: {
        PreToolUse: [
          {
            matcher: askRules.join("|"),
            hooks: [
              async (input) =>
                this.setup.permission.selected === "ask" &&
                input.hook_event_name === "PreToolUse" &&
                askRules.includes(input.tool_name)
                  ? {
                      hookSpecificOutput: {
                        hookEventName: "PreToolUse" as const,
                        permissionDecision: "ask" as const,
                      },
                    }
                  : {},
            ],
          },
        ],
      },
      spawnClaudeCodeProcess: (options) => {
        const trace = traceClaudeChild(executable, "query");
        const child = spawn(options.command, options.args, {
          cwd: options.cwd,
          env: options.env,
          stdio: "pipe",
          windowsHide: true,
        });
        if (main) {
          this.child = child;
          child.once("exit", () => this.gone.resolve());
        }
        this.children.add(child);
        const closed = Promise.withResolvers<void>();
        this.childClosures.add(closed.promise);
        trace?.spawned(child.pid);
        if (trace) {
          child.stderr.on("data", (chunk: Buffer) => trace.stderr(child.pid, chunk));
          child.once("exit", (code, signal) => trace.exit(child.pid, code, signal));
        } else child.stderr.resume();
        child.once("close", () => {
          this.children.delete(child);
          closed.resolve();
        });
        return child;
      },
      ...extra,
    };
  }
  private async *inputs(): AsyncGenerator<SDKUserMessage> {
    for (;;) {
      if (this.closed || this.failure) {
        for (const waiting of this.outbox.splice(0)) waiting.picked.resolve(false);
        return;
      }
      const next = this.outbox.shift();
      if (!next) {
        await this.inputWake.promise;
        continue;
      }
      next.picked.resolve(true);
      yield next.message;
    }
  }
  private wakeInput() {
    this.inputWake.resolve();
    this.inputWake = Promise.withResolvers<void>();
  }
  private async write(uuid: string, content: Content, priority?: "next" | "later") {
    this.start();
    const picked = Promise.withResolvers<boolean>();
    if (!inputUUID(uuid)) return "refused" as const;
    this.outbox.push({
      picked,
      message: {
        type: "user",
        uuid,
        session_id: this.binding.nativeSessionId,
        parent_tool_use_id: null,
        message: { role: "user", content },
        ...(priority ? { priority } : {}),
      },
    });
    if (!this.init)
      this.initTimer ??= setTimeout(
        () => this.lose({ kind: "transportError", message: "Claude initialization timed out" }),
        10000,
      );
    this.wakeInput();
    try {
      if (!(await within(picked.promise, 10000))) return "refused" as const;
    } catch {
      return "late" as const;
    }
    if (!this.handed) {
      this.handed = true;
      for (const e of this.early.splice(0)) this.enqueue(e.raw, e.observedAt);
    }
    return "picked" as const;
  }
  private publish(source: string, events: readonly AdapterEventPayload[]) {
    for (const [index, payload] of events.entries())
      this.records.push({
        family: this.family,
        instanceId: this.binding.instanceId,
        sessionId: this.binding.nativeSessionId,
        epoch: this.binding.epoch,
        eventId: this.binding.epoch + "/" + source + "/" + index,
        payload,
      });
    this.notice.resolve();
    this.notice = Promise.withResolvers<void>();
  }
  private observation(
    action: "compact" | "clear",
    write: ContextWrite,
    state: ContextOperationObservation["state"],
  ): ContextOperationObservation {
    const { threadId, deliveryId } = write;
    return v.parse(ContextOperationObservationSchema, { action, threadId, deliveryId, state });
  }
  private uncertain(source: string, observedAt: number) {
    for (const [action, write] of [
      ["compact", this.compacting],
      ["clear", this.clearing],
    ] as const) {
      if (!write || write.uncertain) continue;
      write.uncertain = true;
      this.publish(source + "/" + action, [
        {
          kind: "contextOperation",
          result: this.observation(action, write, {
            kind: "unknown",
            observedAt: Math.max(observedAt, write.acceptedAt),
          }),
        },
      ]);
    }
  }
  private lose(failure: AdapterFailure) {
    if (this.closed || this.failure || this.state?.ended) return;
    this.uncertain("lost", Date.now());
    this.failure = failure;
    clearTimeout(this.initTimer);
    this.approvals.close();
    this.policyReady.resolve(false);
    this.wakeInput();
    for (const waiting of this.outbox.splice(0)) waiting.picked.resolve(false);
    this.publish("lost", [{ kind: "sessionLost", failure }]);
    this.gone.resolve();
    this.controller.abort();
  }
  private fresh(source: string, raw: unknown) {
    const signature = JSON.stringify(raw),
      prior = this.consumed.get(source);
    if (prior !== undefined) {
      if (prior !== signature) throw Error("Conflicting SDK message UUID");
      return false;
    }
    this.consumed.set(source, signature);
    return true;
  }
  private observe(frame: ClaudeSessionFrame) {
    const at = frame.observedAt;
    switch (frame.kind) {
      case "task": {
        const turn = this.state;
        if (!turn || turn.ended) return;
        const next = translateClaudeTask(frame, turn.tasks, {
          attemptId: this.attemptId,
          root: turn.input.root,
        });
        const linked = linkClaudeTask(frame, { ...turn, tasks: next.tasks });
        this.state = linked.state;
        this.publish(frame.source, [...next.events, ...linked.events]);
        return;
      }
      case "boundary": {
        const write = this.compacting;
        if (!frame.manual) {
          const turn = this.state;
          if (turn?.answered && !turn.ended)
            this.publish(frame.source, [
              { kind: "contextUpdated", attemptId: this.attemptId, usedTokens: frame.afterTokens },
            ]);
          return;
        }
        if (!write || (frame.input !== null && frame.input !== write.input)) return;
        this.compacting = null;
        this.publish(frame.source, [
          {
            kind: "contextOperation",
            result: this.observation("compact", write, {
              kind: "completed",
              completedAt: Math.max(at, write.acceptedAt),
              summary: frame.summary,
              firstKeptEntryId: frame.firstKeptEntryId,
              ...(frame.beforeTokens === null ? {} : { beforeTokens: frame.beforeTokens }),
              ...(frame.afterTokens === null ? {} : { afterTokens: frame.afterTokens }),
            }),
          },
        ]);
        return;
      }
      case "reset": {
        const write = this.clearing;
        if (!write || !frame.cleared || (frame.input !== null && frame.input !== write.input))
          return;
        this.clearing = null;
        this.publish(frame.source, [
          {
            kind: "contextOperation",
            result: this.observation("clear", write, {
              kind: "completed",
              completedAt: Math.max(at, write.acceptedAt),
              nativeSessionId: frame.nativeSessionId,
            }),
          },
        ]);
        return;
      }
      case "command": {
        const action =
          frame.command === "compact" || frame.command === "clear" ? frame.command : null;
        const write = action === "compact" ? this.compacting : action ? this.clearing : null;
        if (!action || !write || (frame.input !== null && frame.input !== write.input)) return;
        if (frame.failed === null) {
          if (write.uncertain) return;
          write.uncertain = true;
          this.publish(frame.source, [
            {
              kind: "contextOperation",
              result: this.observation(action, write, {
                kind: "unknown",
                observedAt: Math.max(at, write.acceptedAt),
              }),
            },
          ]);
          return;
        }
        if (action === "compact") this.compacting = null;
        else this.clearing = null;
        this.publish(frame.source, [
          {
            kind: "contextOperation",
            result: this.observation(action, write, {
              kind: "failed",
              failedAt: Math.max(at, write.acceptedAt),
              reason: frame.failed,
            }),
          },
        ]);
      }
    }
  }
  private enqueue(raw: unknown, observedAt: number) {
    this.chain = this.chain.then(() => this.accept(raw, observedAt));
    return this.chain;
  }
  private async contextUsage() {
    try {
      const usage = await within(this.connection.getContextUsage({ detail: "summary" }), 3000);
      return {
        kind: "contextUpdated" as const,
        attemptId: this.attemptId,
        usedTokens: usage.totalTokens,
        windowTokens: usage.maxTokens,
        autoCompactAt: usage.isAutoCompactEnabled ? (usage.autoCompactThreshold ?? null) : null,
      };
    } catch {
      return null;
    }
  }
  private startupFailure(payload: {
    startup_failure_reason?: string | undefined;
    errors?: string[] | undefined;
  }) {
    const message =
      [payload.startup_failure_reason, ...(payload.errors ?? [])].filter(Boolean).join(": ") ||
      "Claude stopped before the session started";
    this.lose(
      claudeSignInStartup(payload.startup_failure_reason)
        ? { kind: "authentication", message }
        : { kind: "operationRejected", message },
    );
  }
  private async accept(raw: unknown, observedAt: number) {
    try {
      if (this.failure) return;
      const session = decodeClaudeSessionFrame(raw, observedAt);
      if (session) {
        if (session.sessionId === this.binding.nativeSessionId && this.fresh(session.source, raw))
          this.observe(session);
        return;
      }
      const frame = decodeClaudeCodeFrame(raw, observedAt);
      if (!frame) return;
      if (frame.sessionId !== this.binding.nativeSessionId) {
        if (frame.payload.kind === "init") throw Error("Foreign init");
        return;
      }
      if (frame.payload.kind === "result" && !this.init && frame.payload.is_error) {
        this.startupFailure(frame.payload);
        return;
      }
      if (frame.payload.kind === "unknown") {
        if (this.unread.has(frame.payload.name)) return;
        this.unread.add(frame.payload.name);
      }
      if (frame.payload.kind !== "init" && !this.state) return;
      if (frame.parent !== null && this.consumed.has(frame.source)) return;
      if (!this.fresh(frame.source, raw)) return;
      if (frame.payload.kind === "init") {
        const init = frame.payload.value;
        this.cliVersion = init.claude_code_version;
        if (
          init.permissionMode !== sdkMode[this.setup.permission.selected] ||
          !claudeModelMatches(init.model, this.setup.model.id, this.offered) ||
          realpathSync.native(init.cwd) !== realpathSync.native(this.setup.workingDirectory)
        )
          throw Error("CLI init disagrees with session setup");
        clearTimeout(this.initTimer);
        this.init = init;
        this.policyReady.resolve(true);
        this.publish(frame.source, [
          {
            kind: "permissionApplied",
            attemptId: this.attemptId,
            mode: this.setup.permission.selected,
            enforcement: "native",
            effectiveAt: "now",
            toolId: null,
          },
        ]);
        return;
      }
      if (!this.init || !this.state) throw Error("SDK output before init");
      const next = translateClaudeCodeFrame(frame, { ...this.state, account: this.account });
      let events = next.events;
      if (frame.payload.kind === "result") {
        const usage = events.find((e) => e.kind === "usageUpdated");
        this.reported = {
          cost: frame.payload.total_cost_usd ?? null,
          counters: usage?.kind === "usageUpdated" ? usage.counters : null,
        };
        const ending = events.findIndex((e) => e.kind === "roundEnded");
        const context = ending < 0 ? null : await this.contextUsage();
        if (context)
          events = [
            ...events.slice(0, ending).filter((e) => e.kind !== "contextUpdated"),
            context,
            ...events.slice(ending),
          ];
      }
      this.state = next.state;
      this.publish(frame.source, events);
      if (this.state.ended) this.approvals.close();
    } catch {
      this.lose({ kind: "protocolError", message: "Invalid Claude SDK session evidence" });
    }
  }
  start() {
    this.reader ??= this.read();
  }
  private async read() {
    void within(this.connection.initializationResult(), 10000).then(
      (info) => {
        this.offered = info.models;
        this.account = claudeSignIn(info.account) === "yes" ? claudeAccountKey(info.account) : null;
      },
      () => this.lose({ kind: "transportError", message: "Claude SDK initialization failed" }),
    );
    try {
      for await (const raw of this.connection) {
        const observedAt = Date.now();
        if (this.closed || this.failure) break;
        if (this.handed) await this.enqueue(raw, observedAt);
        else this.early.push({ raw, observedAt });
      }
    } catch {}
    await this.chain;
    const code = this.child?.exitCode ?? null,
      signal = this.child?.signalCode ?? null;
    this.lose(
      code !== null || signal !== null
        ? { kind: "unexpectedExit", code, signal }
        : { kind: "transportError", message: "Claude SDK stream closed" },
    );
  }
  async *events(after: string | null) {
    const at = after === null ? -1 : this.records.findIndex((e) => e.eventId === after);
    if (after !== null && at < 0) throw Error("Unknown Claude event cursor");
    this.start();
    let i = at + 1;
    while (true) {
      const e = this.records[i];
      if (e) {
        ++i;
        yield e;
        continue;
      }
      if (this.closed || this.failure || this.state?.ended) return;
      await this.notice.promise;
    }
  }
  private get busy() {
    return (!!this.state && !this.state.ended) || !!this.compacting || !!this.clearing;
  }
  async deliver(command: Input) {
    if (this.delivery) {
      if (command.deliveryId !== this.delivery.deliveryId) return rejected("invalidState");
      if (!Bun.deepEquals(command, this.delivery)) return rejected("idConflict");
      return this.delivered
        ? ok({ kind: "written" as const, deliveryId: command.deliveryId })
        : rejected("unsafeToRetry");
    }
    if (this.failure || this.closed || command.attemptId !== this.attemptId || this.clearing)
      return rejected("invalidState");
    if (!inputUUID(command.input.id)) return rejected("unsupported");
    const body = await content(command.input.text, command.input.attachments, command.carriers);
    if (body === null) return rejected("invalidState", "Attachment bytes are unavailable");
    if (this.delivery || this.failure || this.closed) return rejected("invalidState");
    this.delivery = structuredClone(command);
    const turn: ClaudeTurnState = {
      sessionId: this.binding.nativeSessionId,
      attemptId: this.attemptId,
      deliveryId: command.deliveryId,
      input: { ...nativeInputIds(command.input.id), text: command.input.text },
      received: false,
      answered: false,
      ended: false,
      blocks: new Map(),
      tools: new Map(),
      tasks: emptyClaudeTasks,
      fresh: !this.resumed,
    };
    const pickup = this.write(command.input.id, body);
    this.state = turn;
    const written = await pickup;
    if (written === "refused") return rejected("operationRejected");
    if (written === "late") {
      this.lose({ kind: "transportError", message: "Claude SDK did not pick up the input" });
      return rejected("unsafeToRetry");
    }
    this.delivered = true;
    return ok({ kind: "written" as const, deliveryId: command.deliveryId });
  }
  async stop(command: Stop) {
    if (
      this.closed ||
      this.failure ||
      !this.state?.answered ||
      this.state.ended ||
      this.attemptId !== command.attemptId
    )
      return rejected("invalidState");
    if (this.interruptIntent) return rejected("unsafeToRetry");
    this.interruptIntent = command;
    try {
      await within(this.connection.interrupt(), 10000);
      return ok({ kind: "written" as const, deliveryId: command.deliveryId });
    } catch {
      return rejected("unsafeToRetry");
    }
  }
  async stopChild(command: StopChild) {
    const turn = this.state,
      { childId, run } = command.request;
    if (this.closed || this.failure || !turn || turn.ended) return rejected("invalidState");
    if (!turn.tasks.registered.has(childId)) return rejected("notFound");
    const live = runningClaudeWorkflow(turn.tasks, childId);
    if (live === null || (run !== undefined && run !== live))
      return rejected("invalidState", "Workflow run is not running");
    const key = JSON.stringify([childId, live]),
      sent = this.namedStops.get(key);
    if (sent !== undefined)
      return sent === command.deliveryId
        ? ok({ kind: "written" as const, deliveryId: sent })
        : rejected("unsafeToRetry");
    this.namedStops.set(key, command.deliveryId);
    try {
      await within(this.connection.stopTask(childId), namedStopDeliveryMs);
      return ok({ kind: "written" as const, deliveryId: command.deliveryId });
    } catch (error) {
      return error instanceof Error && error.message === deadline
        ? rejected("unsafeToRetry")
        : rejected("operationRejected", "Claude refused the task stop");
    }
  }
  private async context(action: "compact" | "clear", write: ContextWrite, text: string) {
    const slot = action === "compact" ? "compacting" : "clearing";
    const prior = this[slot];
    if (prior) {
      if (prior.deliveryId !== write.deliveryId)
        return rejected("invalidState", "A manual " + action + " is already pending");
      if (prior.threadId !== write.threadId || prior.instructions !== write.instructions)
        return rejected("idConflict");
    } else {
      this[slot] = write;
      const written = await this.write(
        write.input,
        text,
        action === "compact" ? "later" : undefined,
      );
      if (written === "refused") {
        this[slot] = null;
        return rejected("operationRejected");
      }
      if (written === "late") return rejected("unsafeToRetry");
    }
    const accepted = { kind: "accepted" as const, acceptedAt: (prior ?? write).acceptedAt };
    return ok({
      kind: "contextOperation" as const,
      result: this.observation(action, prior ?? write, accepted),
    });
  }
  async compact(command: Compact) {
    const { instructions, threadId } = command.request;
    if (this.closed || this.failure || this.clearing || !threadId) return rejected("invalidState");
    if (instructions !== null && /[\r\n]/.test(instructions))
      return rejected("unsupported", "Compact instructions must fit on one line");
    return this.context(
      "compact",
      {
        deliveryId: command.deliveryId,
        threadId,
        instructions,
        input: crypto.randomUUID(),
        acceptedAt: Date.now(),
        uncertain: false,
      },
      instructions ? "/compact " + instructions : "/compact",
    );
  }
  async clear(command: Native) {
    if (this.closed || this.failure || !command.threadId) return rejected("invalidState");
    if ((this.state && !this.state.ended) || this.compacting)
      return rejected("invalidState", "Session has active work");
    return this.context(
      "clear",
      {
        deliveryId: command.deliveryId,
        threadId: command.threadId,
        instructions: null,
        input: crypto.randomUUID(),
        acceptedAt: Date.now(),
        uncertain: false,
      },
      "/clear",
    );
  }
  private get history() {
    return {
      directory: realpathSync.native(this.setup.workingDirectory),
      session: this.binding.nativeSessionId,
    };
  }
  async fork(command: Native) {
    if (this.closed || this.failure || !command.target) return rejected("invalidState");
    if (this.busy) return rejected("invalidState", "Session has active work");
    const reply = await claudeHistoryAct(this.setup.environment, {
      action: "fork",
      ...this.history,
      root: command.target,
    });
    const forked = v.safeParse(NativeSessionIdSchema, reply?.kind === "fork" && reply.sessionId);
    if (
      reply?.kind !== "fork" ||
      !reply.verified ||
      !forked.success ||
      forked.output === this.binding.nativeSessionId
    )
      return rejected("operationRejected", "Claude fork boundary could not be verified");
    this.publish("fork/" + command.deliveryId, [
      {
        kind: "nativeActionCompleted",
        deliveryId: command.deliveryId,
        action: "fork",
        result: "completed",
        nativeRootTurnId: command.target,
      },
    ]);
    return ok({ kind: "nativeBinding" as const, nativeSessionId: forked.output });
  }
  private async truncate(boundary: string) {
    const controller = new AbortController(),
      end = Promise.withResolvers<void>();
    const before = new Set(this.childClosures);
    const idle: AsyncIterable<SDKUserMessage> = {
      [Symbol.asyncIterator]: () => ({
        async next() {
          await end.promise;
          return { done: true, value: undefined };
        },
      }),
    };
    const resumed = query({
      prompt: idle,
      options: this.options({ resumeSessionAt: boundary, abortController: controller }, false),
    });
    try {
      await within(resumed.initializationResult(), 10000);
      return true;
    } catch {
      return false;
    } finally {
      end.resolve();
      resumed.close();
      const own = [...this.childClosures].filter((closed) => !before.has(closed));
      await within(Promise.all(own), 2000).catch(async () => {
        controller.abort();
        await within(Promise.all(own), 2000).catch(() => {});
      });
    }
  }
  async rewind(command: Rewind) {
    if (this.closed || this.failure) return rejected("invalidState");
    if (this.busy) return rejected("invalidState", "Session has active work");
    const request = {
      action: "boundary" as const,
      ...this.history,
      roots: [...command.roots],
      keep: command.keep,
    };
    const dropped = Math.max(0, command.roots.length - command.keep);
    const read = async () => {
      const reply = await claudeHistoryAct(this.setup.environment, request);
      return reply?.kind === "boundary" ? reply : null;
    };
    const done = (outcome: "succeeded" | "failed" | "unknown") =>
      ok({ kind: "rewind" as const, outcome });
    const before = await read();
    if (!before) return done("unknown");
    if (before.kept && before.remaining === 0) return done("succeeded");
    if (command.inspectOnly) return done(before.remaining === dropped ? "failed" : "unknown");
    if (!this.resumed || !before.kept || before.boundary === null || before.remaining !== dropped)
      return done("failed");
    const started = await this.truncate(before.boundary);
    const after = await read();
    if (after?.kept && after.remaining === 0) return done("succeeded");
    return done(started ? "unknown" : "failed");
  }
  async rewindFiles(userMessageId: string, dryRun = false) {
    if (this.closed || this.failure) return null;
    try {
      return await within(this.connection.rewindFiles(userMessageId, { dryRun }), 10000);
    } catch {
      return null;
    }
  }
  async provideTools(command: Tools) {
    if (this.closed || this.failure) return rejected("invalidState");
    const bridge = claudeToolBridge(command.request.tools);
    if (!bridge) return rejected("invalidState", "Invalid tool configuration");
    this.start();
    this.tools?.close();
    this.tools = bridge;
    try {
      const result = await within(
        this.connection.setMcpServers({ [claudeToolServer]: bridge.server }),
        10000,
      );
      if (result.errors[claudeToolServer] !== undefined)
        return rejected("operationRejected", "Claude could not connect the tool server");
      return ok({ kind: "service" as const, result: { added: result.added } });
    } catch {
      return rejected("unsafeToRetry");
    }
  }
  async steer(command: Steer) {
    const turn = this.state,
      id = command.input.id;
    if (
      this.closed ||
      this.failure ||
      !turn?.answered ||
      turn.ended ||
      command.attemptId !== this.attemptId
    )
      return rejected("invalidState");
    if (command.mode === "restartCurrent")
      return rejected(
        "unsupported",
        "An interrupting message cannot promise that the round restarts",
      );
    const sent = this.steered.get(id);
    if (sent !== undefined)
      return sent === command.deliveryId
        ? ok({ kind: "written" as const, deliveryId: sent })
        : rejected("idConflict");
    if (!inputUUID(id)) return rejected("unsupported");
    const body = await content(command.input.text, command.input.attachments, command.carriers);
    if (body === null) return rejected("invalidState", "Attachment bytes are unavailable");
    if (!this.state || this.state.ended || this.steered.has(id)) return rejected("invalidState");
    this.steered.set(id, command.deliveryId);
    this.state = { ...this.state, steers: new Map(this.state.steers).set(id, id) };
    const written = await this.write(id, body, command.mode === "insertCurrent" ? "next" : "later");
    if (written === "refused") return rejected("operationRejected");
    if (written === "late") return rejected("unsafeToRetry");
    return ok({ kind: "written" as const, deliveryId: command.deliveryId });
  }
  private selectMode(mode: string) {
    const permission = v.safeParse(InstancePermissionSchema, {
      ceiling: this.setup.permission.ceiling,
      selected: mode,
    });
    if (permission.success) this.setup = { ...this.setup, permission: permission.output };
  }
  async setPermission(command: SetPermission) {
    if (this.closed || this.failure) return rejected("invalidState");
    const selected = modes.find((mode) => mode === command.selected);
    if (!selected) return rejected("unsupported");
    if (modes.indexOf(selected) > modes.indexOf(this.setup.permission.ceiling))
      return rejected("operationRejected", "The mode is above this instance's ceiling");
    this.start();
    try {
      const reply = await within(this.connection.setPermissionMode(sdkMode[selected]), 10000);
      const actual = modes.find((mode) => sdkMode[mode] === reply?.mode);
      if (actual) this.selectMode(actual);
      this.publish("permission/" + command.deliveryId, [
        {
          kind: "permissionApplied",
          attemptId: this.attemptId,
          mode: actual ?? selected,
          enforcement: "native",
          effectiveAt: actual ? "nextTool" : "unknown",
          toolId: null,
        },
      ]);
      if (actual && actual !== selected)
        return rejected("operationRejected", "Claude kept the " + actual + " mode");
      return ok({ kind: "written" as const, deliveryId: command.deliveryId });
    } catch {
      return rejected("unsafeToRetry");
    }
  }
  private async catalog() {
    this.start();
    return (await within(this.connection.initializationResult(), 10000)).models;
  }
  async changeModel(command: ChangeModel) {
    const { model } = command.request;
    if (this.closed || this.failure) return rejected("invalidState");
    if (Object.keys(model.options).length) return rejected("unsupported");
    try {
      if (!(await this.catalog()).some((listed) => listed.value === model.id))
        return rejected("unsupported", "This account does not list the model");
      await within(this.connection.setModel(model.id), 10000);
      this.setup = { ...this.setup, model };
      return ok({ kind: "service" as const, result: { model, effectiveAt: "nextTurn" } });
    } catch {
      return rejected("unsafeToRetry");
    }
  }
  async setModelOptions(command: ModelOptions) {
    const { options } = command.request,
      level = options.effort;
    if (this.closed || this.failure) return rejected("invalidState");
    if (Object.keys(options).length !== 1 || typeof level !== "string")
      return rejected("unsupported", "Only the effort level can be set");
    try {
      const listed = (await this.catalog()).find((m) => m.value === this.setup.model.id);
      const effort = listed?.supportedEffortLevels?.find((offered) => offered === level);
      if (!effort) return rejected("unsupported", "The model does not offer this effort level");
      await within(this.connection.applyFlagSettings({ effortLevel: effort }), 10000);
      return ok({ kind: "service" as const, result: { options, effectiveAt: "nextTurn" } });
    } catch {
      return rejected("unsafeToRetry");
    }
  }
  usage(scope: "round" | "session") {
    return ok({
      kind: "service" as const,
      result: {
        scope,
        nativeSessionId: this.binding.nativeSessionId,
        counters: this.reported.counters,
      },
    });
  }
  cost(scope: "round" | "session") {
    const amount = this.reported.cost;
    return ok({
      kind: "service" as const,
      result: {
        scope,
        nativeSessionId: this.binding.nativeSessionId,
        amounts:
          amount === null ? [] : [{ amount, currency: "USD", priceSource: "providerEstimated" }],
      },
    });
  }
  resolveTool(r: Parameters<ClaudeApprovals["resolveTool"]>[0]) {
    return this.approvals.resolveTool(r);
  }
  close() {
    this.closing ??= this.shutdown();
    return this.closing;
  }
  private async shutdown() {
    this.closed = true;
    this.gone.resolve();
    clearTimeout(this.initTimer);
    this.approvals.close();
    this.tools?.close();
    this.policyReady.resolve(false);
    this.wakeInput();
    for (const waiting of this.outbox.splice(0)) waiting.picked.resolve(false);
    this.notice.resolve();
    this.connection.close();
    if (this.childClosures.size) {
      try {
        await within(Promise.all(this.childClosures), 2000);
      } catch {
        for (const child of this.children)
          if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
        await within(Promise.all(this.childClosures), 2000);
      }
    }
    this.controller.abort();
    await this.reader;
  }
}

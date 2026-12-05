import * as v from "valibot";
import {
  bindExecutorAdapter,
  type AdapterCallResult,
  type AdapterCommand,
  type AdapterEventPayload,
  type CapabilityDeclaration,
  type ExecutorFamily,
  type FamilyProbe,
  type InvocationResult,
  type ProviderAdapter,
} from "@kraka/environment";
import {
  NativeItemIdSchema,
  NativeRequestIdSchema,
  NativeRootTurnIdSchema,
  NativeSessionIdSchema,
  type AttemptId,
  type NativeRequestId,
  type NativeRootTurnId,
  type NativeSessionId,
  type TodoReplyContent,
} from "@kraka/protocol";
import { declaration } from "../src/adapter";
import type { ReplayScript, ScriptStep, ScriptTurn } from "../src/script";

type Reply = TodoReplyContent | null;
type Pending = { requestId: NativeRequestId; resolve: (reply: Reply) => void };
type Handle = {
  readonly script: ReplayScript;
  readonly session: NativeSessionId;
  readonly events: AdapterEventPayload[];
  wake: ReturnType<typeof Promise.withResolvers<void>>;
  closed: boolean;
  run: Run | null;
};
type Run = {
  readonly attempt: AttemptId;
  readonly root: NativeRootTurnId;
  ended: boolean;
  pending: Pending | null;
  interrupt: ReturnType<typeof Promise.withResolvers<void>>;
};

const item = (value: string) => v.parse(NativeItemIdSchema, value);
const rejected = (
  reason: "unsupported" | "invalidState" | "alreadyClosed" | "operationRejected" | "unsafeToRetry",
  message: string | null = null,
) => ({ kind: "rejected", reason, message }) as const;

export function scriptDeclaration(at: number): CapabilityDeclaration<"replay"> {
  const base = declaration(at, false);
  return {
    ...base,
    matrix: {
      ...base.matrix,
      answerApprovalChoices: { kind: "native" },
      stopRound: { kind: "native" },
    },
    permission: { ...base.permission, modes: ["ask", "edits", "open"] },
    endReasons: ["completed", "stopped"],
    childWork: "nativeTask",
  };
}

export function createReplayScriptFamily(
  scripts: readonly ReplayScript[],
  options: { paceMs?: number; now?: () => number } = {},
) {
  const first = scripts[0];
  if (!first) throw Error("Expected at least one replay script");
  const byModel = new Map(scripts.map((script) => [script.header.model.id, script]));
  if (byModel.size !== scripts.length) throw Error("Two replay scripts share a model");
  const now = options.now ?? Date.now;
  const pace = options.paceMs ?? 25;
  const cursors = new Map<NativeSessionId, number>();
  const holds = new Set<() => void>();
  const lost = new Set<string>();

  function push(handle: Handle, run: Run, payload: AdapterEventPayload) {
    if (run.ended || handle.closed) return false;
    if (payload.kind === "roundEnded") run.ended = true;
    handle.events.push(payload);
    handle.wake.resolve();
    return true;
  }
  function ended(run: Run, reason: "completed" | "stopped"): AdapterEventPayload {
    const at = now();
    return {
      kind: "roundEnded",
      attemptId: run.attempt,
      nativeRootTurnId: run.root,
      endedAt: at,
      endTimeEvidence: {
        source: "environmentObserved",
        executorEndedAt: null,
        environmentObservedAt: at,
      },
      outcome: { reason, nativeReason: reason === "stopped" ? "interrupted" : null },
    };
  }
  async function pause(run: Run, ms: number) {
    if (ms <= 0 || run.ended) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, ms);
      }),
      run.interrupt.promise,
    ]);
    clearTimeout(timer);
  }
  async function ask(
    handle: Handle,
    run: Run,
    requestId: NativeRequestId,
    open: AdapterEventPayload,
  ) {
    const answered = Promise.withResolvers<Reply>();
    run.pending = { requestId, resolve: answered.resolve };
    if (!push(handle, run, open)) return null;
    const reply = await Promise.race([answered.promise, run.interrupt.promise.then(() => null)]);
    run.pending = null;
    return reply;
  }
  async function step(handle: Handle, run: Run, s: ScriptStep): Promise<"allow" | "deny" | null> {
    const attemptId = run.attempt;
    const emit = (payload: AdapterEventPayload) => push(handle, run, payload);
    switch (s.kind) {
      case "turn":
        return null;
      case "text":
      case "reasoning": {
        const role = s.kind === "text" ? "assistant" : "reasoning";
        const itemId = item(s.id);
        for (const text of s.deltas) {
          emit({ kind: "contentDelta", attemptId, itemId, role, text, finalText: null });
          await pause(run, pace);
        }
        emit({
          kind: "contentDelta",
          attemptId,
          itemId,
          role,
          text: "",
          finalText: s.deltas.join(""),
        });
        return null;
      }
      case "command": {
        const callId = item(s.id);
        const tool = { name: "command", hint: "command" } as const;
        const started = now();
        emit({
          kind: "toolActivity",
          attemptId,
          callId,
          relationship: { kind: "root", nativeRootTurnId: run.root },
          tool,
          phase: "started",
          input: { command: s.command, ...(s.cwd ? { cwd: s.cwd } : {}) },
          output: null,
        });
        for (const text of s.output) {
          await pause(run, pace);
          emit({
            kind: "toolActivity",
            attemptId,
            callId,
            relationship: { kind: "root", nativeRootTurnId: run.root },
            tool,
            phase: "progress",
            input: null,
            output: { text },
          });
        }
        emit({
          kind: "toolActivity",
          attemptId,
          callId,
          relationship: { kind: "root", nativeRootTurnId: run.root },
          tool,
          phase: "ended",
          input: null,
          output: {
            text: s.output.join(""),
            exitCode: s.exitCode,
            status: s.exitCode === 0 ? "completed" : "failed",
          },
          facts: { durationMs: s.durationMs ?? Math.max(0, now() - started) },
        });
        return null;
      }
      case "edit": {
        const callId = item(s.id);
        const tool = { name: "apply_patch", hint: "edit" } as const;
        const paths = s.changes.map((change) => change.path);
        emit({
          kind: "toolActivity",
          attemptId,
          callId,
          relationship: { kind: "root", nativeRootTurnId: run.root },
          tool,
          phase: "started",
          input: { paths },
          output: null,
        });
        await pause(run, pace);
        for (const change of s.changes)
          emit({ kind: "fileChanged", itemId: callId, attemptId, ...change });
        emit({
          kind: "toolActivity",
          attemptId,
          callId,
          relationship: { kind: "root", nativeRootTurnId: run.root },
          tool,
          phase: "ended",
          input: { paths },
          output: { text: null, status: "completed" },
          changes: s.changes,
        });
        return null;
      }
      case "approval": {
        const requestId = v.parse(NativeRequestIdSchema, `${run.root}:${s.id}`);
        const reply = await ask(handle, run, requestId, {
          kind: "requestOpened",
          attemptId,
          requestId,
          recovery: "liveOnly",
          nativeNode: item(s.id),
          body: {
            kind: "approval",
            tool: s.tool,
            detail: {
              title: null,
              command: s.command,
              cwd: null,
              paths: s.paths,
              reason: s.reason,
            },
            choices: [
              { key: "allow", scope: "once", allowsEdit: false },
              { key: "deny", scope: "once", allowsEdit: false },
            ],
          },
          approval: {
            permission: s.tool === "command" ? "term.input" : "workspace.change",
            choices: [
              { kind: "approval", choiceKey: "allow", decision: "allow", scope: "once" },
              { kind: "approval", choiceKey: "deny", decision: "deny", scope: "once" },
            ],
          },
        });
        if (!reply) return null;
        return reply.kind === "approval" && reply.decision !== "deny" ? "allow" : "deny";
      }
      case "question": {
        const requestId = v.parse(NativeRequestIdSchema, `${run.root}:${s.id}`);
        await ask(handle, run, requestId, {
          kind: "requestOpened",
          attemptId,
          requestId,
          recovery: "liveOnly",
          body: { kind: "question", questions: s.questions },
        });
        return null;
      }
      case "task": {
        const callId = item(s.id);
        const childId = v.parse(NativeRootTurnIdSchema, `${run.root}:${s.id}`);
        const tool = { name: "task", hint: "agent" } as const;
        const child = (state: "started" | "completed") =>
          emit({
            kind: "childChanged",
            attemptId,
            childId,
            parentId: run.root,
            origin: "nativeTask",
            state,
            run: null,
          });
        emit({
          kind: "toolActivity",
          attemptId,
          callId,
          relationship: { kind: "root", nativeRootTurnId: run.root },
          tool,
          phase: "started",
          input: { description: s.description },
          output: null,
        });
        child("started");
        await pause(run, pace);
        child("completed");
        emit({
          kind: "toolActivity",
          attemptId,
          callId,
          relationship: { kind: "root", nativeRootTurnId: run.root },
          tool,
          phase: "ended",
          input: null,
          output: { text: s.deltas.join(""), status: "completed" },
        });
        return null;
      }
      case "usage": {
        const scope = s.scope ?? "round";
        const counters = {
          uncachedInput: s.counters.uncachedInput,
          cacheRead: s.counters.cacheRead ?? 0,
          cacheWrite: s.counters.cacheWrite ?? 0,
          output: s.counters.output,
          reasoning: s.counters.reasoning ?? null,
        };
        emit({
          kind: "usageUpdated",
          attemptId,
          scope,
          sourceId: scope === "session" ? handle.session : run.root,
          model: handle.script.header.model.id,
          counters: {
            ...counters,
            total:
              counters.uncachedInput + counters.cacheRead + counters.cacheWrite + counters.output,
          },
          cost: s.cost ?? null,
          currency: s.cost === undefined ? null : (s.currency ?? "USD"),
          priceSource: s.cost === undefined ? "unknown" : "reported",
        });
        return null;
      }
      case "context":
        emit({
          kind: "contextUpdated",
          attemptId,
          usedTokens: s.usedTokens,
          ...(s.windowTokens === undefined ? {} : { windowTokens: s.windowTokens }),
          ...(s.autoCompactAt === undefined ? {} : { autoCompactAt: s.autoCompactAt }),
        });
        return null;
      case "wait":
        await pause(run, s.ms);
        return null;
      case "hold": {
        const released = Promise.withResolvers<void>();
        holds.add(released.resolve);
        await Promise.race([released.promise, run.interrupt.promise]);
        holds.delete(released.resolve);
        return null;
      }
    }
  }
  async function play(handle: Handle, run: Run, turn: ScriptTurn) {
    push(handle, run, {
      kind: "roundStarted",
      attemptId: run.attempt,
      nativeRootTurnId: run.root,
      at: now(),
    });
    let decision: "allow" | "deny" | null = null;
    for (const s of turn.steps) {
      if (run.ended || handle.closed) return;
      if ("when" in s && s.when && s.when !== decision) continue;
      const outcome = await step(handle, run, s);
      if (s.kind === "approval" && outcome) decision = outcome;
    }
    push(handle, run, ended(run, "completed"));
  }

  async function invoke(
    handle: Handle,
    command: AdapterCommand,
  ): Promise<AdapterCallResult<InvocationResult>> {
    if (handle.closed) return rejected("alreadyClosed");
    if (command.kind === "deliverInput") {
      if (handle.run && !handle.run.ended)
        return rejected("invalidState", "A replay turn is running");
      const index = cursors.get(handle.session) ?? 0;
      const turn = handle.script.turns[index];
      if (!turn)
        return rejected(
          "operationRejected",
          `The replay recording ${handle.script.header.scenario} has no turn left`,
        );
      const delivery = `${handle.session}:${index}`;
      if (turn.lost && !lost.has(delivery)) {
        lost.add(delivery);
        return rejected("unsafeToRetry", "The replay lost this delivery");
      }
      cursors.set(handle.session, index + 1);
      const run: Run = {
        attempt: command.attemptId,
        root: v.parse(NativeRootTurnIdSchema, `${handle.session}:${index + 1}`),
        ended: false,
        pending: null,
        interrupt: Promise.withResolvers<void>(),
      };
      handle.run = run;
      void play(handle, run, turn).catch(() => push(handle, run, ended(run, "stopped")));
      return { kind: "ok", value: { kind: "written", deliveryId: command.deliveryId } };
    }
    const run = handle.run;
    if (command.kind === "stop") {
      if (!run || run.ended || run.attempt !== command.attemptId) return rejected("invalidState");
      run.interrupt.resolve();
      push(handle, run, ended(run, "stopped"));
      return { kind: "ok", value: { kind: "written", deliveryId: command.deliveryId } };
    }
    if (command.kind === "deliverAnswer") {
      const pending = run?.pending;
      if (!run || !pending || pending.requestId !== command.requestId)
        return rejected("invalidState");
      push(handle, run, {
        kind: "deliveryReceived",
        attemptId: command.attemptId,
        deliveryId: command.deliveryId,
        receipt: { kind: "answer", requestId: command.requestId, sessionId: handle.session },
      });
      pending.resolve(command.reply ?? null);
      return { kind: "ok", value: { kind: "written", deliveryId: command.deliveryId } };
    }
    return rejected("unsupported");
  }

  const family: ExecutorFamily = {
    family: "replay",
    traits: {
      sessionPolicy: "reported",
      storedText: "final",
      failureText: "nativeReason",
      publishesPermissionChange: false,
    },
    supports: (reg) =>
      reg.driver.executable === null && reg.driver.endpoint === null && reg.credential === null,
    async probe(reg) {
      const at = now();
      const caps = scriptDeclaration(at);
      const probe: FamilyProbe = {
        declaration: caps,
        bindingContext: reg.instanceId,
        retryAt: at + 600000,
        binaryVersion: null,
        versionAdvisory: null,
        compatibilityAdvisory: null,
        models: {
          checkedAt: at,
          models: scripts.map((script) => ({
            id: script.header.model.id,
            slug: script.header.model.id,
            displayName: script.header.model.displayName,
            isDefault: script === first,
            options: {},
            ...(script.header.model.contextWindowTokens === undefined
              ? {}
              : { contextWindowTokens: script.header.model.contextWindowTokens }),
          })),
        },
        selectModel(model) {
          if (!model) return { id: first.header.model.id, options: {} };
          return byModel.has(model.id) && !Object.keys(model.options).length ? model : null;
        },
        refresh: async () => probe,
        driver(epoch) {
          const instance = { family: "replay" as const, instanceId: reg.instanceId };
          const adapter: ProviderAdapter<"replay", Handle> = {
            async capabilities() {
              return { kind: "ok", value: caps };
            },
            async open({ resume, setup }) {
              const script = byModel.get(setup.model.id);
              if (!script) return rejected("unsupported", "No replay recording for this model");
              const session = resume ?? v.parse(NativeSessionIdSchema, crypto.randomUUID());
              const handle: Handle = {
                script,
                session,
                events: [],
                wake: Promise.withResolvers<void>(),
                closed: false,
                run: null,
              };
              return {
                kind: "ok",
                value: { ...instance, epoch: epoch + 1, nativeSessionId: session, handle },
              };
            },
            invoke: ((target: { handle?: Handle }, _permit: unknown, command: AdapterCommand) =>
              target.handle
                ? invoke(target.handle, command)
                : Promise.resolve(rejected("unsupported"))) as ProviderAdapter<
              "replay",
              Handle
            >["invoke"],
            async *events(session) {
              const h = session.handle;
              let n = 0;
              while (!h.closed) {
                const payload = h.events.shift();
                if (payload)
                  yield {
                    ...instance,
                    sessionId: h.session,
                    epoch: session.epoch,
                    eventId: String(++n),
                    payload,
                  };
                else {
                  h.wake = Promise.withResolvers<void>();
                  await h.wake.promise;
                }
              }
            },
            async close(session) {
              const h = session.handle;
              if (h.closed) return rejected("alreadyClosed");
              h.closed = true;
              h.run?.interrupt.resolve();
              h.wake.resolve();
              return { kind: "ok", value: undefined };
            },
          };
          return bindExecutorAdapter(instance, adapter, (handle, setup) => ({
            update(p, ids) {
              if (p.kind !== "roundStarted") return null;
              return {
                kind: "round.started",
                ...ids,
                nativeSessionId: handle.session,
                nativeRootTurnId: p.nativeRootTurnId,
                startedAt: p.at,
                selectedMode: setup.permission.selected,
                effectiveMode: setup.permission.selected,
                supportedModes: ["ask", "edits", "open"],
                enforcement: "adapter",
              };
            },
          }));
        },
      };
      return probe;
    },
  };
  return {
    family,
    release() {
      const waiting = [...holds];
      holds.clear();
      for (const resolve of waiting) resolve();
      return waiting.length;
    },
  };
}

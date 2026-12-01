import * as v from "valibot";
import { codexFamily } from "@kraka/adapter-codex";
import { createReplayAdapter } from "@kraka/adapter-replay";
import {
  ExecutorInstanceIdSchema,
  NativeItemIdSchema,
  NativeRootTurnIdSchema,
  NativeSessionIdSchema,
  type AttemptId,
} from "@kraka/protocol";
import {
  bindExecutorAdapter,
  type ActionPermit,
  type AdapterCallResult,
  type AdapterCapability,
  type AdapterCommand,
  type AdapterEventEnvelope,
  type AdapterInstance,
  type AdapterSession,
  type ExecutorFamily,
  type FamilyProbe,
  type InstanceServiceCommand,
  type InstanceServiceResult,
  type InvocationResult,
  type ProviderAdapter,
  type SessionInvocationResult,
} from "@kraka/environment";

const step = v.variant("kind", [
  v.object({ kind: v.literal("started"), at: v.number() }),
  v.object({ kind: v.literal("background"), itemId: v.string() }),
  v.object({
    kind: v.literal("ended"),
    outcome: v.picklist(["completed", "failed"]),
    at: v.number(),
  }),
]);
type Handle = {
  attemptId: AttemptId;
  events: AdapterEventEnvelope<"codex">["payload"][];
  wake: ReturnType<typeof Promise.withResolvers<void>>;
  closed: AbortController;
  following: Promise<void> | null;
};
type Session = AdapterSession<"codex", Handle>;
export const taskPeerVariable = "KRAKA_TASK_PEER";
export const taskPeerModel = { id: "task-peer-model", options: {} };
/**
 * A stand-in family whose roots run in the test's own peer process. The peer decides when a root
 * starts, shows a background item and ends, so a case can hold a thread busy for as long as it needs.
 */
export const taskPeerFamily: ExecutorFamily = {
  family: "codex",
  // Stands in for Codex, so it is treated as Codex is.
  traits: codexFamily.traits,
  supports: () => true,
  async probe(reg, _cwd, env) {
    const origin = env[taskPeerVariable];
    if (!origin) throw Error("Missing task peer origin");
    const base = await createReplayAdapter().capabilities({
      family: "replay",
      instanceId: v.parse(ExecutorInstanceIdSchema, "replay"),
    });
    if (base.kind !== "ok") throw Error("No base capability declaration");
    const instance = { family: "codex" as const, instanceId: reg.instanceId };
    const declaration = { ...base.value, family: instance.family };
    const push = (handle: Handle, payload: Handle["events"][number]) => {
      handle.events.push(payload);
      handle.wake.resolve();
    };
    /** Follows the peer's steps for one root until it ends or the session closes. */
    async function follow(handle: Handle, deliveryId: string, root: string) {
      const nativeRootTurnId = v.parse(NativeRootTurnIdSchema, root);
      for (let after = 0; ; after++) {
        const reply = await fetch(
          `${origin}/next?delivery=${encodeURIComponent(deliveryId)}&after=${after}`,
          { signal: handle.closed.signal },
        );
        if (!reply.ok) throw Error("Task peer refused " + reply.status);
        const next = v.parse(step, await reply.json());
        const { attemptId } = handle;
        if (next.kind === "started")
          push(handle, { kind: "roundStarted", attemptId, nativeRootTurnId, at: next.at });
        else if (next.kind === "background")
          push(handle, {
            kind: "toolActivity",
            attemptId,
            callId: v.parse(NativeItemIdSchema, next.itemId),
            phase: "started",
            input: { command: "watch the build", cwd: "." },
            output: null,
          });
        else {
          push(handle, {
            kind: "roundEnded",
            attemptId,
            nativeRootTurnId,
            endedAt: next.at,
            endTimeEvidence: {
              source: "executorReported",
              executorEndedAt: next.at,
              environmentObservedAt: Date.now(),
            },
            outcome:
              next.outcome === "completed"
                ? { reason: "completed", nativeReason: null }
                : {
                    reason: "failed",
                    failure: { kind: "operationRejected", message: "The peer failed this root" },
                    nativeReason: "peer-failed",
                  },
          });
          return;
        }
      }
    }
    function driver(epoch: number) {
      async function invoke<C extends InstanceServiceCommand>(
        i: AdapterInstance<"codex">,
        p: ActionPermit<"codex", C["capability"]>,
        c: C,
      ): Promise<AdapterCallResult<InstanceServiceResult<C>>>;
      async function invoke<C extends AdapterCommand>(
        s: Session,
        p: ActionPermit<"codex", C["capability"]>,
        c: C,
      ): Promise<AdapterCallResult<SessionInvocationResult<C>>>;
      async function invoke(
        target: Session | AdapterInstance<"codex">,
        _permit: ActionPermit<"codex", AdapterCapability>,
        cmd: AdapterCommand,
      ): Promise<
        AdapterCallResult<InvocationResult | InstanceServiceResult<InstanceServiceCommand>>
      > {
        const denied = (reason: "unsupported" | "invalidState") =>
          ({ kind: "rejected", reason, message: null }) as const;
        if (!("handle" in target) || cmd.kind !== "deliverInput") return denied("unsupported");
        const { handle } = target;
        if (handle.closed.signal.aborted || !target.nativeSessionId) return denied("invalidState");
        const reply = await fetch(origin + "/deliver", {
          method: "POST",
          body: JSON.stringify({
            attemptId: cmd.attemptId,
            deliveryId: cmd.deliveryId,
            messageId: cmd.input.id,
            sessionId: target.nativeSessionId,
            text: cmd.input.text,
          }),
        });
        if (!reply.ok) return denied("invalidState");
        const { root, itemId } = v.parse(
          v.object({ root: v.string(), itemId: NativeItemIdSchema }),
          await reply.json(),
        );
        push(handle, {
          kind: "deliveryReceived",
          attemptId: cmd.attemptId,
          deliveryId: cmd.deliveryId,
          receipt: { kind: "input", sessionId: target.nativeSessionId, itemId },
        });
        handle.following = follow(handle, cmd.deliveryId, root).catch(() => {});
        return { kind: "ok", value: { kind: "written", deliveryId: cmd.deliveryId } };
      }
      const adapter: ProviderAdapter<"codex", Handle> = {
        invoke,
        capabilities: async () => ({ kind: "ok", value: declaration }),
        async open({ attemptId, resume }) {
          const nativeSessionId =
            resume ?? v.parse(NativeSessionIdSchema, "task-" + crypto.randomUUID());
          const handle: Handle = {
            attemptId,
            events: [],
            wake: Promise.withResolvers<void>(),
            closed: new AbortController(),
            following: null,
          };
          return { kind: "ok", value: { ...instance, nativeSessionId, epoch: epoch + 1, handle } };
        },
        async *events(session) {
          const { handle } = session;
          if (!session.nativeSessionId) return;
          for (let offset = 0; ; ) {
            const payload = handle.events[offset];
            if (payload) {
              offset++;
              yield {
                ...instance,
                sessionId: session.nativeSessionId,
                epoch: session.epoch,
                eventId: String(offset),
                payload,
              };
              if (payload.kind === "roundEnded") return;
              continue;
            }
            if (handle.closed.signal.aborted) return;
            await handle.wake.promise;
            handle.wake = Promise.withResolvers<void>();
          }
        },
        async close(session) {
          const { handle } = session;
          if (handle.closed.signal.aborted)
            return { kind: "rejected", reason: "alreadyClosed", message: null };
          handle.closed.abort();
          handle.wake.resolve();
          await handle.following;
          return { kind: "ok", value: undefined };
        },
      };
      return bindExecutorAdapter(instance, adapter);
    }
    const discover = async (): Promise<FamilyProbe> => ({
      declaration,
      bindingContext: reg.instanceId + "-task-peer",
      retryAt: Date.now() + 300000,
      binaryVersion: "1",
      compatibilityAdvisory: null,
      versionAdvisory: null,
      models: {
        checkedAt: 1,
        models: [
          {
            id: taskPeerModel.id,
            slug: taskPeerModel.id,
            displayName: taskPeerModel.id,
            isDefault: true,
            options: {},
          },
        ],
      },
      selectModel: (selected) => selected ?? taskPeerModel,
      refresh: discover,
      driver,
    });
    return discover();
  },
};

import * as v from "valibot";
import { codexFamily } from "@kraka/adapter-codex";
import { adapterInvoke, eventQueue, replayDeclaration } from "@kraka/adapter-replay/testing";
import {
  NativeItemIdSchema,
  NativeRootTurnIdSchema,
  NativeSessionIdSchema,
  type AttemptId,
} from "@kraka/protocol";
import {
  bindExecutorAdapter,
  type AdapterEventEnvelope,
  type ExecutorFamily,
  type FamilyProbe,
  type ProviderAdapter,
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
  events: ReturnType<typeof eventQueue<AdapterEventEnvelope<"codex">["payload"]>>;
  closed: AbortController;
  following: Promise<void> | null;
};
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
    const base = await replayDeclaration();
    const instance = { family: "codex" as const, instanceId: reg.instanceId };
    const declaration = { ...base, family: instance.family };
    const push = (handle: Handle, payload: AdapterEventEnvelope<"codex">["payload"]) =>
      handle.events.push(payload);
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
      const invoke = adapterInvoke<"codex", Handle>(async (target, cmd) => {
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
      });
      const adapter: ProviderAdapter<"codex", Handle> = {
        invoke,
        capabilities: async () => ({ kind: "ok", value: declaration }),
        async open({ attemptId, resume }) {
          const nativeSessionId =
            resume ?? v.parse(NativeSessionIdSchema, "task-" + crypto.randomUUID());
          const handle: Handle = {
            attemptId,
            events: eventQueue(),
            closed: new AbortController(),
            following: null,
          };
          return { kind: "ok", value: { ...instance, nativeSessionId, epoch: epoch + 1, handle } };
        },
        async *events(session) {
          if (!session.nativeSessionId) return;
          for await (const { position, payload } of session.handle.events.read())
            yield {
              ...instance,
              sessionId: session.nativeSessionId,
              epoch: session.epoch,
              eventId: String(position),
              payload,
            };
        },
        async close(session) {
          const { handle } = session;
          if (handle.closed.signal.aborted)
            return { kind: "rejected", reason: "alreadyClosed", message: null };
          handle.closed.abort();
          handle.events.close();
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

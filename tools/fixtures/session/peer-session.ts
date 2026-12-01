import * as v from "valibot";
import type { ProviderAdapter } from "@kraka/environment";
import type { PeerCall } from "@kraka/environment/testing";
import {
  NativeRootTurnIdSchema,
  NativeSessionIdSchema,
  type AttemptId,
  type ExecutorInstanceId,
  type NativeSessionId,
} from "@kraka/protocol";

/** What a session held by a peer process keeps here: its attempt, and whether its input was delivered. */
export type PeerHandle = {
  attemptId: AttemptId;
  sent: ReturnType<typeof Promise.withResolvers<boolean>>;
};

/**
 * The session half of a stand-in Codex adapter whose conversations live in a peer process.
 * `open` asks the peer for a session with what `opening` returns. `events` subscribes at the
 * peer, waits for the session's input, and then reports one round that starts and completes;
 * a session closed before any input reports nothing.
 */
export function peerSession(
  call: PeerCall,
  instance: { instanceId: ExecutorInstanceId; family: "codex" },
  epoch: number,
  opening: (resume: NativeSessionId | null, model: string) => object,
): Pick<ProviderAdapter<"codex", PeerHandle>, "open" | "events" | "close"> {
  return {
    async open({ attemptId, resume, setup }) {
      const id = await call(instance.instanceId, opening(resume, setup.model.id));
      return {
        kind: "ok",
        value: {
          ...instance,
          nativeSessionId: v.parse(NativeSessionIdSchema, id),
          epoch: epoch + 1,
          handle: { attemptId, sent: Promise.withResolvers<boolean>() },
        },
      };
    },
    async *events(session) {
      if (!session.nativeSessionId) return;
      await call(instance.instanceId, {
        kind: "subscribe",
        nativeSessionId: session.nativeSessionId,
      });
      if (!(await session.handle.sent.promise)) return;
      const root = v.parse(NativeRootTurnIdSchema, "root-" + session.handle.attemptId),
        common = { ...instance, sessionId: session.nativeSessionId, epoch: session.epoch },
        attemptId = session.handle.attemptId;
      yield {
        ...common,
        eventId: "1",
        payload: { kind: "roundStarted", attemptId, nativeRootTurnId: root, at: 1 },
      };
      yield {
        ...common,
        eventId: "2",
        payload: {
          kind: "roundEnded",
          attemptId,
          nativeRootTurnId: root,
          endedAt: 2,
          endTimeEvidence: {
            source: "executorReported",
            executorEndedAt: 2,
            environmentObservedAt: null,
          },
          outcome: { reason: "completed", nativeReason: null },
        },
      };
    },
    async close(session) {
      session.handle.sent.resolve(false);
      return { kind: "ok", value: undefined };
    },
  };
}

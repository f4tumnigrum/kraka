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

export type PeerHandle = {
  attemptId: AttemptId;
  sent: ReturnType<typeof Promise.withResolvers<boolean>>;
};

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

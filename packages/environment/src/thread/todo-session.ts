import * as v from "valibot";
import {
  TodoRequestSchema,
  MessageSchema,
  WorkNodeIdSchema,
  type AdapterFamily,
  type Round,
  type NativeRequestId,
  type AttemptId,
} from "@kraka/protocol";
import {
  matchesAdapterEvent,
  type AdapterSession,
  type ProviderAdapter,
  type CapabilityDeclaration,
} from "../executor/adapter-contract";
import { type AdapterEventEnvelope } from "../executor/adapter-events";
import type { TodoLedger } from "./todo-ledger";

// Each callback and all of its evidence belong to this exact opened adapter handle.
export function bindTodoSession<F extends AdapterFamily, H extends object>(
  ledger: TodoLedger,
  round: Round,
  session: AdapterSession<F, H>,
  adapter: ProviderAdapter<F, H>,
  capabilities: CapabilityDeclaration<F>,
  nativeOpen?: (request: NativeRequestId) => boolean,
  /** Identity of the running external service this session is on, when requests can outlive us. */
  service?: () => string | null,
) {
  const requests = new Map<NativeRequestId, ReturnType<TodoLedger["open"]>>();
  const attempts = new Map<AttemptId, NativeRequestId>();
  return {
    event(e: AdapterEventEnvelope): boolean {
      const p = e.payload;
      if (!matchesAdapterEvent(session, e)) return false;
      if (p.kind === "requestClosed" && p.attemptId === round.attempt.attemptId) {
        requests.get(p.requestId)?.close(true);
        return true;
      }
      if (p.kind === "requestOpened") {
        if (p.attemptId !== round.attempt.attemptId) return false;
        if (requests.has(p.requestId)) return true;
        const support = capabilities.matrix.answerApprovalChoices;
        if (support.kind === "unsupported" || !session.nativeSessionId)
          throw Error("Missing native reply capability");
        const identity = service?.() ?? null;
        const native = {
          instanceId: session.instanceId,
          family: session.family,
          epoch: session.epoch,
          attemptId: p.attemptId,
          ...(identity ? { service: identity } : {}),
          ...(p.nativeNode ? { nativeNode: p.nativeNode } : {}),
          ...(nativeOpen ? { available: () => nativeOpen(p.requestId) } : {}),
          ...(p.approval ? { approval: p.approval } : {}),
          async send(
            answer: import("@kraka/protocol").TodoAnswer,
            reply: import("@kraka/protocol").TodoReplyContent | null,
          ) {
            attempts.set(answer.attemptId, p.requestId);
            const result = await adapter.invoke(
              session,
              {
                family: session.family,
                instanceId: session.instanceId,
                capability: "answerApprovalChoices",
                support,
                capabilityVersion: capabilities.version,
              },
              {
                kind: "deliverAnswer",
                capability: "answerApprovalChoices",
                deliveryId: answer.deliveryId,
                attemptId: answer.attemptId,
                requestId: p.requestId,
                answer,
                ...(reply ? { reply } : {}),
              },
            );
            if (result.kind !== "ok" || result.value.kind !== "written")
              throw Error("Answer write unconfirmed");
            return result.value.deliveryId;
          },
        };
        // A request that waited through a restart keeps its record. The service must still be the
        // one it was opened on, and must still list the same request with the same content.
        const waiting = ledger
          .held(round.id)
          .find(
            ({ todo }) =>
              todo.state.kind === "open" &&
              todo.state.route.kind === "live" &&
              todo.state.route.sessionId === session.nativeSessionId &&
              todo.state.route.requestId === p.requestId,
          );
        if (waiting) {
          const restored =
            identity && Bun.deepEquals(waiting.todo.body, p.body)
              ? ledger.rebind(waiting.todo.id, native, {
                  requestId: p.requestId,
                  service: identity,
                })
              : null;
          if (restored) requests.set(p.requestId, restored);
          else ledger.expireHeld(round.id, [waiting.todo.id]);
          return true;
        }
        const questions =
          p.recovery === "messageFallback" && p.body.kind === "question" && p.nativeNode
            ? p.body.questions.map((q) =>
                v.parse(MessageSchema, {
                  id: crypto.randomUUID(),
                  threadId: round.threadId,
                  roundId: round.id,
                  author: { kind: "executor", id: session.instanceId },
                  text: q.text,
                  references: [],
                  attachments: [],
                  version: "1",
                }),
              )
            : [];
        const [first, ...rest] = questions;
        const fallback =
          first && p.nativeNode
            ? {
                kind: "asMessage" as const,
                nodeId: v.parse(WorkNodeIdSchema, p.nativeNode),
                questions: [first.id, ...rest.map((q) => q.id)],
              }
            : p.fallback;
        const todo = v.parse(TodoRequestSchema, {
          id: crypto.randomUUID(),
          threadId: round.threadId,
          roundId: round.id,
          version: "1",
          body: p.body,
          state: {
            kind: "open",
            route: {
              kind: "live",
              subject: p.body.kind,
              sessionId: session.nativeSessionId,
              requestId: p.requestId,
              fallback:
                p.recovery === "messageFallback" && p.body.kind === "question" && fallback
                  ? fallback
                  : { kind: "expire" },
            },
          },
        });
        requests.set(p.requestId, ledger.open(todo, native, questions));
        return true;
      }
      if (p.kind !== "deliveryReceived" && p.kind !== "deliveryWritten") return false;
      if (p.kind === "deliveryReceived" && p.receipt.kind !== "answer") return false;
      const target = attempts.get(p.attemptId);
      if (!target) return p.kind === "deliveryReceived";
      const request = requests.get(target);
      const ticket = { attemptId: p.attemptId, deliveryId: p.deliveryId };
      if (p.kind === "deliveryWritten") request?.evidence({ ...ticket, kind: "written", at: p.at });
      else if (p.receipt.kind === "answer" && p.receipt.requestId === target)
        request?.evidence({
          ...ticket,
          kind: "received",
          proof: { sessionId: p.receipt.sessionId, requestId: target },
        });
      return true;
    },
    /**
     * Ends every callback of this session. When the environment itself is stopping, a request on
     * an external service that keeps running is left open for the next start.
     */
    close(stopping = false) {
      for (const request of requests.values()) if (!stopping || !request.detach()) request.close();
      requests.clear();
      attempts.clear();
    },
  };
}

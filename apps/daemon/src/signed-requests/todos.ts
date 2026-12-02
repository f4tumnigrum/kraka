import { acceptTodoReply } from "@kraka/environment";
import { sendLogicalRequest, todoRequestForProtocol } from "@kraka/protocol";
import { attachmentOffer } from "./attachments";
import { plain, type FeatureOffer, type Handler, type RouteTraits } from "./context";

export const secretOffer = {
  feature: "privateSecretSubmission",
  minor: 0,
} as const satisfies FeatureOffer;
export const answerTraits = {
  ...plain,
  needs: {
    offer: attachmentOffer,
    when: (m) => m.payload.answers.some((answer) => answer.attachments?.length),
  },
} as const satisfies RouteTraits<"todo.answer">;
export const secretTraits = {
  ...plain,
  executorChannel: "refused",
} as const satisfies RouteTraits<"todo.submitSecret">;
export const todo: Handler<
  "todo.answer" | "todo.decide" | "todo.readAnswer" | "todo.readSecretReceipt" | "todo.submitSecret"
> = (m, { host, store, principal, deviceId, peer, allows, disclosures, schedule, wake, probe }) => {
  const proceed = () => {
    const result = host.store.db
      .transaction(() =>
        acceptTodoReply({
          verifiedActor: { ...principal, deviceId },
          signedCommand: m,
          writer: store,
        }),
      )
      .immediate();
    const stream = sendLogicalRequest(
      peer,
      result.kind === "rejected" && result.failure.kind === "todoChanged"
        ? {
            ...result,
            failure: {
              ...result.failure,
              current: todoRequestForProtocol(result.failure.current, m.protocolVersion.minor),
            },
          }
        : result,
    );
    const thread =
      m.method === "todo.submitSecret" ? m.payload.target.threadId : m.payload.threadId;
    if (
      result.kind === "accepted" &&
      (result.result.kind === "todoAnswerRead" ||
        result.result.kind === "executorAnswerRead" ||
        result.result.kind === "secretReceipt")
    ) {
      const right = result.result.kind === "secretReceipt" ? "owner.decide" : "thread.view";
      disclosures.set(m.commandId, { stream, allowed: () => allows(thread, right) });
    } else if (result.kind === "rejected" && result.failure.kind === "todoChanged") {
      const required = m.method === "todo.answer" ? "thread.reply" : "owner.decide";
      const action = store.services.todos.get(result.failure.current.id)?.binding.approval
        ?.permission;
      disclosures.set(m.commandId, {
        stream,
        allowed: () =>
          allows(thread, "thread.view") &&
          allows(thread, required) &&
          (!action || allows(thread, action)),
      });
    }
    if (result.kind === "accepted" && result.result.kind === "todoAnswerStored") {
      const todo = store.services.todos.get(result.result.todoRequestId)?.todo;
      if (todo?.state.kind === "answered" && todo.state.route.kind === "message")
        schedule(todo.threadId, m.commandId);
    }
    wake();
  };
  if (m.method === "todo.answer" || m.method === "todo.decide")
    probe.beforeTodo(m.commandId, proceed);
  else proceed();
};

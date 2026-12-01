import { readWorkspaceMove } from "@kraka/environment";
import type { Handler } from "./context";

export const checkoutMove: Handler<"thread.readCheckoutMove"> = (m, c) => {
  const { threadId, operationId } = m.payload;
  const generation = c.visibility();
  const move = readWorkspaceMove(c.store, c.principal, threadId, operationId);
  if (!move) return { kind: "rejected", commandId: m.commandId, failure: { kind: "notFound" } };
  c.disclose(
    { kind: "accepted", commandId: m.commandId, result: { kind: "workspaceMove", move } },
    () => generation === c.visibility() && c.allows(threadId, "thread.view"),
  );
  c.wake();
};

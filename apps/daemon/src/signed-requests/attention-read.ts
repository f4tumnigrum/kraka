import type { Handler } from "./context";

export const attentionRead: Handler<"attention.read"> = (req, c) => {
  const {
    commandId,
    payload: { threadId, selection },
  } = req;
  const allowed = () => c.allows(threadId, "thread.view");
  if (!allowed()) return { kind: "rejected", commandId, failure: { kind: "notFound" } };
  if (selection.kind !== "current")
    return { kind: "rejected", commandId, failure: { kind: "unsupported" } };
  const facts = c.subs.attentionFacts(threadId);
  if (!facts) return { kind: "rejected", commandId, failure: { kind: "notFound" } };
  c.disclose({ kind: "accepted", commandId, result: { kind: "attentionFacts", facts } }, allowed);
};

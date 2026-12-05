import { applyThreadChange, renameThread } from "@kraka/environment";
import { listShapeVersion, summaryForShape } from "@kraka/protocol";
import { plain, whileVisibilityHolds, type Handler, type SourceHandler } from "./context";

export const lifecycleTraits = { ...plain, returned: whileVisibilityHolds } as const;
export const lifecycle: Handler<"thread.changeLifecycle"> = (
  m,
  { principal, store, visibility },
) => {
  const receipt = applyThreadChange(
    { actor: principal, commandId: m.commandId, transaction: store },
    m.payload,
    visibility(),
  );
  if (receipt.kind !== "accepted" || receipt.result.kind !== "threadChanged") return receipt;
  const shape = listShapeVersion(m.protocolVersion.minor);
  return {
    ...receipt,
    result: { ...receipt.result, summary: summaryForShape(receipt.result.summary, shape) },
  };
};
export const rename: SourceHandler<"thread.rename"> = (m, { principal, allows, scopedTo, store }) =>
  renameThread({
    actor: { ...principal, allows: scopedTo(() => allows(m.payload.threadId, "thread.send")) },
    commandId: m.commandId,
    transaction: store,
    ...m.payload,
  });
export const roundControl: SourceHandler<"round.stop" | "round.readStop" | "input.steer"> = (
  m,
  { principal, stopCommand, steerCommand },
) => (m.method === "input.steer" ? steerCommand(principal, m) : stopCommand(principal, m));

import { applyThreadChange, renameThread } from "@kraka/environment";
import { plain, whileVisibilityHolds, type Handler, type SourceHandler } from "./context";

/** The receipt carries the thread's summary as the reader sees it. */
export const lifecycleTraits = { ...plain, returned: whileVisibilityHolds } as const;
export const lifecycle: Handler<"thread.changeLifecycle"> = (m, { principal, store, visibility }) =>
  applyThreadChange(
    { actor: principal, commandId: m.commandId, transaction: store },
    m.payload,
    visibility(),
  );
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

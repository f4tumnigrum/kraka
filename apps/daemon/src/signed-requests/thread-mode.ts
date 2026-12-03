import { THREAD_MODE_MINOR } from "@kraka/protocol";
import { ceilingOn } from "../connection/access-ceiling";
import { setThreadMode } from "../executor/mode-changes";
import { plain, type Handler, type Offer } from "./context";

export const threadModeOffer = { minor: THREAD_MODE_MINOR } as const satisfies Offer;
export const threadModeTraits = { ...plain, executorChannel: "refused" } as const;
export const threadMode: Handler<"thread.setMode"> = (m, c) => {
  if (m.protocolVersion.minor < THREAD_MODE_MINOR)
    return { kind: "rejected", commandId: m.commandId, failure: { kind: "unsupported" } };
  const { threadId } = m.payload;
  const { receipt, applied } = setThreadMode({
    store: c.store,
    executors: c.executors,
    actor: { ...c.principal, allows: c.scopedTo((right) => c.allows(threadId, right)) },
    commandId: m.commandId,
    payload: m.payload,
    grant: () =>
      ceilingOn(c.host.store, c.store, c.principal.id, { kind: "thread", threadId }, "thread.send"),
    modes: c.threadModes,
  });
  void c.executors.track(applied);
  return receipt;
};

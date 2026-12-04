import { EXECUTOR_WARM_MINOR } from "@kraka/protocol";
import { ceilingOn } from "../connection/access-ceiling";
import { warmExecutor } from "../executor/warm-spares";
import { plain, type Handler, type Offer } from "./context";
import { requester } from "./executor";

export const executorWarmOffer = { minor: EXECUTOR_WARM_MINOR } as const satisfies Offer;
export const executorWarmTraits = { ...plain, executorChannel: "refused" } as const;
export const executorWarm: Handler<"executor.warm"> = (m, c) => {
  if (m.protocolVersion.minor < EXECUTOR_WARM_MINOR)
    return { kind: "rejected", commandId: m.commandId, failure: { kind: "unsupported" } };
  const { projectId } = m.payload;
  const { receipt, warming } = warmExecutor({
    store: c.store,
    executors: c.executors,
    actor: requester(c),
    commandId: m.commandId,
    payload: m.payload,
    grant: () =>
      ceilingOn(
        c.host.store,
        c.store,
        c.principal.id,
        { kind: "project", projectId },
        "thread.send",
      ),
  });
  void c.executors.track(warming);
  return receipt;
};

import type { AuthorizationTarget } from "@kraka/protocol";
import { writingOperations } from "../executor/writing";
import type { Handler } from "./context";

export const writing: Handler<"writing.generate"> = (req, c) => {
  const { target, task, source, destinationVersion } = req.payload;
  const scope: AuthorizationTarget =
    target.kind === "thread"
      ? { kind: "thread", threadId: target.threadId }
      : { kind: "project", projectId: target.projectId };
  const allowed = () => c.principal.allows("thread.send", scope);
  // The operation is tracked by the writer, so it settles and is stored even if this connection ends first.
  const work = c.executors.track(
    writingOperations(c.store, c.executors).generateForTask({
      actor: c.principal,
      target,
      purpose: task,
      text: source.text,
      sourceVersion: source.version,
      destinationVersion,
      commandId: req.commandId,
    }),
  );
  void work.then(
    (receipt) => {
      if (!c.active()) return;
      if (receipt.kind !== "accepted") c.peer.control(receipt);
      else if (allowed()) c.disclose(receipt, allowed);
      else
        c.peer.control({
          kind: "rejected",
          commandId: req.commandId,
          failure: { kind: "notFound" },
        });
      c.wake();
    },
    () => c.failed(req.commandId),
  );
};

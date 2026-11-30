import type { CommandReceipt } from "@kraka/protocol";
import type { Handler } from "./context";

type Method = "forge.fileReading" | "forge.markFile" | "forge.reviewWrite";
/** Marks need view on the thread. A review write needs workspace change on it as well. */
export const forgeReview: Handler<Method> = (req, context) => {
  const { commandId } = req;
  const { principal: actor, store } = context;
  const { reviews } = store.services;
  const thread = { kind: "thread", threadId: req.payload.threadId } as const;
  const allowed = () =>
    context.active() &&
    actor.allows("thread.view", thread) &&
    (req.method !== "forge.reviewWrite" || actor.allows("workspace.change", thread));
  const denied: CommandReceipt = { kind: "rejected", commandId, failure: { kind: "notFound" } };
  // A mark belongs to the person, so every device of the same owner reads and changes the same row.
  const owner = context.loginSession.owner;
  async function execute(): Promise<CommandReceipt> {
    if (!actor.allows("thread.view", thread)) return denied;
    switch (req.method) {
      case "forge.fileReading": {
        const reading = await reviews.readFileMark({ actor, owner, request: req.payload });
        return reading
          ? { kind: "accepted", commandId, result: { kind: "forgeFileReading", reading } }
          : denied;
      }
      case "forge.markFile":
        return reviews.markFile({ actor, owner, commandId, request: req.payload });
      case "forge.reviewWrite":
        return reviews.submit({ actor, commandId, request: req.payload });
    }
  }
  void execute().then(
    (receipt) => {
      if (!context.active()) return;
      if (receipt.kind === "accepted" && allowed()) context.disclose(receipt, allowed);
      else context.peer.control(receipt.kind === "accepted" ? denied : receipt);
      context.wake();
    },
    () => context.failed(commandId),
  );
};

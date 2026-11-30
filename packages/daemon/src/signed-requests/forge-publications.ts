import type { CommandReceipt, SignedRequest } from "@kraka/protocol";
import type { Handler } from "./context";

type Method = "forge.publish" | "forge.operation" | "forge.editPull" | "forge.editOperation";
type ForgeWork = Extract<SignedRequest, { method: Method }>;
/** The services verify the command, its thread and its owner again. This layer only gates disclosure. */
export const forgePublication: Handler<Method> = (req, c) => {
  const { commandId } = req;
  const { threadId } = req.payload;
  const { publications, pullEdits } = c.store.services;
  const actor = c.principal;
  const notFound = { kind: "rejected", commandId, failure: { kind: "notFound" } } as const;
  const allowed = () => c.active() && c.allows(threadId, "thread.view");
  if (!allowed()) return notFound;
  async function execute(request: ForgeWork): Promise<CommandReceipt> {
    switch (request.method) {
      case "forge.publish":
        return publications.publish({ actor, commandId, request: request.payload });
      case "forge.editPull":
        return pullEdits.editPull({ actor, commandId, request: request.payload });
      case "forge.operation": {
        const operation = publications.read(actor, threadId, request.payload.operationId);
        return operation
          ? { kind: "accepted", commandId, result: { kind: "forgeOperation", operation } }
          : notFound;
      }
      case "forge.editOperation": {
        const edit = pullEdits.operation(actor, threadId, request.payload.operationId);
        return edit
          ? { kind: "accepted", commandId, result: { kind: "forgeEdit", edit } }
          : notFound;
      }
    }
  }
  void execute(req).then(
    (result) => {
      if (!c.active()) return;
      if (result.kind === "accepted" && allowed()) c.disclose(result, allowed);
      else c.peer.control(result.kind === "accepted" ? notFound : result);
      c.wake();
    },
    () => c.failed(commandId),
  );
};

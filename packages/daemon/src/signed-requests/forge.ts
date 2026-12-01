import type { CommandReceipt, SignedRequest } from "@kraka/protocol";
import type { EnvironmentStore, LocalActor } from "@kraka/environment";
import { ceilingOn } from "../connection/access-ceiling";
import type { SourceHandler } from "./context";

type ForgeRead = Extract<SignedRequest, { method: "forge.account" | "project.repositorySource" }>;
function target(req: ForgeRead, environmentId: LocalActor["environmentId"]) {
  return req.method === "forge.account"
    ? ({ kind: "environment", environmentId } as const)
    : ({ kind: "project", projectId: req.payload.projectId } as const);
}
async function readForge(
  req: ForgeRead,
  store: EnvironmentStore,
  allowed: () => boolean,
): Promise<CommandReceipt> {
  const { commandId } = req;
  const denied = { kind: "rejected", commandId, failure: { kind: "notFound" } } as const;
  if (!allowed()) return denied;
  const { forge } = store.services;
  if (req.method === "forge.account") {
    const account = await forge.accountView(req.payload.host);
    return allowed()
      ? { kind: "accepted", commandId, result: { kind: "forgeAccount", account } }
      : denied;
  }
  const source = await forge.repositorySource(req.payload.projectId);
  return source && allowed()
    ? { kind: "accepted", commandId, result: { kind: "repositorySource", source } }
    : denied;
}
export const forgeRead: SourceHandler<ForgeRead["method"]> = (req, c) => {
  const object = target(req, c.host.identity.id);
  const allows = c.scopedTo(
    (permission, asked) =>
      c.loginSession?.active() !== false &&
      !!ceilingOn(c.host.store, c.store, c.principal.id, asked, permission),
  );
  const allowed = () => allows("thread.view", object);
  void readForge(req, c.store, allowed).then(
    (receipt) => {
      if (!c.active()) return;
      // A read that is refused is answered as not found, which is also what `settle` answers
      // when the requester lost the right while the read was under way.
      c.settle(receipt, allowed);
      c.wake();
    },
    () => c.failed(req.commandId),
  );
};

import type { CommandReceipt, RequestResult, SignedRequest } from "@kraka/protocol";
import type { EnvironmentStore, LocalActor, WatchRecord } from "@kraka/environment";
import type { FeatureOffer, Handler } from "./context";

export const forgeConflictOffer = {
  feature: "forgeConflictHistory",
  minor: 0,
} as const satisfies FeatureOffer;

export const forgeWatchMethods = [
  "forge.links",
  "forge.linkPulls",
  "forge.unlinkPulls",
  "forge.checkLookup",
  "forge.failedLog",
  "forge.watch",
  "forge.stopWatch",
  "forge.watchStatus",
  "forge.history",
] as const;
type Method = (typeof forgeWatchMethods)[number];
export type ForgeWatchRequest = Extract<SignedRequest, { method: Method }>;
export function isForgeWatchRequest(request: SignedRequest): request is ForgeWatchRequest {
  return forgeWatchMethods.some((method) => method === request.method);
}
export const forgeWatchThread = (request: ForgeWatchRequest) =>
  request.method === "forge.history" ? request.payload.watch.threadId : request.payload.threadId;
/**
 * One call on a thread's links or watch. The service checks the right each method needs on the
 * thread. `owner` is whose authority a new watch keeps, `author` who its messages are from.
 */
export async function forgeWatchCall(
  store: EnvironmentStore,
  actor: LocalActor,
  request: ForgeWatchRequest,
  by: { owner: WatchRecord["owner"]; author: WatchRecord["author"]; conflicts: boolean },
): Promise<CommandReceipt> {
  const { commandId } = request;
  const watches = store.services.forgeWatch;
  const answer = (result: RequestResult | null): CommandReceipt =>
    result
      ? { kind: "accepted", commandId, result }
      : { kind: "rejected", commandId, failure: { kind: "notFound" } };
  switch (request.method) {
    case "forge.linkPulls":
      return watches.link({ actor, commandId, request: request.payload });
    case "forge.unlinkPulls":
      return watches.unlink({ actor, commandId, request: request.payload });
    case "forge.watch":
      return watches.start({ actor, commandId, request: request.payload, ...by });
    case "forge.stopWatch":
      return watches.stop({ actor, commandId, request: request.payload });
    case "forge.links": {
      const links = await watches.links({ actor, request: request.payload });
      return answer(links && { kind: "forgeLinks", links });
    }
    case "forge.checkLookup": {
      const lookup = await watches.checkLookup({ actor, request: request.payload });
      return answer(lookup && { kind: "forgeCheckLookup", lookup });
    }
    case "forge.failedLog": {
      const log = await watches.failedLog({ actor, request: request.payload });
      return answer(log && { kind: "forgeFailedLog", log });
    }
    case "forge.watchStatus": {
      const view = watches.status({ actor, request: request.payload });
      return answer(view && { kind: "forgeWatch", view });
    }
    case "forge.history": {
      const history = watches.history({
        actor,
        request: request.payload,
        conflicts: by.conflicts,
      });
      return answer(history && { kind: "forgeHistory", history });
    }
  }
}
/** A device reads with view on the thread. The service requires send for links and watches. */
export const forgeWatch: Handler<Method> = (req, c) => {
  const { commandId } = req;
  const threadId = forgeWatchThread(req);
  const actor = c.principal;
  const notFound = { kind: "rejected", commandId, failure: { kind: "notFound" } } as const;
  const allowed = () => c.active() && c.allows(threadId, "thread.view");
  if (!allowed()) return notFound;
  void forgeWatchCall(c.store, actor, req, {
    owner: actor.id,
    author: { kind: "person", id: actor.id },
    conflicts: c.session.features.includes("forgeConflictHistory"),
  }).then(
    (receipt) => {
      if (!c.active()) return;
      if (receipt.kind === "accepted" && allowed()) c.disclose(receipt, allowed);
      else c.peer.control(receipt.kind === "accepted" ? notFound : receipt);
      c.wake();
    },
    () => c.failed(commandId),
  );
};

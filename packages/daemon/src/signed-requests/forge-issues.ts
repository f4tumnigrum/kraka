import type {
  AuthorizationTarget,
  CommandReceipt,
  ProjectId,
  RequestResult,
} from "@kraka/protocol";
import type { Handler } from "./context";

type Method =
  | "forge.issues.search"
  | "forge.issue.read"
  | "forge.issue.link"
  | "forge.issue.unlink"
  | "forge.threadIssues"
  | "forge.issueThreads";
/** Reads need view on the project or thread they name. Link changes need send on the thread. */
export const forgeIssues: Handler<Method> = (req, context) => {
  const { commandId } = req;
  const { principal: actor, store } = context;
  const { issues } = store.services;
  const denied: CommandReceipt = { kind: "rejected", commandId, failure: { kind: "notFound" } };
  const refuse = (kind: "crossRepository" | "cursorExpired"): CommandReceipt => ({
    kind: "rejected",
    commandId,
    failure: { kind },
  });
  const accept = (result: RequestResult): CommandReceipt => ({
    kind: "accepted",
    commandId,
    result,
  });
  const target: AuthorizationTarget | null =
    req.method === "forge.issues.search"
      ? null
      : "threadId" in req.payload
        ? { kind: "thread", threadId: req.payload.threadId }
        : { kind: "project", projectId: req.payload.projectId };
  // A search has no single target. It may be shown while every project it lists is still viewable.
  let listed: ProjectId[] = [];
  const allowed = () =>
    context.active() &&
    (target === null
      ? listed.every((projectId) => actor.allows("thread.view", { kind: "project", projectId }))
      : actor.allows(
          req.method === "forge.issue.link" || req.method === "forge.issue.unlink"
            ? "thread.send"
            : "thread.view",
          target,
        ));
  async function execute(): Promise<CommandReceipt> {
    switch (req.method) {
      case "forge.issues.search": {
        const page = await issues.searchIssues({ actor, ...req.payload });
        listed = [...new Set(page.entries.map((entry) => entry.projectId))];
        return accept({ kind: "forgeIssues", page });
      }
      case "forge.issue.read": {
        const issue = await issues.readIssue({ actor, ...req.payload });
        if (issue === null) return denied;
        return issue === "crossRepository" ? refuse(issue) : accept({ kind: "forgeIssue", issue });
      }
      case "forge.issue.link":
        return issues.linkIssue({ actor, commandId, ...req.payload });
      case "forge.issue.unlink":
        return issues.unlinkIssue({ actor, commandId, ...req.payload });
      case "forge.threadIssues": {
        const page = await issues.readThreadIssues({ actor, ...req.payload });
        if (page === null) return denied;
        return page === "cursorExpired"
          ? refuse(page)
          : accept({ kind: "forgeThreadIssues", page });
      }
      case "forge.issueThreads": {
        const page = issues.readIssueThreads({ actor, ...req.payload });
        if (page === null) return denied;
        return page === "cursorExpired"
          ? refuse(page)
          : accept({ kind: "forgeIssueThreads", page });
      }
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

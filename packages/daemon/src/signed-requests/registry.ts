import { accountQuota, threadUsage } from "./account-usage";
import { terminal } from "./terminal";
import { terminalInput } from "./terminal-input";
import { compact } from "./context-operations";
import { rollback } from "./rollback";
import { session } from "./session";
import { fork, relationships } from "./session-fork";
import { checkoutMove } from "./checkout-moves";
import { checkpoint } from "./checkpoint";
import { editQueue, input, queueDecision } from "./inputs";
import { lifecycle, rename, roundControl } from "./threads";
import { threadSearch } from "./thread-search";
import { git, subscription } from "./subscriptions";
import { branches } from "./branches";
import { todo } from "./todos";
import { attachment } from "./attachments";
import { executor } from "./executor";
import { forceStop } from "./force-stop";
import { nativeSessions } from "./native-sessions";
import { forgeRead } from "./forge";
import { forgePublication } from "./forge-publications";
import { forgePulls } from "./forge-pulls";
import { settings } from "./settings";
import { preview } from "./preview";
import { previewActions } from "./preview-actions";
import { upgrade } from "./upgrade";
import { projects } from "./projects";
import { readWorkflows, stopWorkflow } from "./workflows";
import { workspaceFiles } from "./workspace-files";
import { deletion, worktree } from "./worktrees";
import type { Request, RequestContext } from "./context";
import type { CommandReceipt } from "@kraka/protocol";

function matches<M extends Request["method"]>(
  req: Request,
  name: M,
): req is Extract<Request, { method: M }> {
  return req.method === name;
}
function route<M extends Request["method"]>(
  name: M,
  handle: (
    req: Extract<Request, { method: NoInfer<M> }>,
    c: RequestContext,
  ) => CommandReceipt | null | void,
) {
  return [
    name,
    (req: Request, c: RequestContext) => {
      if (matches(req, name)) return handle(req, c);
      throw Error("Mismatched signed request");
    },
  ] as const;
}
const routes = new Map<
  Request["method"],
  (req: Request, c: RequestContext) => CommandReceipt | null | void
>([
  route("attachment.upload", attachment),
  route("attachment.status", attachment),
  route("attachment.release", attachment),
  route("attachment.download", attachment),
  route("checkpoint.diff", checkpoint),
  route("checkpoint.previewRollback", rollback),
  route("checkpoint.readRollbackPart", rollback),
  route("checkpoint.restoreFiles", rollback),
  route("checkpoint.retryDialogue", rollback),
  route("checkpoint.retryFiles", rollback),
  route("checkpoint.rollback", rollback),
  route("checkpoint.rollbackDialogue", rollback),
  route("environment.upgrade", upgrade),
  route("executor.cancelLogin", executor),
  route("executor.configure", executor),
  route("executor.importNativeSession", nativeSessions),
  route("executor.listNativeSessions", nativeSessions),
  route("executor.readLogin", executor),
  route("executor.readQuota", accountQuota),
  route("executor.refresh", executor),
  route("executor.refreshQuota", accountQuota),
  route("executor.startLogin", executor),
  route("forge.account", forgeRead),
  route("forge.checkoutPull", forgePulls),
  route("forge.editOperation", forgePublication),
  route("forge.editPull", forgePublication),
  route("forge.operation", forgePublication),
  route("forge.publish", forgePublication),
  route("forge.pull", forgePulls),
  route("forge.pullChecks", forgePulls),
  route("forge.pullFile", forgePulls),
  route("forge.pullPage", forgePulls),
  route("forge.pulls", forgePulls),
  route("git.checkoutBranch", branches),
  route("git.createBranch", branches),
  route("git.listBranches", branches),
  route("git.pullFastForward", branches),
  route("git.readStatus", git),
  route("git.subscribeStatus", git),
  route("host.listDirectory", workspaceFiles),
  route("history.pageSaved", subscription),
  route("input.cancelQueued", editQueue),
  route("input.dropUnknown", queueDecision),
  route("input.editQueued", editQueue),
  route("input.releaseQueue", queueDecision),
  route("input.reorderQueue", editQueue),
  route("input.resendUnknown", queueDecision),
  route("input.send", input),
  route("input.steer", roundControl),
  route("project.cancelCreation", projects),
  route("project.clone", projects),
  route("project.create", projects),
  route("project.creation", projects),
  route("project.initialize", projects),
  route("project.list", projects),
  route("project.register", projects),
  route("project.repositorySource", forgeRead),
  route("project.scratch", projects),
  route("port.observe", preview),
  route("preview.ackFrame", preview),
  route("preview.act", previewActions),
  route("preview.list", preview),
  route("preview.navigate", preview),
  route("preview.open", preview),
  route("preview.read", previewActions),
  route("preview.releaseControl", preview),
  route("preview.resize", preview),
  route("preview.takeControl", preview),
  route("preview.wait", previewActions),
  route("preview.watch", preview),
  route("round.forceStop", forceStop),
  route("round.forceStopStatus", forceStop),
  route("round.readStop", roundControl),
  route("round.stop", roundControl),
  route("settings.read", settings),
  route("settings.write", settings),
  route("subscription.close", subscription),
  route("subscription.gap", subscription),
  route("subscription.installed", subscription),
  route("subscription.openList", subscription),
  route("subscription.openThread", subscription),
  route("subscription.pageSaved", subscription),
  route("terminal.ack", terminal),
  route("terminal.attach", terminal),
  route("terminal.close", terminal),
  route("terminal.control", terminalInput),
  route("terminal.detach", terminal),
  route("terminal.list", terminal),
  route("terminal.open", terminal),
  route("terminal.resize", terminalInput),
  route("terminal.write", terminalInput),
  route("thread.changeLifecycle", lifecycle),
  route("thread.clear", session),
  route("thread.compact", compact),
  route("thread.delete", deletion),
  route("thread.fork", fork),
  route("thread.locateHit", threadSearch),
  route("thread.markRead", subscription),
  route("thread.previewSession", session),
  route("thread.readCheckoutMove", checkoutMove),
  route("thread.readEarlierSettled", subscription),
  route("thread.readPage", subscription),
  route("thread.readHistory", subscription),
  route("thread.readUsage", threadUsage),
  route("thread.readWorkflows", readWorkflows),
  route("thread.readRelationships", relationships),
  route("thread.readSessionTransition", session),
  route("thread.rename", rename),
  route("thread.search", threadSearch),
  route("thread.start", executor),
  route("thread.stopWorkflow", stopWorkflow),
  route("thread.switchSession", session),
  route("todo.answer", todo),
  route("todo.decide", todo),
  route("todo.readAnswer", todo),
  route("todo.readSecretReceipt", todo),
  route("todo.submitSecret", todo),
  route("tool.readActivity", subscription),
  route("workspace.list", workspaceFiles),
  route("workspace.openEditor", workspaceFiles),
  route("workspace.readFile", workspaceFiles),
  route("workspace.search", workspaceFiles),
  route("workspace.writeFile", workspaceFiles),
  route("worktree.cancelSetup", worktree),
  route("worktree.clean", worktree),
  route("worktree.inspect", worktree),
  route("worktree.prepare", worktree),
  route("worktree.prepareFromCheckout", worktree),
  route("worktree.retrySetup", worktree),
]);
export function dispatch(req: Request, c: RequestContext) {
  const handler = routes.get(req.method);
  return handler ? handler(req, c) : null;
}

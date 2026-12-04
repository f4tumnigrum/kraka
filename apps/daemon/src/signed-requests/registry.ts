import { accountQuota, quotaTraits, threadUsage, usageHistory } from "./account-usage";
import { sessionTraits, terminal } from "./terminal";
import { resizeTraits, terminalInput } from "./terminal-input";
import { compact } from "./context-operations";
import { rollback } from "./rollback";
import { session } from "./session";
import { fork, relationships } from "./session-fork";
import { checkoutMove } from "./checkout-moves";
import { cancelChild, readChild, stopChildren } from "./children";
import { checkpoint, directoryDiffOffer } from "./checkpoint";
import {
  editQueue,
  input,
  queueDecision,
  queueEditingOffer,
  queueSendNowOffer,
  sendQueuedNow,
  sendTraits,
} from "./inputs";
import { lifecycle, lifecycleTraits, rename, roundControl } from "./threads";
import { threadMode, threadModeOffer, threadModeTraits } from "./thread-mode";
import { executorWarm, executorWarmOffer, executorWarmTraits } from "./warm-request";
import { threadSearch } from "./thread-search";
import {
  git,
  pageTraits,
  statusTraits,
  subscription,
  timelineOffer,
  toolActivityOffer,
  listThreadVersionOffer,
  timelineDetailOffer,
  listBranchExecutorOffer,
  changeLinesOffer,
  toolFactsOffer,
  childControlOffer,
  usageContextOffer,
  linkFactsOffer,
  liveContentOffer,
  catalogChangesOffer,
  projectAddingOffer,
  serverStreamsOffer,
} from "./subscriptions";
import { branches } from "./branches";
import { answerTraits, secretOffer, secretTraits, todo } from "./todos";
import { attachment, attachmentOffer, namesAttachment, uploadTraits } from "./attachments";
import { executor, executorList, executorLogin, loginTraits, startTraits } from "./executor";
import {
  executorAddable,
  executorChange,
  executorEditOffer,
  executorEnable,
  executorEnableOffer,
  executorRecheck,
  executorSetup,
  executorSetupOffer,
  recentFolders,
  setupTraits,
} from "./executor-setup";
import { attentionRead } from "./attention-read";
import { forceStop } from "./force-stop";
import { forgeIssues } from "./forge-issues";
import { nativeSessions } from "./native-sessions";
import { forgeRead } from "./forge";
import { forgePublication } from "./forge-publications";
import { forgePulls } from "./forge-pulls";
import { forgeReview } from "./forge-review";
import { forgeConflictOffer, forgeWatch } from "./forge-watch";
import { settings, settingsOffer, writeTraits } from "./settings";
import { preview } from "./preview";
import { previewActions } from "./preview-actions";
import { schedule, scheduleOffer } from "./schedule";
import { upgrade, upgradeTraits } from "./upgrade";
import { projects } from "./projects";
import { projectCatalog } from "./project-catalog";
import { readWorkflows, stopWorkflow } from "./workflows";
import { workspaceFiles } from "./workspace-files";
import { checkoutStartOffer, deletion, worktree } from "./worktrees";
import { writing } from "./writing";
import {
  administrationTraits,
  deviceAdministration,
  deviceAdminOffer,
  deviceForgetOffer,
  linkedOriginsOffer,
  machineLabelOffer,
} from "../connection/device-admin-route";
import {
  plain,
  type FeatureOffer,
  type HeldScope,
  type Offer,
  type Request,
  type RequestContext,
  type RouteTraits,
  type SourceContext,
  type ToolReceiptScope,
} from "./context";
import type { CommandReceipt, SignedRequest } from "@kraka/protocol";

export const offers: readonly Offer[] = [
  timelineOffer,
  directoryDiffOffer,
  attachmentOffer,
  forgeConflictOffer,
  secretOffer,
  queueEditingOffer,
  scheduleOffer,
  checkoutStartOffer,
  settingsOffer,
  toolActivityOffer,
  listThreadVersionOffer,
  timelineDetailOffer,
  listBranchExecutorOffer,
  changeLinesOffer,
  toolFactsOffer,
  childControlOffer,
  usageContextOffer,
  linkFactsOffer,
  liveContentOffer,
  catalogChangesOffer,
  projectAddingOffer,
  serverStreamsOffer,
  executorSetupOffer,
  deviceAdminOffer,
  deviceForgetOffer,
  executorEnableOffer,
  queueSendNowOffer,
  executorEditOffer,
  threadModeOffer,
  executorWarmOffer,
  machineLabelOffer,
  linkedOriginsOffer,
];

export const advertisedMinor = Math.max(0, ...offers.map((offer) => offer.minor));

type Route = Pick<RouteTraits<Request["method"]>, "whileNotAccepting" | "recheck"> & {
  executorChannel: "toolHost" | "refused";
  declared: Readonly<Record<keyof typeof plain, unknown>>;
  handle(req: Request, c: RequestContext): CommandReceipt | null | void;
  needs(req: Request): FeatureOffer | null;
  toolReceipt(req: Request, receipt: CommandReceipt, scope: ToolReceiptScope): CommandReceipt;
  returned(req: Request, scope: HeldScope): (() => boolean) | null;
  fromAnySource?: (req: Request, c: SourceContext) => CommandReceipt | null | void;
};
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
  traits: RouteTraits<NoInfer<M>>,
) {
  function narrowed<T>(req: Request, run: (req: Extract<Request, { method: M }>) => T) {
    if (matches(req, name)) return run(req);
    throw Error("Mismatched signed request");
  }
  const entry: Route = {
    executorChannel: traits.executorChannel,
    declared: traits,
    whileNotAccepting: traits.whileNotAccepting,
    recheck: traits.recheck,
    handle: (req, c) => narrowed(req, (m) => handle(m, c)),
    needs: (req) =>
      narrowed(req, (m) =>
        traits.needs && (traits.needs.when?.(m) ?? true) ? traits.needs.offer : null,
      ),
    toolReceipt: (req, receipt, scope) =>
      narrowed(req, (m) => traits.toolReceipt?.(m, receipt, scope) ?? receipt),
    returned: (req, scope) => narrowed(req, (m) => traits.returned?.(m, scope) ?? null),
  };
  return [name, entry] as const;
}
function shared<M extends Request["method"]>(
  name: M,
  handle: (
    req: Extract<Request, { method: NoInfer<M> }>,
    c: SourceContext,
  ) => CommandReceipt | null | void,
  traits: RouteTraits<NoInfer<M>>,
) {
  const [, entry] = route(name, handle, traits);
  const fromAnySource: Route["fromAnySource"] = (req, c) => {
    if (matches(req, name)) return handle(req, c);
    throw Error("Mismatched signed request");
  };
  return [name, { ...entry, fromAnySource }] as const;
}
const routes = new Map<Request["method"], Route>([
  route("attachment.upload", attachment, uploadTraits),
  route("attachment.status", attachment, namesAttachment),
  route("attachment.release", attachment, namesAttachment),
  route("attachment.download", attachment, namesAttachment),
  route("attention.read", attentionRead, plain),
  route("checkpoint.diff", checkpoint, plain),
  route("checkpoint.previewRollback", rollback, plain),
  route("checkpoint.readRollbackPart", rollback, plain),
  route("checkpoint.restoreFiles", rollback, plain),
  route("checkpoint.retryDialogue", rollback, plain),
  route("checkpoint.retryFiles", rollback, plain),
  route("checkpoint.rollback", rollback, plain),
  route("checkpoint.rollbackDialogue", rollback, plain),
  shared("environment.upgrade", upgrade, upgradeTraits),
  route("executor.addable", executorAddable, setupTraits),
  route("executor.cancelLogin", executorLogin, loginTraits),
  route("executor.change", executorChange, setupTraits),
  route("executor.forget", executorSetup, setupTraits),
  route("executor.recheck", executorRecheck, setupTraits),
  route("executor.register", executorSetup, setupTraits),
  route("executor.setEnabled", executorEnable, setupTraits),
  shared("executor.configure", executor, plain),
  route("executor.importNativeSession", nativeSessions, plain),
  route("executor.list", executorList, plain),
  route("executor.listNativeSessions", nativeSessions, plain),
  route("executor.readLogin", executorLogin, loginTraits),
  route("executor.readQuota", accountQuota, quotaTraits),
  shared("executor.refresh", executor, plain),
  route("executor.refreshQuota", accountQuota, quotaTraits),
  route("executor.startLogin", executorLogin, loginTraits),
  route("executor.warm", executorWarm, executorWarmTraits),
  route("forge.issue.link", forgeIssues, plain),
  route("forge.issue.read", forgeIssues, plain),
  route("forge.issue.unlink", forgeIssues, plain),
  route("forge.issues.search", forgeIssues, plain),
  route("forge.issueThreads", forgeIssues, plain),
  route("forge.threadIssues", forgeIssues, plain),
  shared("forge.account", forgeRead, plain),
  route("forge.checkLookup", forgeWatch, plain),
  route("forge.checkoutPull", forgePulls, plain),
  route("forge.editOperation", forgePublication, plain),
  route("forge.editPull", forgePublication, plain),
  route("forge.failedLog", forgeWatch, plain),
  route("forge.fileReading", forgeReview, plain),
  route("forge.history", forgeWatch, plain),
  route("forge.linkPulls", forgeWatch, plain),
  route("forge.links", forgeWatch, plain),
  route("forge.markFile", forgeReview, plain),
  route("forge.operation", forgePublication, plain),
  route("forge.publish", forgePublication, plain),
  route("forge.pull", forgePulls, plain),
  route("forge.pullChecks", forgePulls, plain),
  route("forge.pullFile", forgePulls, plain),
  route("forge.pullPage", forgePulls, plain),
  route("forge.pulls", forgePulls, plain),
  route("forge.reviewWrite", forgeReview, plain),
  route("forge.stopWatch", forgeWatch, plain),
  route("forge.unlinkPulls", forgeWatch, plain),
  route("forge.watch", forgeWatch, plain),
  route("forge.watchStatus", forgeWatch, plain),
  route("git.checkoutBranch", branches, plain),
  route("git.createBranch", branches, plain),
  route("git.listBranches", branches, plain),
  route("git.pullFastForward", branches, plain),
  route("git.readStatus", git, statusTraits),
  route("git.subscribeStatus", git, plain),
  route("host.listDirectory", workspaceFiles, plain),
  route("host.places", projectCatalog, plain),
  route("host.recentFolders", recentFolders, setupTraits),
  route("history.pageSaved", subscription, plain),
  shared("input.cancelQueued", editQueue, plain),
  shared("input.dropUnknown", queueDecision, plain),
  shared("input.editQueued", editQueue, plain),
  shared("input.releaseQueue", queueDecision, plain),
  shared("input.reorderQueue", editQueue, plain),
  shared("input.sendQueuedNow", sendQueuedNow, plain),
  shared("input.resendUnknown", queueDecision, plain),
  shared("input.send", input, sendTraits),
  shared("input.steer", roundControl, plain),
  route("project.access", projectCatalog, plain),
  route("project.accountRepositories", projectCatalog, plain),
  route("project.add", projectCatalog, plain),
  route("project.cancelCreation", projects, plain),
  route("project.clone", projects, plain),
  route("project.create", projects, plain),
  route("project.creation", projects, plain),
  route("project.creations", projectCatalog, plain),
  route("project.initialize", projects, plain),
  route("project.list", projects, plain),
  route("project.lookupRepository", projectCatalog, plain),
  shared("project.register", projects, plain),
  route("project.remove", projectCatalog, plain),
  route("project.rename", projectCatalog, plain),
  shared("project.repositorySource", forgeRead, plain),
  route("project.scratch", projects, plain),
  route("port.observe", preview, plain),
  route("preview.ackFrame", preview, plain),
  route("preview.act", previewActions, plain),
  route("preview.list", preview, plain),
  route("preview.navigate", preview, plain),
  route("preview.open", preview, plain),
  route("preview.read", previewActions, plain),
  route("preview.releaseControl", preview, plain),
  route("preview.resize", preview, plain),
  route("preview.takeControl", preview, plain),
  route("preview.wait", previewActions, plain),
  route("preview.watch", preview, plain),
  shared("round.forceStop", forceStop, plain),
  shared("round.forceStopStatus", forceStop, plain),
  shared("round.readStop", roundControl, plain),
  shared("round.stop", roundControl, plain),
  route("schedule.create", schedule, plain),
  route("schedule.delete", schedule, plain),
  route("schedule.edit", schedule, plain),
  route("schedule.list", schedule, plain),
  route("schedule.pause", schedule, plain),
  route("schedule.readTrigger", schedule, plain),
  route("schedule.resume", schedule, plain),
  route("schedule.runNow", schedule, plain),
  route("schedule.subscribe", schedule, plain),
  shared("settings.read", settings, plain),
  shared("settings.write", settings, writeTraits),
  route("subscription.close", subscription, plain),
  route("subscription.gap", subscription, plain),
  route("subscription.installed", subscription, plain),
  route("subscription.openList", subscription, plain),
  route("subscription.openThread", subscription, plain),
  route("subscription.pageSaved", subscription, plain),
  route("terminal.ack", terminal, plain),
  route("terminal.attach", terminal, plain),
  route("terminal.close", terminal, plain),
  route("terminal.control", terminalInput, plain),
  route("terminal.detach", terminal, plain),
  route("terminal.list", terminal, sessionTraits),
  route("terminal.open", terminal, sessionTraits),
  route("terminal.resize", terminalInput, resizeTraits),
  route("terminal.write", terminalInput, plain),
  route("thread.cancelChild", cancelChild, plain),
  route("thread.changeLifecycle", lifecycle, lifecycleTraits),
  route("thread.clear", session, plain),
  route("thread.compact", compact, plain),
  route("thread.delete", deletion, plain),
  route("thread.fork", fork, plain),
  route("thread.locateHit", threadSearch, plain),
  route("thread.markRead", subscription, plain),
  route("thread.previewSession", session, plain),
  route("thread.readCheckoutMove", checkoutMove, plain),
  route("thread.readChild", readChild, plain),
  route("thread.readEarlierSettled", subscription, pageTraits),
  route("thread.readPage", subscription, pageTraits),
  route("thread.readHistory", subscription, plain),
  route("thread.readUsage", threadUsage, plain),
  route("thread.readWorkflows", readWorkflows, plain),
  route("thread.readRelationships", relationships, plain),
  route("thread.readSessionTransition", session, plain),
  shared("thread.rename", rename, plain),
  route("thread.search", threadSearch, plain),
  route("thread.setMode", threadMode, threadModeTraits),
  shared("thread.start", executor, startTraits),
  route("thread.stopChildren", stopChildren, plain),
  route("thread.stopWorkflow", stopWorkflow, plain),
  route("thread.switchSession", session, plain),
  route("todo.answer", todo, answerTraits),
  route("todo.decide", todo, plain),
  route("todo.readAnswer", todo, plain),
  route("todo.readSecretReceipt", todo, plain),
  route("todo.submitSecret", todo, secretTraits),
  route("tool.readActivity", subscription, plain),
  route("usage.readHistory", usageHistory, plain),
  route("workspace.list", workspaceFiles, plain),
  route("workspace.openEditor", workspaceFiles, plain),
  route("workspace.readFile", workspaceFiles, plain),
  route("workspace.search", workspaceFiles, plain),
  route("workspace.writeFile", workspaceFiles, plain),
  route("worktree.cancelSetup", worktree, plain),
  route("worktree.clean", worktree, plain),
  route("worktree.inspect", worktree, plain),
  shared("worktree.prepare", worktree, plain),
  shared("worktree.prepareFromCheckout", worktree, plain),
  shared("worktree.retrySetup", worktree, plain),
  route("writing.generate", writing, plain),
  route("access.grant", deviceAdministration, administrationTraits),
  route("access.listChanges", deviceAdministration, administrationTraits),
  route("access.listGrants", deviceAdministration, administrationTraits),
  route("access.listSessions", deviceAdministration, administrationTraits),
  route("access.revoke", deviceAdministration, administrationTraits),
  route("device.forget", deviceAdministration, administrationTraits),
  route("device.invite", deviceAdministration, administrationTraits),
  route("device.list", deviceAdministration, administrationTraits),
  route("device.pairing.approve", deviceAdministration, administrationTraits),
  route("device.pairing.cancel", deviceAdministration, administrationTraits),
  route("device.pairing.invite", deviceAdministration, administrationTraits),
  route("device.pairing.listApplications", deviceAdministration, administrationTraits),
  route("device.pairing.listInvites", deviceAdministration, administrationTraits),
  route("device.pairing.listPending", deviceAdministration, administrationTraits),
  route("device.pairing.reject", deviceAdministration, administrationTraits),
  route("device.rename", deviceAdministration, administrationTraits),
  route("device.renewKey", deviceAdministration, administrationTraits),
  route("device.revoke", deviceAdministration, administrationTraits),
  route("host.readLifecycle", deviceAdministration, administrationTraits),
  route("host.setLifecycle", deviceAdministration, administrationTraits),
  route("reach.read", deviceAdministration, administrationTraits),
  route("reach.setTailscale", deviceAdministration, administrationTraits),
]);
export function dispatch(req: Request, c: RequestContext) {
  const entry = routes.get(req.method);
  return entry ? entry.handle(req, c) : null;
}
export function traitsOf(request: Request) {
  const entry = routes.get(request.method);
  return {
    needs: entry ? entry.needs(request) : null,
    whileNotAccepting: entry?.whileNotAccepting ?? plain.whileNotAccepting,
    recheck: entry?.recheck ?? plain.recheck,
    toolReceipt: (receipt: CommandReceipt, scope: ToolReceiptScope) =>
      entry ? entry.toolReceipt(request, receipt, scope) : receipt,
    returned: (scope: HeldScope) => (entry ? entry.returned(request, scope) : null),
  };
}
export function forToolHost(request: Request): request is SignedRequest {
  return (routes.get(request.method)?.executorChannel ?? plain.executorChannel) === "toolHost";
}
export function dispatchShared(req: Request, c: SourceContext) {
  const handle = routes.get(req.method)?.fromAnySource;
  return handle ? handle(req, c) : null;
}
export const sharedMethods = (): Request["method"][] =>
  [...routes].flatMap(([method, entry]) => (entry.fromAnySource ? [method] : []));
export const registered: ReadonlyMap<Request["method"], Pick<Route, "declared">> = routes;

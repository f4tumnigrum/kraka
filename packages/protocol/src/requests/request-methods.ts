import * as v from "valibot";
import { accessMethods } from "./access-requests";
import { appMethods } from "./app-requests";
import { attachmentMethods } from "./attachment-requests";
import { checkpointMethods } from "./checkpoint-requests";
import type { RequestMethodDefinition } from "./define";
import { deviceMethods } from "./device-requests";
import { executorMethods } from "./executor-requests";
import { forgeMethods } from "./forge-requests";
import { gitMethods } from "./git-requests";
import { inputMethods } from "./input-requests";
import { previewMethods } from "./preview-requests";
import { projectMethods } from "./project-requests";
import { roundMethods } from "./round-requests";
import { scheduleMethods } from "./schedule-requests";
import { settingsMethods } from "./settings-requests";
import { subscriptionMethods } from "./subscription-requests";
import { terminalMethods } from "./terminal-requests";
import { threadMethods } from "./thread-requests";
import { todoMethods } from "./todo-requests";
import { workspaceMethods } from "./workspace-requests";
import { worktreeMethods } from "./worktree-requests";

/** Every domain's table, merged. A method is defined in its domain file, never here. */
export const REQUEST_METHODS = {
  ...accessMethods,
  ...appMethods,
  ...attachmentMethods,
  ...checkpointMethods,
  ...deviceMethods,
  ...executorMethods,
  ...forgeMethods,
  ...gitMethods,
  ...inputMethods,
  ...previewMethods,
  ...projectMethods,
  ...roundMethods,
  ...scheduleMethods,
  ...settingsMethods,
  ...subscriptionMethods,
  ...terminalMethods,
  ...threadMethods,
  ...todoMethods,
  ...workspaceMethods,
  ...worktreeMethods,
} as const satisfies Readonly<Record<string, RequestMethodDefinition>>;

/** Resolve the target and every required permission through the business method, inside the active attempt. */
export const EXECUTOR_TOOL_METHODS = {
  listBranches: REQUEST_METHODS.listBranches,
  inspectCheckout: REQUEST_METHODS.inspectCheckout,
  moveCheckout: REQUEST_METHODS.moveCheckout,
  readCheckoutMove: REQUEST_METHODS.readCheckoutMove,
  sendInput: REQUEST_METHODS.sendInput,
  answerQuestion: REQUEST_METHODS.answerTodo,
  prepareAttachment: REQUEST_METHODS.beginAttachmentUpload,
  attachmentStatus: REQUEST_METHODS.readAttachmentStatus,
  releaseAttachment: REQUEST_METHODS.releaseAttachment,
  launchChildren: REQUEST_METHODS.launchChildren,
  readChild: REQUEST_METHODS.readChild,
  cancelChild: REQUEST_METHODS.cancelChild,
  stopWorkflow: REQUEST_METHODS.stopWorkflow,
  "port.observe": REQUEST_METHODS.observePorts,
  "preview.list": REQUEST_METHODS.listPreviews,
  "preview.open": REQUEST_METHODS.openPreview,
  "preview.navigate": REQUEST_METHODS.navigatePreview,
  "preview.resize": REQUEST_METHODS.resizePreview,
  "preview.read": REQUEST_METHODS.readPreview,
  "preview.act": REQUEST_METHODS.actOnPreview,
  "preview.wait": REQUEST_METHODS.waitForPreview,
  "forge.links": REQUEST_METHODS.readForgeLinks,
  "forge.linkPulls": REQUEST_METHODS.linkForgePulls,
  "forge.unlinkPulls": REQUEST_METHODS.unlinkForgePulls,
  "forge.checkLookup": REQUEST_METHODS.lookupForgeCheck,
  "forge.failedLog": REQUEST_METHODS.readForgeFailedLog,
  "forge.watch": REQUEST_METHODS.startForgeWatch,
  "forge.stopWatch": REQUEST_METHODS.stopForgeWatch,
  "forge.watchStatus": REQUEST_METHODS.readForgeWatch,
  "forge.history": REQUEST_METHODS.readForgeHistory,
} as const;

export const SignedRequestSchema = v.variant(
  "method",
  Object.values(REQUEST_METHODS).map((definition) => definition.schema),
);

/** Each method's request under the method's name, and the union of them all. */
export const requestSchemas = {
  SignedRequest: SignedRequestSchema,
  ...Object.fromEntries(
    Object.values(REQUEST_METHODS).map(({ method, schema }) => [method, schema]),
  ),
};

export type SignedRequest = v.InferOutput<typeof SignedRequestSchema>;

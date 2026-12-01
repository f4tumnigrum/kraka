import * as v from "valibot";
import {
  WorktreeCancelSetupSchema,
  WorktreeCleanSchema,
  WorktreeDetailSchema,
  WorktreeInspectSchema,
  WorktreePrepareFromCheckoutSchema,
  WorktreePrepareSchema,
  WorktreeRetainedSchema,
  WorktreeRetrySchema,
  WorktreeSelectionSchema,
  WorktreeSourceSelectionSchema,
  WorktreeViewSchema,
} from "../worktrees";
import { type RequestMethodDefinition, defineRequestMethod } from "./define";

export const worktreeMethods = {
  prepareWorktree: defineRequestMethod(
    "worktree.prepare",
    "workspace.change",
    "project",
    WorktreePrepareSchema,
  ),
  prepareWorktreeFromCheckout: defineRequestMethod(
    "worktree.prepareFromCheckout",
    "workspace.change",
    "project",
    WorktreePrepareFromCheckoutSchema,
  ),
  retryWorktreeSetup: defineRequestMethod(
    "worktree.retrySetup",
    "workspace.change",
    "project",
    WorktreeRetrySchema,
  ),
  cleanWorktree: defineRequestMethod(
    "worktree.clean",
    "workspace.change",
    "project",
    WorktreeCleanSchema,
  ),
  cancelWorktreeSetup: defineRequestMethod(
    "worktree.cancelSetup",
    "workspace.change",
    "project",
    WorktreeCancelSetupSchema,
  ),
  inspectWorktree: defineRequestMethod(
    "worktree.inspect",
    "thread.view",
    "project",
    WorktreeInspectSchema,
  ),
} as const satisfies Readonly<Record<string, RequestMethodDefinition>>;

export const worktreeRequestResults = [
  WorktreeSelectionSchema,
  WorktreeSourceSelectionSchema,
  v.strictObject({
    kind: v.literal("worktreeStatus"),
    view: WorktreeViewSchema,
    /** Present on inspection, cancellation and cleanup results. */
    detail: v.optional(WorktreeDetailSchema),
  }),
  v.strictObject({
    kind: v.literal("worktreeRetained"),
    view: WorktreeViewSchema,
    reason: WorktreeRetainedSchema,
    detail: v.optional(WorktreeDetailSchema),
  }),
] as const;

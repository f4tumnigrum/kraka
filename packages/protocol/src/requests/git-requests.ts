import * as v from "valibot";
import {
  BranchCheckoutSchema,
  BranchCreateSchema,
  BranchListSchema,
  BranchOperationResultSchema,
  BranchPullFastForwardSchema,
} from "../git-branches";
import { GitStatusRequestSchema, GitStatusSchema, GitSubscribeSchema } from "../workspace";
import { type RequestMethodDefinition, defineRequestMethod } from "./define";

export const gitMethods = {
  readGitStatus: defineRequestMethod(
    "git.readStatus",
    "thread.view",
    "workspace",
    GitStatusRequestSchema,
  ),
  subscribeGitStatus: defineRequestMethod(
    "git.subscribeStatus",
    "thread.view",
    "workspace",
    GitSubscribeSchema,
  ),
  listBranches: defineRequestMethod(
    "git.listBranches",
    "thread.view",
    "workspace",
    BranchListSchema,
  ),
  createBranch: defineRequestMethod(
    "git.createBranch",
    "workspace.change",
    "workspace",
    BranchCreateSchema,
  ),
  checkoutBranch: defineRequestMethod(
    "git.checkoutBranch",
    "workspace.change",
    "workspace",
    BranchCheckoutSchema,
  ),
  pullFastForward: defineRequestMethod(
    "git.pullFastForward",
    "workspace.change",
    "workspace",
    BranchPullFastForwardSchema,
  ),
} as const satisfies Readonly<Record<string, RequestMethodDefinition>>;

export const gitRequestResults = [
  v.strictObject({ kind: v.literal("gitStatus"), snapshot: GitStatusSchema }),
  ...BranchOperationResultSchema.options,
] as const;

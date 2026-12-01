import * as v from "valibot";
import { GitObjectIdSchema } from "./git-types";
import { WorkspaceTargetSchema } from "./workspace";

const name = v.pipe(v.string(), v.minLength(1));
const branchTarget = { target: WorkspaceTargetSchema };

export const BranchCreateSchema = v.strictObject({
  ...branchTarget,
  name,
  switchTo: v.boolean(),
});
export type BranchCreate = v.InferOutput<typeof BranchCreateSchema>;
export const BranchCheckoutSchema = v.strictObject({ ...branchTarget, name });
export type BranchCheckout = v.InferOutput<typeof BranchCheckoutSchema>;
export const BranchPullFastForwardSchema = v.strictObject(branchTarget);
export type BranchPullFastForward = v.InferOutput<typeof BranchPullFastForwardSchema>;
export const BranchListSchema = v.strictObject(branchTarget);
export type BranchList = v.InferOutput<typeof BranchListSchema>;

export const BranchViewSchema = v.strictObject({
  ref: v.nullable(name),
  tip: v.nullable(GitObjectIdSchema),
  upstream: v.nullable(name),
  checkoutDirectory: v.nullable(name),
});
export type BranchView = v.InferOutput<typeof BranchViewSchema>;
export const BranchLocationsSchema = v.strictObject({ branches: v.array(BranchViewSchema) });
export type BranchLocations = v.InferOutput<typeof BranchLocationsSchema>;

export const BranchOperationResultSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("branchCreated"), branch: BranchViewSchema }),
  v.strictObject({ kind: v.literal("branchCheckedOut"), branch: BranchViewSchema }),
  v.strictObject({
    kind: v.literal("fastForwardPulled"),
    previousTip: v.nullable(GitObjectIdSchema),
    branch: BranchViewSchema,
  }),
  v.strictObject({ kind: v.literal("branchesListed"), locations: BranchLocationsSchema }),
]);
export type BranchOperationResult = v.InferOutput<typeof BranchOperationResultSchema>;

export const BranchOperationRefusalSchema = v.strictObject({
  kind: v.literal("gitRefused"),
  operation: v.picklist(["list", "create", "checkout", "pull"]),
  reason: v.picklist([
    "invalidRef",
    "branchExists",
    "branchUnavailable",
    "localChanges",
    "upstreamUnavailable",
    "notFastForward",
    "repositoryUnavailable",
    "observationFailed",
  ]),
});

export const gitBranchSchemas = {
  BranchCreate: BranchCreateSchema,
  BranchCheckout: BranchCheckoutSchema,
  BranchPullFastForward: BranchPullFastForwardSchema,
  BranchList: BranchListSchema,
  BranchView: BranchViewSchema,
  BranchLocations: BranchLocationsSchema,
  BranchOperationRefusal: BranchOperationRefusalSchema,
} as const;

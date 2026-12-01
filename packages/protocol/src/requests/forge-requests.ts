import * as v from "valibot";
import { unixMilliseconds } from "../common-fields";
import {
  ForgeAccountViewSchema,
  ForgeEditProgressSchema,
  ForgeEditPullSchema,
  ForgeHistorySchema,
  ForgeMarkRequestSchema,
  ForgeProgressSchema,
  ForgePublishSchema,
  ForgeRepositorySchema,
  ForgeWatchSchema,
} from "../forge";
import {
  ForgeIssueReadRequestSchema,
  ForgeIssueResultSchema,
  ForgeIssueSearchRequestSchema,
  IssueThreadsRequestSchema,
  ThreadIssueTargetSchema,
  ThreadIssuesRequestSchema,
} from "../forge-issues";
import {
  ForgePullCheckoutRequestSchema,
  ForgePullFileRequestSchema,
  ForgePullListRequestSchema,
  ForgePullLookupRequestSchema,
  ForgePullPageRequestSchema,
  ForgePullResultSchema,
  ForgePullRevisionRequestSchema,
} from "../forge-pulls";
import {
  ForgeFileReadingRequestSchema,
  ForgeFileReadingSchema,
  ForgeReviewWriteRequestSchema,
  ForgeReviewWriteSchema,
} from "../forge-review";
import {
  ForgeCheckLookupRequestSchema,
  ForgeFailedLogRequestSchema,
  ForgeLinkStackRequestSchema,
  ForgeLinksRequestSchema,
  ForgeUnlinkRequestSchema,
  ForgeWatchRequestSchema,
  ForgeWatchResultSchema,
} from "../forge-watch";
import { CommandIdSchema, ThreadIdSchema } from "../ids";
import { type RequestMethodDefinition, defineRequestMethod } from "./define";

export const forgeMethods = {
  readForgeAccount: defineRequestMethod(
    "forge.account",
    "thread.view",
    "environment",
    v.strictObject({ host: ForgeRepositorySchema.entries.host }),
  ),
  searchForgeIssues: defineRequestMethod(
    "forge.issues.search",
    "thread.view",
    "project",
    ForgeIssueSearchRequestSchema,
  ),
  readForgeIssue: defineRequestMethod(
    "forge.issue.read",
    "thread.view",
    "project",
    ForgeIssueReadRequestSchema,
  ),
  linkForgeIssue: defineRequestMethod(
    "forge.issue.link",
    "thread.send",
    "thread",
    ThreadIssueTargetSchema,
  ),
  unlinkForgeIssue: defineRequestMethod(
    "forge.issue.unlink",
    "thread.send",
    "thread",
    ThreadIssueTargetSchema,
  ),
  readThreadIssues: defineRequestMethod(
    "forge.threadIssues",
    "thread.view",
    "thread",
    ThreadIssuesRequestSchema,
  ),
  readIssueThreads: defineRequestMethod(
    "forge.issueThreads",
    "thread.view",
    "project",
    IssueThreadsRequestSchema,
  ),
  publishForge: defineRequestMethod(
    "forge.publish",
    "workspace.change",
    "thread",
    ForgePublishSchema,
  ),
  readForgeOperation: defineRequestMethod(
    "forge.operation",
    "thread.view",
    "thread",
    v.strictObject({ threadId: ThreadIdSchema, operationId: CommandIdSchema }),
  ),
  editForgePull: defineRequestMethod(
    "forge.editPull",
    "workspace.change",
    "thread",
    ForgeEditPullSchema,
  ),
  readForgeEdit: defineRequestMethod(
    "forge.editOperation",
    "thread.view",
    "thread",
    v.strictObject({ threadId: ThreadIdSchema, operationId: CommandIdSchema }),
  ),
  readForgeFileMark: defineRequestMethod(
    "forge.fileReading",
    "thread.view",
    "thread",
    ForgeFileReadingRequestSchema,
  ),
  markForgeFile: defineRequestMethod(
    "forge.markFile",
    "thread.view",
    "thread",
    ForgeMarkRequestSchema,
  ),
  writeForgeReview: defineRequestMethod(
    "forge.reviewWrite",
    "workspace.change",
    "thread",
    ForgeReviewWriteRequestSchema,
    ["thread.view"],
  ),
  readForgeHistory: defineRequestMethod(
    "forge.history",
    "thread.view",
    "thread",
    v.strictObject({ watch: ForgeWatchSchema, from: unixMilliseconds, through: unixMilliseconds }),
  ),
  linkForgePulls: defineRequestMethod(
    "forge.linkPulls",
    "thread.send",
    "thread",
    ForgeLinkStackRequestSchema,
  ),
  unlinkForgePulls: defineRequestMethod(
    "forge.unlinkPulls",
    "thread.send",
    "thread",
    ForgeUnlinkRequestSchema,
  ),
  readForgeLinks: defineRequestMethod(
    "forge.links",
    "thread.view",
    "thread",
    ForgeLinksRequestSchema,
  ),
  lookupForgeCheck: defineRequestMethod(
    "forge.checkLookup",
    "thread.view",
    "thread",
    ForgeCheckLookupRequestSchema,
  ),
  readForgeFailedLog: defineRequestMethod(
    "forge.failedLog",
    "thread.view",
    "thread",
    ForgeFailedLogRequestSchema,
  ),
  startForgeWatch: defineRequestMethod(
    "forge.watch",
    "thread.send",
    "thread",
    ForgeWatchRequestSchema,
  ),
  stopForgeWatch: defineRequestMethod(
    "forge.stopWatch",
    "thread.send",
    "thread",
    ForgeWatchRequestSchema,
  ),
  readForgeWatch: defineRequestMethod(
    "forge.watchStatus",
    "thread.view",
    "thread",
    ForgeWatchRequestSchema,
  ),
  listForgePulls: defineRequestMethod(
    "forge.pulls",
    "thread.view",
    "project",
    ForgePullListRequestSchema,
  ),
  readForgePull: defineRequestMethod(
    "forge.pull",
    "thread.view",
    "project",
    ForgePullLookupRequestSchema,
  ),
  readForgePullChecks: defineRequestMethod(
    "forge.pullChecks",
    "thread.view",
    "project",
    ForgePullRevisionRequestSchema,
  ),
  readForgePullPage: defineRequestMethod(
    "forge.pullPage",
    "thread.view",
    "project",
    ForgePullPageRequestSchema,
  ),
  readForgePullFile: defineRequestMethod(
    "forge.pullFile",
    "thread.view",
    "project",
    ForgePullFileRequestSchema,
  ),
  checkoutForgePull: defineRequestMethod(
    "forge.checkoutPull",
    "workspace.change",
    "thread",
    ForgePullCheckoutRequestSchema,
    ["thread.view"],
  ),
} as const satisfies Readonly<Record<string, RequestMethodDefinition>>;

export const forgeRequestResults = [
  v.strictObject({ kind: v.literal("forgeAccount"), account: ForgeAccountViewSchema }),
  ...ForgeIssueResultSchema.options,
  v.strictObject({ kind: v.literal("forgeOperation"), operation: ForgeProgressSchema }),
  v.strictObject({ kind: v.literal("forgeEdit"), edit: ForgeEditProgressSchema }),
  v.strictObject({ kind: v.literal("forgeFileReading"), reading: ForgeFileReadingSchema }),
  v.strictObject({ kind: v.literal("forgeReviewWrite"), write: ForgeReviewWriteSchema }),
  v.strictObject({ kind: v.literal("forgeHistory"), history: v.array(ForgeHistorySchema) }),
  ...ForgePullResultSchema.options,
  ...ForgeWatchResultSchema.options,
] as const;

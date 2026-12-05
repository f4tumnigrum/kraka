import * as v from "valibot";
import {
  ForgeHistorySourceSchema,
  ForgePullSchema,
  ForgeRepositorySchema,
  ForgeUnavailableReasonSchema,
  ForgeUnavailableSchema,
  ForgeWatchSchema,
  ThreadPullLinkSchema,
} from "./forge";
import { ForgeCheckSchema } from "./forge-pulls";
import { GitObjectIdSchema } from "./git-types";
import {
  CommandIdSchema,
  MessageIdSchema,
  QueuePositionSchema,
  RoundIdSchema,
  ThreadIdSchema,
} from "./ids";

const text = v.pipe(v.string(), v.minLength(1));
const count = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const positive = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
const instant = count;
const key = { threadId: ThreadIdSchema, pull: ForgePullSchema };
const refresh = { refresh: v.optional(v.boolean()) };
const origin = { accountId: text, readAt: instant };
const repositoryChanged = v.strictObject({
  kind: v.literal("repositoryChanged"),
  repository: ForgeRepositorySchema,
});
const notLinked = v.strictObject({ kind: v.literal("notLinked") });

export const FORGE_STACK_LIMIT = 32;
const pulls = v.pipe(v.array(ForgePullSchema), v.minLength(1), v.maxLength(FORGE_STACK_LIMIT));
export const ForgeLinkStackRequestSchema = v.strictObject({
  threadId: ThreadIdSchema,
  pulls,
});
export type ForgeLinkStackRequest = v.InferOutput<typeof ForgeLinkStackRequestSchema>;
export const ForgeUnlinkRequestSchema = v.strictObject({
  threadId: ThreadIdSchema,
  selector: v.variant("kind", [
    v.strictObject({ kind: v.literal("keys"), pulls }),
    v.strictObject({
      kind: v.literal("status"),
      states: v.pipe(v.array(v.picklist(["open", "closed", "merged"])), v.minLength(1)),
    }),
  ]),
});
export type ForgeUnlinkRequest = v.InferOutput<typeof ForgeUnlinkRequestSchema>;
export const ForgeLinksRequestSchema = v.strictObject({
  threadId: ThreadIdSchema,
  pull: v.optional(ForgePullSchema),
  ...refresh,
});
export type ForgeLinksRequest = v.InferOutput<typeof ForgeLinksRequestSchema>;
export const ForgeLinksSchema = v.strictObject({
  threadId: ThreadIdSchema,
  links: v.array(ThreadPullLinkSchema),
  threads: v.array(ThreadPullLinkSchema),
  needsRefresh: v.array(ForgePullSchema),
});
export type ForgeLinks = v.InferOutput<typeof ForgeLinksSchema>;

const run = ForgeCheckSchema.options[0].entries;
export const ForgeCheckRunSchema = v.strictObject({
  runId: text,
  attempt: v.nullable(positive),
  name: text,
  url: run.url,
  status: run.status,
  conclusion: run.conclusion,
  startedAt: run.startedAt,
  completedAt: run.completedAt,
  failed: v.boolean(),
});
export type ForgeCheckRun = v.InferOutput<typeof ForgeCheckRunSchema>;
export const ForgeCheckLookupRequestSchema = v.strictObject({ ...key, name: text });
export type ForgeCheckLookupRequest = v.InferOutput<typeof ForgeCheckLookupRequestSchema>;
export const ForgeCheckLookupSchema = v.variant("kind", [
  v.strictObject({
    kind: v.literal("checkRuns"),
    ...origin,
    pull: ForgePullSchema,
    headOid: GitObjectIdSchema,
    name: text,
    runs: v.array(ForgeCheckRunSchema),
    complete: v.boolean(),
  }),
  notLinked,
  repositoryChanged,
  ForgeUnavailableSchema,
]);
export type ForgeCheckLookup = v.InferOutput<typeof ForgeCheckLookupSchema>;

export const FORGE_LOG_TAIL_LINES = 100;
export const FORGE_LOG_TAIL_BYTES = 65_536;
export const ForgeFailedLogRequestSchema = v.strictObject({ ...key, runId: text });
export type ForgeFailedLogRequest = v.InferOutput<typeof ForgeFailedLogRequestSchema>;
const selected = { runId: text, attempt: v.nullable(positive), name: text };
export const ForgeFailedLogSchema = v.variant("kind", [
  v.strictObject({
    kind: v.literal("logTail"),
    ...origin,
    pull: ForgePullSchema,
    ...selected,
    text: v.string(),
    lines: count,
    omittedLines: v.boolean(),
    omittedBytes: v.boolean(),
  }),
  v.strictObject({
    kind: v.literal("logUnavailable"),
    ...selected,
    reason: ForgeUnavailableReasonSchema,
  }),
  v.strictObject({ kind: v.literal("notFailed"), ...selected }),
  v.strictObject({ kind: v.literal("unknownRun"), runId: text }),
  notLinked,
  repositoryChanged,
  ForgeUnavailableSchema,
]);
export type ForgeFailedLog = v.InferOutput<typeof ForgeFailedLogSchema>;

export const ForgeWatchRequestSchema = v.strictObject(key);
export type ForgeWatchRequest = v.InferOutput<typeof ForgeWatchRequestSchema>;
export const ForgeWatchEndSchema = v.picklist([
  "stopped",
  "restarted",
  "archived",
  "settled",
  "unlinked",
  "merged",
  "closed",
  "commentLimit",
  "readFailures",
  "authorityLost",
]);
export type ForgeWatchEnd = v.InferOutput<typeof ForgeWatchEndSchema>;
export const ForgeWatchWakeSchema = v.strictObject({
  source: v.literal("monitor"),
  generation: CommandIdSchema,
  threadId: ThreadIdSchema,
  messageId: MessageIdSchema,
  roundId: RoundIdSchema,
  place: QueuePositionSchema,
  at: instant,
  keys: v.array(text),
});
export type ForgeWatchWake = v.InferOutput<typeof ForgeWatchWakeSchema>;
const interval = { source: ForgeHistorySourceSchema, from: instant, through: instant };
export const ForgeWatchNoticeSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("gap"), key: text, ...interval, reason: text, at: instant }),
  v.strictObject({
    kind: v.literal("missingChecks"),
    key: text,
    headOid: GitObjectIdSchema,
    at: instant,
  }),
]);
export type ForgeWatchNotice = v.InferOutput<typeof ForgeWatchNoticeSchema>;
const boundary = v.strictObject({ through: instant, idsAtBoundary: v.array(text) });
export const ForgeWatchViewSchema = v.strictObject({
  watch: ForgeWatchSchema,
  startedAt: instant,
  state: v.variant("kind", [
    v.strictObject({ kind: v.literal("active"), pausedUntil: v.nullable(instant) }),
    v.strictObject({
      kind: v.literal("ended"),
      reason: ForgeWatchEndSchema,
      at: instant,
      failure: v.optional(ForgeUnavailableReasonSchema),
    }),
  ]),
  streams: v.strictObject({ checks: boundary, timeline: boundary, discussion: boundary }),
  gaps: v.array(v.strictObject({ ...interval, reason: text })),
  notices: v.array(ForgeWatchNoticeSchema),
  wakes: v.array(ForgeWatchWakeSchema),
  commentOnlyWakes: count,
  readFailures: count,
});
export type ForgeWatchView = v.InferOutput<typeof ForgeWatchViewSchema>;
export const ForgeWatchResultSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("forgeLinks"), links: ForgeLinksSchema }),
  v.strictObject({ kind: v.literal("forgeCheckLookup"), lookup: ForgeCheckLookupSchema }),
  v.strictObject({ kind: v.literal("forgeFailedLog"), log: ForgeFailedLogSchema }),
  v.strictObject({ kind: v.literal("forgeWatch"), view: ForgeWatchViewSchema }),
]);
export const forgeWatchSchemas = {
  ForgeLinkStackRequest: ForgeLinkStackRequestSchema,
  ForgeUnlinkRequest: ForgeUnlinkRequestSchema,
  ForgeLinksRequest: ForgeLinksRequestSchema,
  ForgeLinks: ForgeLinksSchema,
  ForgeCheckRun: ForgeCheckRunSchema,
  ForgeCheckLookupRequest: ForgeCheckLookupRequestSchema,
  ForgeCheckLookup: ForgeCheckLookupSchema,
  ForgeFailedLogRequest: ForgeFailedLogRequestSchema,
  ForgeFailedLog: ForgeFailedLogSchema,
  ForgeWatchRequest: ForgeWatchRequestSchema,
  ForgeWatchWake: ForgeWatchWakeSchema,
  ForgeWatchNotice: ForgeWatchNoticeSchema,
  ForgeWatchView: ForgeWatchViewSchema,
};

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
/** Who read it and when, as in every other pull request view. */
const origin = { accountId: text, readAt: instant };
const repositoryChanged = v.strictObject({
  kind: v.literal("repositoryChanged"),
  repository: ForgeRepositorySchema,
});
/** The thread has no link to this pull request, so nothing about it is read on the thread's behalf. */
const notLinked = v.strictObject({ kind: v.literal("notLinked") });

export const FORGE_STACK_LIMIT = 32;
const pulls = v.pipe(v.array(ForgePullSchema), v.minLength(1), v.maxLength(FORGE_STACK_LIMIT));
/** The stack is linked in the order given. A pull request named twice counts once, at its first place. */
export const ForgeLinkStackRequestSchema = v.strictObject({
  threadId: ThreadIdSchema,
  pulls,
});
export type ForgeLinkStackRequest = v.InferOutput<typeof ForgeLinkStackRequestSchema>;
/** By key, exactly those links leave. By status, only links whose state was verified recently. */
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
/** With a pull request, the answer also lists every thread linked to it that the asker may view. */
export const ForgeLinksRequestSchema = v.strictObject({
  threadId: ThreadIdSchema,
  pull: v.optional(ForgePullSchema),
  ...refresh,
});
export type ForgeLinksRequest = v.InferOutput<typeof ForgeLinksRequestSchema>;
export const ForgeLinksSchema = v.strictObject({
  threadId: ThreadIdSchema,
  /** The thread's stack, ordered by position. */
  links: v.array(ThreadPullLinkSchema),
  /** The same link rows read from the pull request's side. */
  threads: v.array(ThreadPullLinkSchema),
  /** Links a status selector matched nothing fresh for. Refresh them before unlinking by status. */
  needsRefresh: v.array(ForgePullSchema),
});
export type ForgeLinks = v.InferOutput<typeof ForgeLinksSchema>;

const run = ForgeCheckSchema.options[0].entries;
/** One execution of a named check. A rerun is another run with its own ID. */
export const ForgeCheckRunSchema = v.strictObject({
  runId: text,
  /** The workflow attempt this run belongs to. Null when the platform did not say. */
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
    /** Every run of this name on the head, oldest first. Same-named runs stay separate. */
    runs: v.array(ForgeCheckRunSchema),
    /** False when a listing was cut short, so further runs of this name may exist. */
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
    /** At most the last 100 lines and 64 KiB of UTF-8 text the platform still serves. */
    text: v.string(),
    lines: count,
    omittedLines: v.boolean(),
    omittedBytes: v.boolean(),
  }),
  /** The account may see the run but not its log, or the platform no longer keeps it. */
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

/** Start, stop and status name one link. A start's command ID becomes the generation. */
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
/** One message the watch queued on its thread, with the change keys it reported. */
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
/** A notice stays once sent, also after later evidence closes the interval it named. */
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
      /** The last ordinary read failure, when those ended the watch. */
      failure: v.optional(ForgeUnavailableReasonSchema),
    }),
  ]),
  /** The last proved boundary of each source. */
  streams: v.strictObject({ checks: boundary, timeline: boundary, discussion: boundary }),
  /** Intervals still not proved, at most one per source. */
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

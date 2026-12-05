import { createHash } from "node:crypto";
import * as v from "valibot";
import {
  AttemptIdSchema,
  CommandIdSchema,
  DeliveryIdSchema,
  MessageSchema,
  REQUEST_METHODS,
  RoundIdSchema,
  canonicalJson,
  type CommandId,
  type CommandReceipt,
  type ForgeCheckLookup,
  type ForgeCheckLookupRequest,
  type ForgeFailedLog,
  type ForgeFailedLogRequest,
  type ForgeHistory,
  type ForgeLinkStackRequest,
  type ForgeLinks,
  type ForgeLinksRequest,
  type ForgePull,
  type ForgeRepository,
  type ForgeUnavailableReason,
  type ForgeUnlinkRequest,
  type ForgeWatch,
  type ForgeWatchEnd,
  type ForgeWatchRequest,
  type ForgeWatchView,
  type GitObjectId,
  type PermissionItem,
  type PrincipalId,
  type SignedRequest,
  type Thread,
  type ThreadId,
  type ThreadPullLink,
} from "@kraka/protocol";
import { checkCommand, recordCommand, type LocalActor } from "../store/command-receipts";
import { readThread, type EnvironmentStore } from "../store/store";
import { sameForgeRepository } from "./forge";
import { forgeUnavailableView, type GitHubAccountContext } from "./forge-account";
import { startForgeWatch } from "./forge-history";
import {
  linkThreadPull,
  readForgeRateLimit,
  readPullThreadLinks,
  readThreadPullLinks,
  saveForgeRateLimit,
} from "./forge-publication-store";
import { ForgeReadFailure, readPull } from "./forge-pull-github";
import { FORGE_RECHECK_INTERVAL_MS } from "./forge-recovery";
import { WATCH_GROUPS, WATCH_SCAN_MS, planWatchScan, type WatchRecord } from "./forge-watch";
import {
  ForgeWatchLimited,
  ForgeWatchReadFailure,
  logTail,
  readDiscussion,
  readHeadChecks,
  readRunLog,
  readTimeline,
  readWatchSample,
  type HeadChecks,
} from "./forge-watch-github";
import {
  activeWatches,
  commitWatchRead,
  endWatch,
  hasThreadPullLink,
  insertWatch,
  knownForgeAccount,
  postponeWatch,
  readLatestWatch,
  readWatch,
  readWatchGeneration,
  recordWatchFailure,
  refreshThreadPullLink,
  saveWatchAccount,
  unlinkThreadPull,
  watchHistory,
  watchView,
  type FiledWake,
  type WatchCommit,
  type WatchReads,
  type WatchRow,
} from "./forge-watch-store";
import { advanceQueue, fileInputRound, loadQueue } from "../thread/input-store";
import { threadDirectory } from "../worktree/thread-directory";

export const LINK_STATUS_FRESH_MS = 60_000;
type Subject = WatchRecord["author"];
type Asker = { actor: LocalActor };
export type WatchDecision = {
  watch: ForgeWatch;
  kind: "read" | "wait" | "limited" | "ended" | "failed";
  until?: number;
  reason?: string;
};
type Platform<T> =
  | { kind: "ok"; value: T }
  | { kind: "notFound" }
  | { kind: "repositoryChanged"; repository: ForgeRepository }
  | { kind: "unavailable"; reason: ForgeUnavailableReason };
const rejected = (
  commandId: CommandId,
  kind: "notFound" | "invalidState" | "crossRepository",
): CommandReceipt => ({ kind: "rejected", commandId, failure: { kind } });
const samePull = (a: ForgePull, b: ForgePull) =>
  a.number === b.number && sameForgeRepository(a.repository, b.repository);
const threadTarget = (threadId: ThreadId) => ({ kind: "thread", threadId }) as const;
function inactive(thread: Thread): ForgeWatchEnd | null {
  if (thread.lifecycle?.archivedAt != null) return "archived";
  return thread.lifecycle && thread.lifecycle.state.kind !== "active" ? "settled" : null;
}

export class ForgeWatches {
  clock: () => number = Date.now;
  baseline: ((view: ForgeWatchView) => void) | undefined;
  decided: ((decision: WatchDecision) => void) | undefined;
  page:
    | ((page: { pull: ForgePull; path: string; rows: number }) => Promise<void> | void)
    | undefined;
  committed: ((commit: WatchCommit & { watch: ForgeWatch }) => void) | undefined;
  schedule: ((thread: ThreadId, command: CommandId) => void) | undefined;
  authority:
    | ((principal: PrincipalId, thread: ThreadId, permission: PermissionItem) => boolean)
    | undefined;
  private readonly flights = new Map<string, Promise<void>>();
  private readonly waiting: (() => void)[] = [];
  private running = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;
  constructor(private readonly store: EnvironmentStore) {}

  private internal(owner: PrincipalId): LocalActor {
    return { id: owner, environmentId: this.store.writer.environmentId, allows: () => true };
  }
  private heldUntil(host: string, accountId: string | null) {
    const limit = accountId ? readForgeRateLimit(this.store.db, host, accountId) : null;
    return limit && this.clock() < limit.until ? limit.until : null;
  }
  private limit(host: string, accountId: string | null, retryAt: number | null) {
    if (!accountId) return;
    const now = this.clock();
    saveForgeRateLimit(this.store.db, {
      host,
      accountId,
      until: retryAt !== null && retryAt > now ? retryAt : now + FORGE_RECHECK_INTERVAL_MS,
    });
  }
  private async platform<T>(
    owner: PrincipalId,
    thread: Pick<Thread, "id" | "projectId">,
    pull: ForgePull,
    run: (context: GitHubAccountContext) => Promise<T>,
  ): Promise<Platform<T>> {
    const { host } = pull.repository;
    const { projectId } = thread;
    const limited = { kind: "unavailable", reason: "rateLimited" } as const;
    const known = knownForgeAccount(this.store.db, host, projectId, thread.id);
    if (this.heldUntil(host, known) !== null) return limited;
    let account = known;
    try {
      const result = await this.store.services.forge.withGitHubAccount(
        { actor: this.internal(owner), projectId, repository: pull.repository },
        async (context) => {
          account = context.accountId;
          const until = this.heldUntil(host, account);
          if (until !== null) throw new ForgeWatchLimited(until);
          return run(context);
        },
      );
      if (result.kind === "completed") return { kind: "ok", value: result.value };
      if (result.kind === "unavailable" && result.reason === "rateLimited")
        this.limit(host, account, null);
      return result;
    } catch (error) {
      if (error instanceof ForgeWatchLimited) {
        this.limit(host, account, error.retryAt);
        return limited;
      }
      if (error instanceof ForgeWatchReadFailure || error instanceof ForgeReadFailure) {
        if (error.reason === "rateLimited") this.limit(host, account, null);
        return { kind: "unavailable", reason: error.reason };
      }
      throw error;
    }
  }
  private shown<T>(read: Platform<T>) {
    if (read.kind === "ok") return read.value;
    if (read.kind === "notFound") return null;
    return read.kind === "unavailable" ? forgeUnavailableView(read.reason) : read;
  }
  private visible({ actor }: Asker, threadId: ThreadId) {
    const thread = readThread(this.store.db, threadId);
    return thread && actor.allows("thread.view", threadTarget(threadId)) ? thread : null;
  }
  private stack(actor: LocalActor, threadId: ThreadId, pull: ForgePull | undefined): ForgeLinks {
    const { db } = this.store;
    return {
      threadId,
      links: readThreadPullLinks(db, threadId),
      threads: pull
        ? readPullThreadLinks(db, pull).filter((link) =>
            actor.allows("thread.view", threadTarget(link.threadId)),
          )
        : [],
      needsRefresh: [],
    };
  }

  async link({
    actor,
    commandId,
    request,
  }: Asker & { commandId: CommandId; request: ForgeLinkStackRequest }): Promise<CommandReceipt> {
    const { db } = this.store;
    const method = REQUEST_METHODS.linkForgePulls;
    const target = threadTarget(request.threadId);
    const context = { actor, transaction: this.store, commandId };
    const checked = checkCommand(context, method, request, target);
    if (checked.receipt) return checked.receipt;
    const thread = readThread(db, request.threadId);
    if (!thread) return rejected(commandId, "notFound");
    const unique = request.pulls.filter(
      (pull, index) => request.pulls.findIndex((other) => samePull(other, pull)) === index,
    );
    const [first] = unique;
    if (!first) return rejected(commandId, "invalidState");
    if (!unique.every((pull) => sameForgeRepository(pull.repository, first.repository)))
      return rejected(commandId, "crossRepository");
    const linked = readThreadPullLinks(db, thread.id);
    const missing = unique.filter((pull) => !linked.some((link) => samePull(link.pull, pull)));
    let inputs: Omit<ThreadPullLink, "stackPosition">[] = [];
    if (missing.length) {
      const read = await this.platform(actor.id, thread, first, async (github) => {
        const found: (typeof inputs)[number][] = [];
        for (const pull of missing) {
          const { summary } = await readPull(github, pull.number);
          if (!summary.source.repository) return null;
          const now = this.clock();
          found.push({
            threadId: thread.id,
            pull: summary.pull,
            projectId: thread.projectId,
            url: summary.url,
            source: { repository: summary.source.repository, name: summary.source.name },
            target: summary.target,
            title: summary.title,
            repositoryName: github.remote.owner + "/" + github.remote.repository,
            lastState: summary.state,
            checkedAt: now,
            linkedAt: now,
            origin: "explicit",
            commandId,
          });
        }
        return found;
      });
      if (read.kind === "repositoryChanged") return rejected(commandId, "crossRepository");
      if (read.kind === "notFound") return rejected(commandId, "notFound");
      if (read.kind !== "ok" || !read.value) return rejected(commandId, "invalidState");
      inputs = read.value;
    }
    return recordCommand(context, method, request, target, () => {
      for (const input of inputs) linkThreadPull(db, input);
      return { kind: "forgeLinks", links: this.stack(actor, thread.id, undefined) };
    });
  }
  unlink({
    actor,
    commandId,
    request,
  }: Asker & { commandId: CommandId; request: ForgeUnlinkRequest }): CommandReceipt {
    const { db } = this.store;
    const { threadId, selector } = request;
    const context = { actor, transaction: this.store, commandId };
    return recordCommand(
      context,
      REQUEST_METHODS.unlinkForgePulls,
      request,
      threadTarget(threadId),
      () => {
        if (!readThread(db, threadId)) return rejected(commandId, "notFound");
        const now = this.clock();
        const needsRefresh: ForgePull[] = [];
        if (selector.kind === "keys")
          for (const pull of selector.pulls) unlinkThreadPull(db, threadId, pull, now);
        else
          for (const link of readThreadPullLinks(db, threadId)) {
            const age = link.checkedAt === null ? null : now - link.checkedAt;
            if (
              link.lastState === "unknown" ||
              age === null ||
              age < 0 ||
              age > LINK_STATUS_FRESH_MS
            )
              needsRefresh.push(link.pull);
            else if (selector.states.includes(link.lastState))
              unlinkThreadPull(db, threadId, link.pull, now);
          }
        return {
          kind: "forgeLinks",
          links: { ...this.stack(actor, threadId, undefined), needsRefresh },
        };
      },
    );
  }
  async links({ actor, request }: Asker & { request: ForgeLinksRequest }) {
    const thread = this.visible({ actor }, request.threadId);
    if (!thread) return null;
    const { db } = this.store;
    const linked = readThreadPullLinks(db, thread.id);
    const [first] = linked;
    if (request.refresh && first)
      await this.platform(actor.id, thread, first.pull, async (github) => {
        for (const link of linked) {
          if (!sameForgeRepository(link.pull.repository, github.repository)) continue;
          const sample = await readWatchSample(github, link.pull.number);
          refreshThreadPullLink(db, thread.id, link.pull, {
            lastState: sample.state,
            checkedAt: this.clock(),
          });
        }
      });
    return this.stack(actor, thread.id, request.pull);
  }
  private async headChecks<T>(
    asker: Asker,
    request: { threadId: ThreadId; pull: ForgePull },
    run: (github: GitHubAccountContext, checks: HeadChecks, headOid: GitObjectId) => Promise<T>,
  ) {
    const thread = this.visible(asker, request.threadId);
    if (!thread) return null;
    if (!hasThreadPullLink(this.store.db, thread.id, request.pull))
      return { kind: "notLinked" } as const;
    return this.shown(
      await this.platform(asker.actor.id, thread, request.pull, async (github) => {
        const sample = await readWatchSample(github, request.pull.number);
        return run(github, await readHeadChecks(github, sample.headOid), sample.headOid);
      }),
    );
  }
  checkLookup({
    actor,
    request,
  }: Asker & { request: ForgeCheckLookupRequest }): Promise<ForgeCheckLookup | null> {
    const { pull, name } = request;
    return this.headChecks({ actor }, request, async (github, checks, headOid) => {
      const { evidence } = checks.read;
      return {
        kind: "checkRuns",
        accountId: github.accountId,
        readAt: this.clock(),
        pull,
        headOid,
        name,
        runs: checks.runs.filter((run) => run.name === name),
        complete: evidence.kind === "history" && evidence.nextPage === null,
      } as const;
    });
  }
  failedLog({
    actor,
    request,
  }: Asker & { request: ForgeFailedLogRequest }): Promise<ForgeFailedLog | null> {
    const { pull, runId } = request;
    return this.headChecks({ actor }, request, async (github, checks): Promise<ForgeFailedLog> => {
      const run = checks.runs.find((candidate) => candidate.runId === runId);
      if (!run) return { kind: "unknownRun", runId };
      const selected = { runId, attempt: run.attempt, name: run.name };
      if (!run.failed) return { kind: "notFailed", ...selected };
      const log = await readRunLog(github, runId);
      if (log.kind === "unavailable")
        return { kind: "logUnavailable", ...selected, reason: log.reason };
      return {
        kind: "logTail",
        accountId: github.accountId,
        readAt: this.clock(),
        pull,
        ...selected,
        ...logTail(log.tail),
      };
    });
  }

  start({
    actor,
    commandId,
    request,
    owner,
    author,
  }: Asker & {
    commandId: CommandId;
    request: ForgeWatchRequest;
    owner: PrincipalId;
    author: Subject;
  }): CommandReceipt {
    const { db } = this.store;
    const { threadId } = request;
    let started: ForgeWatchView | undefined;
    const receipt = recordCommand(
      { actor, transaction: this.store, commandId },
      REQUEST_METHODS.startForgeWatch,
      request,
      threadTarget(threadId),
      () => {
        const thread = readThread(db, threadId);
        const link = readThreadPullLinks(db, threadId).find((l) => samePull(l.pull, request.pull));
        if (!thread || !link) return rejected(commandId, "notFound");
        if (thread.lineage.kind === "child" || inactive(thread))
          return rejected(commandId, "invalidState");
        const watch = { threadId, pull: link.pull, generation: commandId };
        const now = this.clock();
        const opened = startForgeWatch({ threadId, repository: link.pull.repository }, watch, now);
        if (opened.kind !== "ok") return rejected(commandId, "invalidState");
        const start = { through: now, idsAtBoundary: [] };
        const id = insertWatch(db, {
          watch,
          projectId: thread.projectId,
          owner,
          author,
          startedAt: now,
          state: { kind: "active" },
          streams: { checks: start, timeline: start, discussion: start },
          gaps: [],
          headOid: null,
          headSeenAt: null,
          conflict: "unknown",
          fingerprint: null,
          nextScanAt: now,
          fullReadAt: null,
          discussionReadAt: null,
          quiet: false,
          commentOnlyWakes: 0,
          readFailures: 0,
        });
        const found = readWatch(db, id);
        if (!found) throw Error("The watch was not stored");
        started = watchView(db, found, null);
        return { kind: "forgeWatch", view: started };
      },
    );
    if (started) {
      this.baseline?.(started);
      void this.runDue().catch((error) => console.error("Pull request watch failed", error));
    }
    return receipt;
  }
  stop({
    actor,
    commandId,
    request,
  }: Asker & { commandId: CommandId; request: ForgeWatchRequest }): CommandReceipt {
    const { db } = this.store;
    return recordCommand(
      { actor, transaction: this.store, commandId },
      REQUEST_METHODS.stopForgeWatch,
      request,
      threadTarget(request.threadId),
      () => {
        const found = readLatestWatch(db, request.threadId, request.pull);
        const after = found && endWatch(db, found.id, "stopped", this.clock());
        return after
          ? { kind: "forgeWatch", view: watchView(db, after, null) }
          : rejected(commandId, "notFound");
      },
    );
  }
  status({ actor, request }: Asker & { request: ForgeWatchRequest }): ForgeWatchView | null {
    const { db } = this.store;
    if (!this.visible({ actor }, request.threadId)) return null;
    const found = readLatestWatch(db, request.threadId, request.pull);
    if (!found) return null;
    const { host } = request.pull.repository;
    const account = found.accountId ?? knownForgeAccount(db, host, found.record.projectId);
    return watchView(db, found, this.heldUntil(host, account));
  }
  history({
    actor,
    request,
    conflicts,
  }: Asker & {
    request: Extract<SignedRequest, { method: "forge.history" }>["payload"];
    conflicts: boolean;
  }): ForgeHistory[] | null {
    const { watch, from, through } = request;
    if (!this.visible({ actor }, watch.threadId)) return null;
    const found = readWatchGeneration(this.store.db, watch.threadId, watch.pull, watch.generation);
    return found ? watchHistory(this.store.db, found.id, from, through, conflicts) : null;
  }

  private invalid(record: WatchRecord): ForgeWatchEnd | null {
    const { threadId, pull } = record.watch;
    const thread = readThread(this.store.db, threadId);
    if (!thread) return "archived";
    const ended = inactive(thread);
    if (ended) return ended;
    if (!hasThreadPullLink(this.store.db, threadId, pull)) return "unlinked";
    return this.authority && !this.authority(record.owner, threadId, "thread.send")
      ? "authorityLost"
      : null;
  }
  private file(record: WatchRecord, text: string): FiledWake {
    const { db } = this.store;
    const { threadId } = record.watch;
    const roundId = v.parse(RoundIdSchema, crypto.randomUUID());
    const message = v.parse(MessageSchema, {
      id: crypto.randomUUID(),
      threadId,
      roundId,
      author: record.author,
      text,
      references: [],
      attachments: [],
      createdAt: this.clock(),
      version: "1",
    });
    db.run("INSERT INTO messages VALUES(?,?)", [message.id, JSON.stringify(message)]);
    const round = fileInputRound(this.store, loadQueue(this.store, threadId), roundId, message.id, {
      attemptId: v.parse(AttemptIdSchema, crypto.randomUUID()),
      deliveryId: v.parse(DeliveryIdSchema, crypto.randomUUID()),
    });
    db.run("UPDATE rounds SET source='automation' WHERE id=?", [round.id]);
    this.store.sync.record([
      { objectType: "message", value: message },
      { objectType: "round", value: round },
    ]);
    advanceQueue(this.store, threadId);
    return { messageId: message.id, roundId: round.id, place: round.place };
  }
  private async pollGroup(rows: readonly WatchRow[]) {
    const { db } = this.store;
    const now = this.clock();
    const live: WatchRow[] = [];
    for (const row of rows) {
      const invalid = this.invalid(row.record);
      if (invalid) {
        endWatch(db, row.id, invalid, now);
        this.decided?.({ watch: row.record.watch, kind: "ended", reason: invalid });
      } else live.push(row);
    }
    const due = live.filter((row) => row.record.nextScanAt <= now);
    for (const row of live)
      if (!due.includes(row))
        this.decided?.({ watch: row.record.watch, kind: "wait", until: row.record.nextScanAt });
    const [first] = due;
    if (!first) return;
    const { pull } = first.record.watch;
    const { host } = pull.repository;
    const { projectId } = first.record;
    const decide = (kind: WatchDecision["kind"], more: Partial<WatchDecision> = {}) => {
      for (const row of due) this.decided?.({ watch: row.record.watch, kind, ...more });
    };
    let account =
      due.find((row) => row.accountId)?.accountId ?? knownForgeAccount(db, host, projectId);
    const held = this.heldUntil(host, account);
    if (held !== null) return decide("limited", { until: held });
    decide("read");
    const fail = (reason: ForgeUnavailableReason) => {
      for (const row of due) {
        const ended = recordWatchFailure(db, row.id, row.record.watch.generation, reason, now);
        this.decided?.({ watch: row.record.watch, kind: ended ? "ended" : "failed", reason });
      }
    };
    const postpone = () => {
      for (const row of due)
        postponeWatch(db, row.id, row.record.watch.generation, now + FORGE_RECHECK_INTERVAL_MS);
    };
    const limited = (retryAt: number | null) => {
      this.limit(host, account, retryAt);
      const until = this.heldUntil(host, account);
      if (until === null) postpone();
      decide("limited", { until: until ?? now + FORGE_RECHECK_INTERVAL_MS });
    };
    const witness = this.page
      ? (page: { path: string; rows: number }) => this.page?.({ pull, ...page })
      : undefined;
    try {
      const result = await this.store.services.forge.withGitHubAccount(
        { actor: this.internal(first.record.owner), projectId, repository: pull.repository },
        async (github) => {
          account = github.accountId;
          for (const row of due) saveWatchAccount(db, row.id, github.accountId);
          const again = this.heldUntil(host, account);
          if (again !== null) throw new ForgeWatchLimited(again);
          const through = this.clock();
          const sample = await readWatchSample(github, pull.number);
          const heads = new Set([
            sample.headOid,
            ...due.flatMap((row) => (row.record.headOid ? [row.record.headOid] : [])),
          ]);
          const checks = new Map<GitObjectId, HeadChecks>();
          for (const head of heads) checks.set(head, await readHeadChecks(github, head, witness));
          const current = checks.get(sample.headOid)?.fingerprint ?? null;
          const fingerprint =
            current === null
              ? null
              : createHash("sha256")
                  .update(canonicalJson([sample, current]))
                  .digest("hex");
          const plans = new Map(
            due.map((row) => [row.id, planWatchScan(row.record, fingerprint, through)]),
          );
          const wanted = (part: "timeline" | "discussion") =>
            due.filter((row) => plans.get(row.id)?.[part]);
          const timeline = wanted("timeline").length
            ? await readTimeline(github, pull.number, witness)
            : null;
          const talkers = wanted("discussion");
          const discussion = talkers.length
            ? await readDiscussion(
                github,
                pull.number,
                Math.min(...talkers.map((row) => row.record.streams.discussion.through)),
                witness,
              )
            : null;
          return { through, sample, checks, fingerprint, plans, timeline, discussion };
        },
      );
      if (result.kind !== "completed") {
        const reason =
          result.kind === "unavailable"
            ? result.reason
            : result.kind === "notFound"
              ? "notVisible"
              : "unexpectedResponse";
        return reason === "rateLimited" ? limited(null) : fail(reason);
      }
      const { plans, timeline, discussion, ...common } = result.value;
      for (const row of due) {
        const plan = plans.get(row.id);
        const reads: WatchReads = {
          ...common,
          timeline: plan?.timeline ? timeline : null,
          discussion: plan?.discussion ? discussion : null,
        };
        this.commit(row, reads);
      }
    } catch (error) {
      if (error instanceof ForgeWatchLimited) return limited(error.retryAt);
      if (error instanceof ForgeWatchReadFailure) return fail(error.reason);
      postpone();
      throw error;
    }
  }
  private commit(row: WatchRow, reads: WatchReads) {
    const { db } = this.store;
    const { watch } = row.record;
    const outcome = db
      .transaction(
        (): WatchCommit =>
          commitWatchRead(db, {
            id: row.id,
            generation: watch.generation,
            reads,
            invalid: () => {
              const now = readWatch(db, row.id)?.record ?? row.record;
              const thread = readThread(db, watch.threadId);
              if (
                thread &&
                this.store.services.rollbacks.reserves(
                  threadDirectory(this.store, thread),
                  thread.id,
                )
              )
                return "postpone";
              return this.invalid(now);
            },
            file: (text, record) => this.file(record, text),
          }),
      )
      .immediate();
    if (outcome.kind === "postponed")
      postponeWatch(db, row.id, watch.generation, reads.through + WATCH_SCAN_MS);
    else if (outcome.kind === "committed") {
      this.store.sync.notify();
      if (outcome.wake)
        this.schedule?.(watch.threadId, v.parse(CommandIdSchema, outcome.wake.roundId));
    }
    this.committed?.({ ...outcome, watch });
  }
  private async slot<T>(run: () => Promise<T>) {
    if (this.running >= WATCH_GROUPS) await new Promise<void>((free) => this.waiting.push(free));
    this.running++;
    try {
      return await run();
    } finally {
      this.running--;
      this.waiting.shift()?.();
    }
  }
  async runDue() {
    if (this.stopped) return;
    const groups = new Map<string, WatchRow[]>();
    for (const row of activeWatches(this.store.db)) {
      const { repository, number } = row.record.watch.pull;
      const key = JSON.stringify([row.record.projectId, repository.host, repository.id, number]);
      groups.set(key, [...(groups.get(key) ?? []), row]);
    }
    await Promise.all(
      [...groups].map(([key, rows]) => {
        const flying = this.flights.get(key);
        if (flying) return flying;
        const work = this.slot(() => this.pollGroup(rows))
          .catch((error) => console.error("Pull request watch failed", error))
          .finally(() => {
            if (this.flights.get(key) === work) this.flights.delete(key);
          });
        this.flights.set(key, work);
        return work;
      }),
    );
    this.reschedule();
  }
  nextDue() {
    const { db } = this.store;
    let due: number | null = null;
    for (const row of activeWatches(db)) {
      const { host } = row.record.watch.pull.repository;
      const account = row.accountId ?? knownForgeAccount(db, host, row.record.projectId);
      const limit = account ? readForgeRateLimit(db, host, account) : null;
      const at = Math.max(row.record.nextScanAt, limit?.until ?? 0);
      if (due === null || at < due) due = at;
    }
    return due;
  }
  private reschedule() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    const due = this.stopped ? null : this.nextDue();
    if (due === null) return;
    const wait = Math.min(Math.max(1_000, due - this.clock()), 2_147_483_647);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.runDue().catch((error) => console.error("Pull request watch failed", error));
    }, wait);
    this.timer.unref();
  }
  async recover() {
    await this.runDue();
  }
  stopReading() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    for (const free of this.waiting.splice(0)) free();
    return [...this.flights.values()];
  }
}

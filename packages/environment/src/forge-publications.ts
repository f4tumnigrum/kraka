import * as v from "valibot";
import {
  AttemptIdSchema,
  CommandIdSchema,
  REQUEST_METHODS,
  type AttemptId,
  type CommandId,
  type CommandReceipt,
  type ForgeProgress,
  type ForgePublish,
  type ForgePull,
  type ForgeRepository,
  type ForgeUnavailableReason,
  type PrincipalId,
  type ThreadId,
  type ThreadPullLink,
} from "@kraka/protocol";
import { readPublicationPreflight, type CheckoutLease } from "./branch-operations";
import { checkCommand, recordCommand, type LocalActor } from "./command-receipts";
import { readThread, type FirstSendStore } from "./first-send-store";
import { readManaged, saveManaged } from "./worktree-storage";
import {
  advancePublication,
  recoverPublication,
  registerPublication,
  sameForgeRepository,
  type GitPreflight,
  type PublicationBook,
  type PublicationDispatch,
  type PublicationEvent,
  type PullLookup,
} from "./forge";
import {
  freezePublication,
  readBranchProof,
  readCheckoutFacts,
  readCommitProof,
  runPublicationGit,
  type GitOutcome,
} from "./forge-git-steps";
import { publishRequestProblem } from "./forge-marker";
import {
  advanceStoredPublication,
  dropPullSchedule,
  grantRepositoryReader,
  insertPublication,
  linkThreadPull,
  publicationExists,
  readForgeRateLimit,
  readPublication,
  readPullSchedule,
  readPullThreadLinks,
  readsRepository,
  readThreadPullLinks,
  saveForgeRateLimit,
  savePullSchedule,
  saveStepProof,
  scheduledPulls,
  type PublicationRecord,
} from "./forge-publication-store";
import { scopedPullDriver, type PullDetail, type ScopedPullDriver } from "./forge-pulls";
import {
  FORGE_RECHECK_INTERVAL_MS,
  planPullVerification,
  type PullVerificationSchedule,
} from "./forge-recovery";

type Step = keyof ForgeProgress["steps"];
type GitStep = Exclude<Step, "pullRequest">;
type StepState = ForgeProgress["steps"][Step];
const order = ["branch", "commit", "push", "pullRequest"] as const;
/** Sent after the transaction that changed this step has committed. */
export type PublicationSignal = {
  operation: CommandId;
  step: Step;
  kind: StepState["kind"];
  attemptId: AttemptId | null;
};
/** A worker reaches this after its Git or HTTPS call returned and before it saves the result. */
export type PublicationHold = {
  operation: CommandId;
  attemptId: AttemptId;
  step: Step;
  outcome: "proof" | "refused" | "lost";
};
type Failure = { reason: ForgeUnavailableReason | "notFound" | "repositoryChanged" } & {
  retryAt?: number | null;
};
type Pause = NonNullable<PullVerificationSchedule["paused"]>;
const pauses: Partial<Record<Failure["reason"], Pause>> = {
  loginExpired: "credentialInvalid",
  notLoggedIn: "credentialInvalid",
  toolMissing: "credentialInvalid",
  forbidden: "authorizationRevoked",
  notVisible: "authorizationRevoked",
  hostNotConfigured: "authorizationRevoked",
  notFound: "authorizationRevoked",
  repositoryChanged: "authorizationRevoked",
};
const attempt = () => v.parse(AttemptIdSchema, crypto.randomUUID());
const accepted = (commandId: CommandId, operation: ForgeProgress): CommandReceipt => ({
  kind: "accepted",
  commandId,
  result: { kind: "forgeOperation", operation },
});
function reject(
  commandId: CommandId,
  kind: "notFound" | "invalidState" | "idConflict" | "crossRepository",
): CommandReceipt {
  return { kind: "rejected", commandId, failure: { kind } };
}
/** The preflight names its own fixed reasons. Anything else is reported without its text. */
function preflightProblem(error: unknown) {
  return error instanceof Error && /^publication\.[A-Za-z]+$/.test(error.message)
    ? error.message
    : "preflightFailed";
}
function nextStep(book: PublicationBook) {
  return order.find((step) => !["done", "skipped"].includes(book.progress.steps[step].kind));
}
function unfinished(book: PublicationBook) {
  const states = order.map((step) => book.progress.steps[step].kind);
  return !states.includes("failed") && states.some((kind) => kind !== "done" && kind !== "skipped");
}

/** Owns every publication book of this environment and the one worker that may advance each. */
export class ForgePublications {
  clock: () => number = Date.now;
  observer: ((signal: PublicationSignal) => void) | undefined;
  hold: ((point: PublicationHold) => Promise<void>) | undefined;
  /** Why a step stayed where it was. The reason is fixed text and never quotes Git or GitHub. */
  stalled: ((operation: CommandId, step: Step, reason: string) => void) | undefined;
  private readonly active = new Map<CommandId, Promise<void>>();
  private readonly reads = new Map<CommandId, Promise<void>>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;
  constructor(private readonly store: FirstSendStore) {}

  /** Keeps one timer on the earliest stored verification deadline. */
  private reschedule() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    const due = this.stopped ? null : this.nextDue();
    if (due === null) return;
    // setTimeout holds at most 2^31-1 ms. A longer wait is planned again when it fires.
    const wait = Math.min(Math.max(0, due - this.clock()), 2_147_483_647);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.runDue().then(
        () => this.reschedule(),
        () => this.reschedule(),
      );
    }, wait);
    this.timer.unref();
  }
  /** Ends the timer and starts no new worker. The caller awaits the work still in flight. */
  stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    return [...this.active.values(), ...this.reads.values()];
  }

  /** Freezes a new intent or returns the book already kept for this command. */
  async publish({
    actor,
    commandId,
    request,
  }: {
    actor: LocalActor;
    commandId: CommandId;
    request: ForgePublish;
  }): Promise<CommandReceipt> {
    const { db } = this.store;
    const method = REQUEST_METHODS.publishForge;
    const target = { kind: "thread", threadId: request.threadId } as const;
    const context = { actor, transaction: this.store, commandId };
    const checked = checkCommand(context, method, request, target);
    if (checked.receipt?.kind === "rejected") return checked.receipt;
    const existing = readPublication(db, commandId);
    if (existing) return this.again(actor, commandId, request, existing);
    if (checked.receipt) return checked.receipt;
    if (publicationExists(db, commandId)) return reject(commandId, "idConflict");
    const thread = readThread(db, request.threadId);
    if (!thread || thread.projectId !== request.projectId) return reject(commandId, "notFound");
    if (
      thread.worktreeId !== request.worktreeId ||
      !thread.directory ||
      publishRequestProblem(request)
    )
      return reject(commandId, "invalidState");
    const directory = {
      kind: "thread",
      threadId: thread.id,
      directoryId: thread.directory.directoryId,
      generation: thread.directory.generation,
    } as const;
    const read = await this.store.services.forge.withGitHubAccount(
      { actor, projectId: request.projectId },
      async ({ repository }) => {
        if (
          !sameForgeRepository(repository, request.source.repository) ||
          !sameForgeRepository(repository, request.target.repository)
        )
          return { kind: "rejected", reason: "crossRepository" } as const;
        const frozen = await this.store.services.branches
          .withCheckoutLease(
            { actor, target: directory, expectedGeneration: directory.generation },
            (checkout) => freezePublication(checkout, request, repository),
          )
          .catch(() => null);
        return frozen
          ? { ...frozen, repository }
          : ({ kind: "rejected", reason: "invalidState" } as const);
      },
    );
    if (read.kind !== "completed")
      return reject(commandId, read.kind === "notFound" ? "notFound" : "invalidState");
    const frozen = read.value;
    if (frozen.kind === "rejected") return reject(commandId, frozen.reason);
    const registered = registerPublication(
      null,
      { ...request, owner: actor.id, repository: frozen.repository },
      commandId,
      request,
      frozen.intent,
    );
    if (registered.kind === "rejected")
      return reject(
        commandId,
        registered.reason === "crossRepository" ? "crossRepository" : "invalidState",
      );
    const { book } = registered;
    const round = db
      .query<{ id: string }, [string]>(
        "SELECT id FROM rounds WHERE json_extract(data,'$.threadId')=? ORDER BY rowid DESC LIMIT 1",
      )
      .get(thread.id);
    // The receipt, the frozen book and its sync position commit together.
    const receipt = recordCommand(context, method, request, target, () => {
      insertPublication(
        db,
        {
          book,
          threadId: thread.id,
          projectId: thread.projectId,
          round: round?.id ?? "",
          repository: frozen.repository,
          target: directory,
        },
        this.store.sync.advanceClock(),
        unfinished(book),
      );
      grantRepositoryReader(db, actor.id, thread.projectId, frozen.repository);
      return { kind: "forgeOperation", operation: book.progress };
    });
    void this.kick(commandId);
    return receipt;
  }
  private again(
    actor: LocalActor,
    commandId: CommandId,
    request: ForgePublish,
    record: PublicationRecord,
  ) {
    const same = registerPublication(
      record.book,
      { ...request, owner: actor.id, repository: record.repository },
      commandId,
      request,
      record.book.intent,
    );
    if (same.kind === "rejected")
      return reject(
        commandId,
        same.reason === "crossRepository" ? "crossRepository" : "idConflict",
      );
    // Resending the original command is the manual check. It joins any work already in flight.
    void this.kick(commandId, true);
    return accepted(commandId, record.book.progress);
  }
  private visible(principal: PrincipalId, record: PublicationRecord) {
    return (
      record.book.owner === principal ||
      readsRepository(this.store.db, principal, record.projectId, record.repository)
    );
  }
  /** The committed book. This never calls Git or GitHub. */
  read(actor: Pick<LocalActor, "id">, threadId: ThreadId, operationId: CommandId) {
    const record = readPublication(this.store.db, operationId);
    return record && record.threadId === threadId && this.visible(actor.id, record)
      ? record.book.progress
      : null;
  }
  /** Books of one thread whose committed position lies in (after, through]. */
  changedFor(threadId: ThreadId, after: string, through: string, principal: PrincipalId) {
    return this.store.db
      .query<{ operation: string }, [string, string, string]>(
        "SELECT operation FROM publication_state WHERE thread=? AND CAST(changed AS INTEGER)>CAST(? AS INTEGER) AND CAST(changed AS INTEGER)<=CAST(? AS INTEGER) ORDER BY CAST(changed AS INTEGER)",
      )
      .all(threadId, after, through)
      .flatMap((row) => {
        const record = readPublication(this.store.db, row.operation);
        return record && this.visible(principal, record) ? [record.book.progress] : [];
      });
  }
  private allowed(actor: Pick<LocalActor, "allows">, threadId: ThreadId) {
    return actor.allows("thread.view", { kind: "thread", threadId });
  }
  linksForThread(actor: Pick<LocalActor, "allows">, threadId: ThreadId): ThreadPullLink[] {
    return this.allowed(actor, threadId) ? readThreadPullLinks(this.store.db, threadId) : [];
  }
  threadsForPull(actor: Pick<LocalActor, "allows">, pull: ForgePull): ThreadPullLink[] {
    return readPullThreadLinks(this.store.db, pull).filter((link) =>
      this.allowed(actor, link.threadId),
    );
  }

  /** Authority was checked when the intent was admitted. The worker outlives the device session. */
  private actor(record: PublicationRecord): LocalActor {
    return {
      id: record.book.owner,
      environmentId: this.store.writer.environmentId,
      allows: () => true,
    };
  }
  private kick(operation: CommandId, manual = false) {
    const running = this.active.get(operation);
    if (running || this.stopped) return running ?? Promise.resolve();
    const work = this.run(operation, manual)
      .catch((error) => console.error("Publication worker failed", error))
      .finally(() => {
        if (this.active.get(operation) === work) this.active.delete(operation);
      });
    this.active.set(operation, work);
    return work;
  }
  private async run(operation: CommandId, manual: boolean) {
    for (let turn = 0; turn < 12; turn++) {
      const record = readPublication(this.store.db, operation);
      const step = record && nextStep(record.book);
      if (!record || !step) return;
      const { kind } = record.book.progress.steps[step];
      if (kind !== "waiting" && kind !== "verify") return;
      let advanced: boolean;
      if (step !== "pullRequest")
        advanced =
          kind === "waiting"
            ? await this.issueGit(record, step)
            : await this.reconcileGit(record, step);
      else if (kind === "waiting") advanced = await this.preparePull(record);
      else {
        await this.verifyPull(operation, manual);
        return;
      }
      if (!advanced) return;
    }
  }
  /** Saves the next book over the revision it came from, with the evidence that belongs to it. */
  private save(
    record: PublicationRecord,
    book: PublicationBook,
    attemptId: AttemptId | null,
    extra?: () => void,
  ) {
    const { db } = this.store;
    const operation = book.progress.commandId;
    const before = record.book.progress.steps,
      after = book.progress.steps;
    const saved = db.transaction(() => {
      const position = this.store.sync.advanceClock();
      if (
        !advanceStoredPublication(db, operation, record.revision, book, position, unfinished(book))
      )
        return false;
      for (const step of order) {
        const state = after[step];
        if (state.kind === "done" && before[step].kind !== "done" && attemptId)
          saveStepProof(
            db,
            this.store.writer.environmentId,
            record,
            operation,
            attemptId,
            state.proof,
          );
      }
      const pull = after.pullRequest;
      if (pull.kind !== "verify") dropPullSchedule(db, operation);
      else if (before.pullRequest.kind !== "verify")
        savePullSchedule(db, {
          commandId: operation,
          attemptId: pull.attemptId,
          host: book.progress.request.source.repository.host,
          accountId: record.accountId ?? "unverified",
          nextCheckAt: this.clock(),
          paused: null,
        });
      extra?.();
      return true;
    })();
    if (!saved) return false;
    this.store.sync.notify();
    for (const step of order) {
      const state = after[step];
      if (!Bun.deepEquals(before[step], state))
        this.observer?.({
          operation,
          step,
          kind: state.kind,
          attemptId: "attemptId" in state ? state.attemptId : attemptId,
        });
    }
    return true;
  }
  private async lease(
    record: PublicationRecord,
    step: Step,
    run: (checkout: CheckoutLease) => Promise<void>,
  ) {
    const operation = record.book.progress.commandId;
    try {
      const held = await this.store.services.branches.withCheckoutLease(
        {
          actor: this.actor(record),
          target: record.target,
          expectedGeneration: record.target.generation,
        },
        async (checkout) => {
          await run(checkout);
          return true;
        },
      );
      if (!held) this.stalled?.(operation, step, "checkoutUnavailable");
    } catch {
      // The step stays where its last committed transition left it.
      this.stalled?.(operation, step, "leaseFailed");
    }
  }
  /** Fresh readings for one step, taken while the checkout lease is held. */
  private async observe(
    checkout: CheckoutLease,
    step: GitStep,
    book: PublicationBook,
  ): Promise<GitPreflight | null> {
    const { request, commandId } = book.progress;
    try {
      const seen = await readPublicationPreflight({
        lease: checkout,
        step,
        request,
        intent: book.intent,
      });
      // The branch reading says the requested ref is absent. Its branch is that ref in the
      // repository actually read, not the branch still checked out before creation.
      return seen.step === "branch"
        ? { ...seen, branch: { repository: seen.branch.repository, name: request.source.name } }
        : seen;
    } catch (error) {
      this.stalled?.(commandId, step, preflightProblem(error));
      return null;
    }
  }
  private async issueGit(record: PublicationRecord, step: GitStep) {
    const { book } = record;
    const { commandId } = book.progress;
    let done = false;
    await this.lease(record, step, async (checkout) => {
      const seen = await this.observe(checkout, step, book);
      if (!seen) return;
      const attemptId = attempt();
      const issued = advancePublication(book, { kind: "issue", commandId, attemptId, seen });
      if (issued.kind !== "ok") this.stalled?.(commandId, step, issued.reason);
      if (issued.kind !== "ok" || !this.save(record, issued.book, attemptId)) return;
      done = issued.dispatch
        ? await this.perform(
            checkout,
            commandId,
            attemptId,
            issued.dispatch,
            seen.branch.repository,
          )
        : issued.book.progress.steps[step].kind === "done";
    });
    return done;
  }
  /** A managed checkout stays usable only while its claim names the branch Git has checked out. */
  private async adoptBranch(checkout: CheckoutLease, request: ForgePublish) {
    const { binding } = checkout.binding;
    try {
      const { symbolic } = await readCheckoutFacts(checkout, request);
      if (binding.kind !== "managedWorktree" || !symbolic?.startsWith("refs/heads/")) return;
      const managed = readManaged(this.store.db, binding.worktreeId);
      const branch = symbolic.slice("refs/heads/".length);
      if (!managed || managed.claim.generation !== binding.generation) return;
      if (managed.claim.branch === branch) return;
      managed.claim = { ...managed.claim, branch };
      saveManaged(this.store.db, managed);
    } catch {
      // The step result below still records what Git reported.
    }
  }
  private async perform(
    checkout: CheckoutLease,
    operation: CommandId,
    attemptId: AttemptId,
    dispatch: PublicationDispatch,
    repository: ForgeRepository,
  ) {
    if (dispatch.action === "createPullRequest") return false;
    const step =
      dispatch.action === "commit" || dispatch.action === "push" ? dispatch.action : "branch";
    const issued = readPublication(this.store.db, operation);
    if (!issued) return false;
    const { request } = issued.book.progress;
    let outcome: GitOutcome;
    try {
      outcome = await runPublicationGit(
        checkout,
        { request, intent: issued.book.intent },
        dispatch,
        repository,
      );
    } catch {
      outcome = { kind: "lost", reason: "workerInterrupted" };
    }
    if (step === "branch") await this.adoptBranch(checkout, request);
    await this.hold?.({ operation, attemptId, step, outcome: outcome.kind });
    const record = readPublication(this.store.db, operation);
    if (!record) return false;
    const ticket = { commandId: operation, attemptId };
    let next = advancePublication(
      record.book,
      outcome.kind === "proof"
        ? { ...ticket, kind: "proof", proof: outcome.proof }
        : { ...ticket, kind: outcome.kind, step, reason: outcome.reason },
    );
    // Evidence that does not match the frozen intent proves nothing either way.
    if (next.kind !== "ok" && outcome.kind === "proof")
      next = advancePublication(record.book, {
        ...ticket,
        kind: "lost",
        step,
        reason: "proofMismatch",
      });
    return (
      next.kind === "ok" &&
      this.save(record, next.book, attemptId) &&
      next.book.progress.steps[step].kind === "done"
    );
  }
  /** Runs only after the old writer is fenced: this process holds the writer lock and the checkout lease. */
  private async reconcileGit(record: PublicationRecord, step: GitStep) {
    const { book } = record;
    const { request, commandId } = book.progress;
    const state = book.progress.steps[step];
    if (state.kind !== "verify") return false;
    const ticket = { commandId, attemptId: state.attemptId };
    let done = false;
    await this.lease(record, step, async (checkout) => {
      const seen = await this.observe(checkout, step, book);
      if (!seen) return;
      const { repository } = seen.branch;
      const pinned = { request, intent: book.intent };
      const proof =
        step === "branch"
          ? await readBranchProof(checkout, repository)
          : step === "commit"
            ? await readCommitProof(checkout, pinned, repository)
            : null;
      const settled = proof && advancePublication(book, { ...ticket, kind: "reconcile", proof });
      if (settled?.kind === "ok") {
        done = this.save(record, settled.book, state.attemptId);
        return;
      }
      const nextAttemptId = attempt();
      let event: PublicationEvent = { ...ticket, kind: "retryGitAfterFence", seen, nextAttemptId };
      if (seen.step === "branch") {
        const facts = await readCheckoutFacts(checkout, request);
        if (facts.ref && facts.head)
          event = {
            ...ticket,
            kind: "finishCheckoutAfterFence",
            worktreeId: seen.worktreeId,
            nextAttemptId,
            branch: { repository, name: request.source.name },
            startedAt: facts.ref,
            checkoutParent: facts.head,
          };
      }
      const retry = advancePublication(book, event);
      if (retry.kind !== "ok") return;
      const reissued = !!retry.dispatch;
      if (!this.save(record, retry.book, reissued ? nextAttemptId : state.attemptId)) return;
      done = retry.dispatch
        ? await this.perform(checkout, commandId, nextAttemptId, retry.dispatch, repository)
        : retry.book.progress.steps[step].kind === "done";
    });
    return done;
  }

  private github<T>(record: PublicationRecord, run: (driver: ScopedPullDriver) => Promise<T>) {
    return this.store.services.forge.withGitHubAccount(
      { actor: this.actor(record), projectId: record.projectId, repository: record.repository },
      (context) => run(scopedPullDriver(context, this.clock)),
    );
  }
  private limit(host: string, accountId: string, failure: Failure | null) {
    if (failure?.reason !== "rateLimited") return;
    const now = this.clock();
    const bound = failure.retryAt ?? null;
    saveForgeRateLimit(this.store.db, {
      host,
      accountId,
      until: bound !== null && bound > now ? bound : now + FORGE_RECHECK_INTERVAL_MS,
    });
    this.reschedule();
  }
  private settlePull(
    record: PublicationRecord,
    book: PublicationBook,
    attemptId: AttemptId,
    origin: "created" | "existing" | "recovered",
    detail: PullDetail | undefined,
  ) {
    const step = book.progress.steps.pullRequest;
    if (step.kind !== "done") return false;
    const { proof } = step;
    const now = this.clock();
    const { repository } = proof.target;
    return this.save(record, book, attemptId, () => {
      linkThreadPull(this.store.db, {
        threadId: record.threadId,
        pull: { repository, number: proof.number },
        projectId: record.projectId,
        url: detail?.url ?? `https://${repository.host}/`,
        source: proof.source,
        target: proof.target,
        title: detail?.title ?? book.progress.request.pullRequest?.title ?? "",
        repositoryName: detail?.repositoryName ?? repository.id,
        lastState: proof.state,
        checkedAt: now,
        linkedAt: now,
        origin,
        commandId: book.progress.commandId,
      });
    });
  }
  private async preparePull(record: PublicationRecord) {
    const { book } = record;
    const { request, commandId } = book.progress;
    const prepare = (lookup: PullLookup, attemptId: AttemptId) =>
      advancePublication(book, { kind: "preparePull", commandId, attemptId, lookup });
    const read = await this.github(record, async (driver) => {
      const listing = await driver.findPulls(request, false);
      this.limit(driver.repository.host, driver.accountId, listing.failure);
      const attemptId = attempt();
      const prepared = prepare(listing.lookup, attemptId);
      if (prepared.kind !== "ok") return false;
      const step = prepared.book.progress.steps.pullRequest;
      if (step.kind === "done")
        return this.settlePull(
          record,
          prepared.book,
          attemptId,
          "existing",
          listing.details.get(step.proof.number),
        );
      const { dispatch } = prepared;
      if (dispatch?.action !== "createPullRequest") {
        if (!Bun.deepEquals(prepared.book, book)) this.save(record, prepared.book, null);
        return false;
      }
      // Only the transaction that stored this attempt as issued may send the one POST.
      const issued = this.save(record, prepared.book, attemptId, () =>
        this.store.db.run("UPDATE publication_state SET account=? WHERE operation=?", [
          driver.accountId,
          commandId,
        ]),
      );
      if (!issued) return false;
      const created = await driver
        .createPull(dispatch)
        .catch(() => ({ kind: "unknown", reason: "workerInterrupted", failure: null }) as const);
      if (created.kind === "created")
        this.store.db.run("UPDATE publication_state SET known_creation=? WHERE operation=?", [
          JSON.stringify({
            commandId,
            attemptId,
            number: created.match.number,
            source: created.match.source,
            target: created.match.target,
            publicationHead: book.intent.tip,
          }),
          commandId,
        ]);
      else if (created.kind === "unknown")
        this.limit(driver.repository.host, driver.accountId, created.failure);
      await this.hold?.({
        operation: commandId,
        attemptId,
        step: "pullRequest",
        outcome:
          created.kind === "created" ? "proof" : created.kind === "refused" ? "refused" : "lost",
      });
      const now = readPublication(this.store.db, commandId);
      if (!now) return false;
      const ticket = { commandId, attemptId };
      if (created.kind === "created") {
        const settled = advancePublication(now.book, {
          ...ticket,
          kind: "proof",
          proof: {
            ...created.match,
            step: "pullRequest",
            origin: "created",
            evidence: "createReply",
            publicationHead: book.intent.tip,
          },
        });
        if (settled.kind === "ok")
          return this.settlePull(now, settled.book, attemptId, "created", created.detail);
      }
      const next = advancePublication(now.book, {
        ...ticket,
        step: "pullRequest",
        ...(created.kind === "refused"
          ? { kind: "refused", reason: created.reason }
          : {
              kind: "lost",
              reason: created.kind === "created" ? "replyMismatch" : created.reason,
            }),
      });
      if (next.kind === "ok") this.save(now, next.book, attemptId);
      return false;
    });
    if (read.kind !== "completed") {
      // Nothing could be listed, so nothing may be created.
      const blocked = prepare(
        { ...request, tip: null, scope: "open", complete: false, matches: [] },
        attempt(),
      );
      if (blocked.kind === "ok" && !Bun.deepEquals(blocked.book, book))
        this.save(record, blocked.book, null);
      return false;
    }
    if (!read.value) await this.verifyPull(commandId);
    return read.value;
  }
  /** One read at most is in flight for a command. A manual check joins it. */
  verifyPull(operation: CommandId, manual = false) {
    const flying = this.reads.get(operation);
    if (flying || this.stopped) return flying ?? Promise.resolve();
    const work = this.checkPull(operation, manual)
      .catch((error) => console.error("Pull verification failed", error))
      .finally(() => {
        if (this.reads.get(operation) === work) this.reads.delete(operation);
      });
    this.reads.set(operation, work);
    return work;
  }
  private pause(operation: CommandId, failure: Failure, host: string, accountId: string) {
    const { db } = this.store;
    this.limit(host, accountId, failure);
    const paused = pauses[failure.reason];
    const schedule = readPullSchedule(db, operation);
    if (paused && schedule) savePullSchedule(db, { ...schedule, paused });
  }
  private async checkPull(operation: CommandId, manual: boolean) {
    const { db } = this.store;
    const record = readPublication(db, operation);
    let schedule = readPullSchedule(db, operation);
    if (!record) {
      dropPullSchedule(db, operation);
      return;
    }
    const step = record.book.progress.steps.pullRequest;
    if (!schedule) return;
    const now = this.clock();
    if (manual && (schedule.paused !== null || schedule.nextCheckAt > now)) {
      // A person asked again: clear the pause and read as soon as the account's limit allows.
      schedule = { ...schedule, paused: null, nextCheckAt: Math.min(schedule.nextCheckAt, now) };
      savePullSchedule(db, schedule);
    }
    const plan = planPullVerification(
      record.book.progress,
      schedule,
      readForgeRateLimit(db, schedule.host, schedule.accountId),
      now,
    );
    if (plan.kind === "retired") {
      dropPullSchedule(db, operation);
      return;
    }
    if (plan.kind !== "read" || step.kind !== "verify") {
      this.reschedule();
      return;
    }
    const before = schedule;
    // The next deadline is durable before the one GET it pays for.
    const reserved = db.transaction(() => {
      if (!Bun.deepEquals(readPullSchedule(db, operation), before)) return false;
      savePullSchedule(db, plan.reservation);
      return true;
    })();
    this.reschedule();
    if (!reserved) return;
    const ticket = { commandId: operation, attemptId: step.attemptId };
    const { host, accountId } = schedule;
    const read = await this.github(record, async (driver) => {
      const listing = await driver.findPulls(
        record.book.progress.request,
        true,
        record.book.intent.tip,
      );
      if (listing.failure) this.pause(operation, listing.failure, host, driver.accountId);
      const current = readPublication(db, operation);
      if (!current) return;
      const settled = advancePublication(current.book, {
        ...ticket,
        kind: "reconcilePull",
        lookup: listing.lookup,
        ...(current.knownCreation ? { knownCreation: current.knownCreation } : {}),
      });
      if (settled.kind !== "ok") return;
      const after = settled.book.progress.steps.pullRequest;
      if (after.kind === "done")
        this.settlePull(
          current,
          settled.book,
          step.attemptId,
          "recovered",
          listing.details.get(after.proof.number),
        );
    });
    if (read.kind === "unavailable") this.pause(operation, read, host, accountId);
    else if (read.kind !== "completed")
      this.pause(operation, { reason: read.kind }, host, accountId);
  }
  /** Stops a verification from reading until a person checks again. */
  pauseVerification(operation: CommandId, paused: Pause) {
    const schedule = readPullSchedule(this.store.db, operation);
    if (schedule) savePullSchedule(this.store.db, { ...schedule, paused });
  }
  /** The earliest moment any unpaused verification may read, or null when none is waiting. */
  nextDue() {
    const { db } = this.store;
    let due: number | null = null;
    for (const operation of scheduledPulls(db)) {
      const schedule = readPullSchedule(db, operation);
      if (!schedule || schedule.paused !== null) continue;
      const limit = readForgeRateLimit(db, schedule.host, schedule.accountId);
      const at = Math.max(schedule.nextCheckAt, limit?.until ?? 0);
      if (due === null || at < due) due = at;
    }
    return due;
  }
  /** Lets every stored verification plan against the clock. Each reads at most once. */
  async runDue() {
    await Promise.all(scheduledPulls(this.store.db).map((operation) => this.verifyPull(operation)));
  }
  /** Called once this process holds the writer lock. An effect issued by the old writer is unknown until read back. */
  async recover() {
    const { db } = this.store;
    const rows = db
      .query<{ operation: string }, []>(
        "SELECT operation FROM publication_state WHERE unfinished=1 ORDER BY rowid",
      )
      .all();
    const work: Promise<void>[] = [];
    for (const row of rows) {
      const operation = v.parse(CommandIdSchema, row.operation);
      const record = readPublication(db, operation);
      if (!record) continue;
      const recovered = recoverPublication(record.book);
      if (!Bun.deepEquals(recovered, record.book)) this.save(record, recovered, null);
      work.push(this.kick(operation));
    }
    await Promise.all(work);
    await this.runDue();
    this.reschedule();
  }
}

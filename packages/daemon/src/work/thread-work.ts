import { AccountQuota } from "../executor/account-quota";
import { PreviewHostManager } from "../preview/preview-host";
import type { DevelopmentPortDiscovery } from "../preview/port-discovery";
import { ceilingOn } from "../connection/access-ceiling";
import { prepareForkSession } from "../executor/fork-session";
import { registerRecovery, draining } from "../writer-features/lifecycle";
import { openAccessHost } from "../connection/access";
import { threadConnection } from "../connection/thread-connection";
import type { WriterServices } from "../signed-requests/context";
import { wireDrivers } from "./writer-drivers";
import { writerProbe } from "./writer-probe";
import type { WriterSetup } from "./writer-setup";
import type { ExecutorInstances, ExecutorSelection } from "../executor/executor-instances";
import { dispatchExecutor, reconcileExecutor, resumeBinding } from "../executor/durable-executor";
import type { DispatchWriter, PreparedSession } from "../executor/executor-dispatch";
import {
  acceptFirstInput,
  type OrdinaryStops,
  savedBinding,
  pendingFork,
  recordCommand,
  prepareClaim,
  restoreForInput,
  restoreScratch,
  readManaged,
  selectionSweepMs,
  type Managed,
  type LocalActor,
  applyInputCommand,
  advanceQueue,
  type ExecutorSession,
  type EnvironmentStore,
  firstPending,
  loadQueue,
  type ProviderAdapter,
  type RecoveryScope,
  readMessage,
  readReceipt,
  readRound,
  readThread,
  GitStatusCache,
  projectDirectory,
  setRoundPhase,
  threadDirectory,
} from "@kraka/environment";
import {
  InstancePermissionSchema,
  type PermissionMode,
  type CommandId,
  AttemptIdSchema,
  type CommandReceipt,
  REQUEST_METHODS,
  type Round,
  type RoundId,
  type ExecutorTurnUpdate,
  type SignedRequest,
  type ThreadId,
} from "@kraka/protocol";
import * as v from "valibot";
import {
  type ActiveSteers,
  dispatchReplay,
  inspectOriginalInput,
} from "../executor/durable-replay";
export type ReplayWriter<H extends object> = {
  adapter: ProviderAdapter<"replay", H>;
  expectedText: string;
  modelId: string;
  recovery?: RecoveryScope;
  confirmFencedAbsence?: (id: import("@kraka/protocol").DeliveryId) => Promise<boolean>;
} | null;
export function threadWork<H extends object>(
  transaction: EnvironmentStore,
  authHost: Awaited<ReturnType<typeof openAccessHost>>,
  // A writer started for a local owner passes that owner's own permissions. The other writers
  // pass only the owner's identity, and every permission comes from the access store.
  actor: Pick<LocalActor, "id"> & Partial<Pick<LocalActor, "allows">>,
  // What the writer features built on this store. The work uses them and does not build them.
  features: {
    executors: ExecutorInstances;
    stops: OrdinaryStops;
    portDiscovery: DevelopmentPortDiscovery;
  },
  replay: ReplayWriter<H>,
  setup?: WriterSetup,
  // The durable writer's own read subscriptions follow the queue. No one else passes this.
  queueChanged?: (threadId: ThreadId) => void,
) {
  const { executors, stops, portDiscovery } = features;
  stops.resumePending();
  const probe = writerProbe(setup?.probe);
  const accountQuota = new AccountQuota(
    transaction,
    executors,
    setup?.clocks?.quota,
    transaction.services.accountUsage,
  );
  const previewHosts = new PreviewHostManager(
    transaction.writer.stateDirectory,
    (host, generation, runtime, profileId) =>
      transaction.services.developmentPreviews.registerHost(host, generation, runtime, profileId),
    (host, generation, profileId) =>
      transaction.services.developmentPreviews.removeHost(host, generation, profileId),
    setup?.options?.previewRoutes,
  );
  const prepared = new Map<RoundId, PreparedSession>();
  const toolHost = wireDrivers({
    store: transaction,
    access: authHost,
    actor,
    executors,
    stops,
    previewHosts,
    portDiscovery,
    schedule,
    resume: (claim) => resume(claim),
    accepting: () => accepting,
    prepared,
    barrier: probe.checkoutMove,
  });
  const gitStatusCache = new GitStatusCache(Date.now, probe.gitProcess);
  const turns = new Map<string, Promise<void>>();
  const controller = new AbortController();
  transaction.services.captures.signal = controller.signal;
  const sweep = () =>
    transaction.db.run("DELETE FROM worktree_selections WHERE expires<=?", [Date.now()]);
  sweep();
  const preparing = new Map<string, Promise<void>>();
  function resume(m: Managed, retry = false) {
    const id = m.claim.worktreeId;
    const pending = preparing.get(id);
    if (pending) return pending;
    const run = Bun.sleep(0)
      .then(() => prepareClaim({ claim: m, transaction, hook: probe.preparation, retry }))
      .then(() => {
        if (accepting) schedule(m.claim.threadId, m.firstCommand);
      })
      .finally(() => preparing.delete(id));
    preparing.set(id, run);
    return run;
  }
  const recovering = new Map<ThreadId, Promise<boolean>>();
  /** Sessions resumed on a service that still runs the round and still holds a request of it. */
  const reattached = new Map<RoundId, { session: ExecutorSession; selection: ExecutorSelection }>();
  /**
   * Decides whether a resumed session takes its round back. Every waiting request must be one the
   * family declares live-only, recorded on the same running external service, for the same
   * instance, family, attempt and native session, and still listed by that service. A request
   * that fails any of these expires as it always has.
   */
  function takeBack(round: Round, selection: ExecutorSelection, session: ExecutorSession) {
    const held = transaction.services.todos.held(round.id),
      service = session.view.service?.() ?? null,
      declared = selection.probe.declaration.requests;
    const live = held.filter(({ todo, binding }) => {
      const route =
        todo.state.kind === "open" && todo.state.route.kind === "live" ? todo.state.route : null;
      return (
        !!route &&
        todo.body.kind !== "secret" &&
        declared[todo.body.kind].afterSessionLoss === "liveOnly" &&
        !!service &&
        binding.service === service &&
        binding.instanceId === session.instanceId &&
        binding.family === session.family &&
        binding.attemptId === round.attempt.attemptId &&
        route.sessionId === session.nativeSessionId &&
        session.view.requestOpen?.(route.requestId) === true
      );
    });
    transaction.services.todos.expireHeld(
      round.id,
      held.flatMap((row) => (live.includes(row) ? [] : [row.todo.id])),
    );
    if (!live.length) return false;
    reattached.set(round.id, { session, selection });
    return true;
  }
  function recoverRoot(threadId: ThreadId, roundId: RoundId) {
    const active = recovering.get(threadId);
    if (active) return active;
    const recover = async () => {
      try {
        const reg = executors.forThread(threadId),
          thread = readThread(transaction.db, threadId);
        if (!thread || !reg) return false;
        const selection = await executors.resolve(reg, actor.id, thread),
          round = readRound(transaction.db, roundId);
        return (
          !!(selection && round && accepting) &&
          (await reconcileExecutor(
            transaction,
            round,
            selection,
            () =>
              accepting &&
              executors.current(selection.reg.instanceId, actor.id, selection.cwd)?.snapshot ===
                selection.snapshot &&
              threadDirectory(transaction, thread) === selection.cwd,
            stops,
            (session) => takeBack(round, selection, session),
          ))
        );
      } finally {
        // A request whose round was not taken back ends with the session that held its callback.
        if (!reattached.has(roundId)) transaction.services.todos.expireHeld(roundId);
      }
    };
    const work = recover().finally(() => recovering.delete(threadId));
    recovering.set(threadId, work);
    return work;
  }
  function discardPrepared(roundId: RoundId) {
    const session = prepared.get(roundId);
    prepared.delete(roundId);
    if (session?.opened.kind === "ok") {
      const closing = session.opened.value.close("restart");
      executors.active.add(closing);
      void closing.finally(() => executors.active.delete(closing)).catch(() => {});
    }
  }
  transaction.onQueueChanged = (threadId) =>
    queueMicrotask(() => {
      queueChanged?.(threadId);
      for (const [roundId, session] of prepared) {
        const round = readRound(transaction.db, roundId);
        if (
          round?.threadId === threadId &&
          (round.attempt.phase.kind !== "filed" ||
            round.attempt.phase.gate !== "eligible" ||
            session.opened.kind !== "ok" ||
            session.opened.value.attemptId !== round.attempt.attemptId)
        )
          discardPrepared(roundId);
      }
    });
  const opening = new Map<ThreadId, Promise<CommandReceipt>>();
  function sendInput(
    sender: LocalActor,
    command: Extract<SignedRequest, { method: "input.send" }>,
  ) {
    const threadId = command.payload.threadId;
    if (!executors.forThread(threadId)) return fileInput(sender, command);
    const work = (opening.get(threadId) ?? Promise.resolve())
      .catch(() => {})
      .then(async () => {
        const target = { kind: "thread" as const, threadId },
          ctx = { actor: sender, commandId: command.commandId, transaction };
        let prior = savedBinding(transaction, threadId);
        const thread = readThread(transaction.db, threadId),
          reg = executors.forThread(threadId);
        if (
          !prior ||
          !thread ||
          !reg ||
          !sender.allows("thread.send", target) ||
          readReceipt(transaction.db, sender.id, command.commandId)
        )
          return fileInput(sender, command);
        const refuse = () =>
          recordCommand(ctx, REQUEST_METHODS.sendInput, command.payload, target, () => ({
            kind: "rejected",
            commandId: command.commandId,
            failure: { kind: "invalidState" },
          }));
        let queue = loadQueue(transaction, threadId, true);
        const head = firstPending(queue.rows);
        if (head?.attempt.phase.kind === "unobserved") {
          if (!(await recoverRoot(threadId, head.id))) {
            // A round taken back on its running service continues on the thread's own turn.
            if (reattached.has(head.id)) schedule(threadId, command.commandId);
            return refuse();
          }
          prior = savedBinding(transaction, threadId);
          if (!prior) return refuse();
          queue = loadQueue(transaction, threadId, true);
        }
        if (
          queue.rows.some((r) => r.attempt.phase.kind !== "closing") ||
          !threadDirectory(transaction, thread)
        )
          return fileInput(sender, command);
        const s = await executors.resolve(reg, actor.id, thread);
        if (!accepting || !s || s.probe.bindingContext !== prior.context) return refuse();
        const attempt = v.parse(AttemptIdSchema, crypto.randomUUID());
        const candidate = await resumeBinding(s, prior.nativeSessionId, prior.epoch, attempt);
        if (candidate.opened.kind === "rejected") return refuse();
        let retained = false;
        try {
          if (
            !accepting ||
            threadDirectory(transaction, thread) !== s.cwd ||
            !Bun.deepEquals(savedBinding(transaction, threadId), prior) ||
            executors.current(s.reg.instanceId, actor.id, s.cwd)?.snapshot !== s.snapshot
          )
            return refuse();
          const receipt = await fileInput(sender, command, attempt);
          if (
            receipt.kind === "accepted" &&
            receipt.result.kind === "inputScheduled" &&
            receipt.result.attemptId === attempt
          ) {
            prepared.set(receipt.result.roundId, candidate);
            retained = true;
          }
          return receipt;
        } finally {
          if (!retained) await candidate.opened.value.close("restart");
        }
      });
    opening.set(threadId, work);
    void work
      .finally(() => {
        if (opening.get(threadId) === work) opening.delete(threadId);
      })
      .catch(() => {});
    return work;
  }
  const fileInput = (
    actor: LocalActor,
    command: Extract<SignedRequest, { method: "input.send" }>,
    preparedAttempt?: import("@kraka/protocol").AttemptId,
  ) => {
    const { threadId } = command.payload;
    // A removed Scratch directory comes back empty, in a new generation, before the queue reads it.
    if (
      actor.allows("thread.send", { kind: "thread", threadId }) &&
      restoreScratch(transaction.db, threadId, (thread) =>
        transaction.sync.record([{ objectType: "thread", value: thread }]),
      )
    )
      transaction.sync.notify();
    return restoreForInput(
      { actor, transaction, commandId: command.commandId },
      command.payload,
      (m) => resume(m),
      () =>
        applyInputCommand({
          actor,
          transaction,
          command,
          ...(preparedAttempt ? { preparedAttempt } : {}),
        }),
    );
  };
  let accepting = true;
  const steers: ActiveSteers = new Map();
  // What every dispatch of this writer is given. Only the round and its session differ.
  const dispatching: DispatchWriter = {
    store: transaction,
    signal: controller.signal,
    stops,
    steers,
    now: setup?.clocks?.quota?.clock.now,
    quota: accountQuota,
    usageCommitted: probe.usageCommitted,
    toolHost,
  };
  function steerInput(actor: LocalActor, cmd: Extract<SignedRequest, { method: "input.steer" }>) {
    const prior = readReceipt(transaction.db, actor.id, cmd.commandId);
    const receipt = applyInputCommand({
      actor,
      transaction,
      command: cmd,
      supportsSteer: (id) => steers.has(id),
    });
    if (!prior && receipt.kind === "accepted" && receipt.result.kind === "inputScheduled") {
      const r = receipt.result;
      if (cmd.payload.mode === "insertCurrent") {
        const input = readMessage(transaction.db, r.messageId);
        if (input)
          void steers
            .get(r.attemptId)?.(input, r.deliveryId)
            .catch(() => {});
      } else schedule(cmd.payload.threadId, cmd.commandId);
    }
    return receipt;
  }
  const inspections = new Map<ThreadId, Round[]>();
  let startupRecoveryPending = true;
  const recipients = new Map<
    RoundId,
    { readonly readyState: number; send(data: string): number }
  >();
  function schedule(threadId: ThreadId, commandId: CommandId) {
    if (turns.has(threadId) || !accepting) return;
    const pump = async () => {
      await probe.beforeDispatch(threadId);
      await transaction.services.captures.waitForRecovery(threadId);
      const pendingInspections = inspections.get(threadId);
      inspections.delete(threadId);
      if (replay && pendingInspections)
        for (const saved of pendingInspections) {
          if (!accepting) return;
          const round = readRound(transaction.db, saved.id);
          if (
            round?.attempt.attemptId !== saved.attempt.attemptId ||
            round.attempt.phase.kind !== "recovering" ||
            round.attempt.phase.action !== "inspectInput"
          )
            continue;
          try {
            await inspectOriginalInput(transaction, round, replay);
          } catch {
            /* A failed lookup leaves the original delivery pending. */
          }
        }
      while (accepting) {
        const queue = loadQueue(transaction, threadId);
        const head = firstPending(queue.rows);
        if (!head) return;
        const phase = head.attempt.phase;
        if (phase.kind === "closing") {
          const round = readRound(transaction.db, head.id);
          if (!round) return;
          await transaction.services.captures.finish(round, true);
          continue;
        }
        if (phase.kind === "unobserved" && phase.seen.kind === "root") {
          if (!reattached.has(head.id) && (await recoverRoot(threadId, head.id))) continue;
          const live = reattached.get(head.id);
          if (!live) return;
          reattached.delete(head.id);
          const round = readRound(transaction.db, head.id);
          if (!round || !accepting) {
            await live.session.close("restart");
            return;
          }
          // The same attempt and delivery continue. Nothing is dispatched again.
          await dispatchExecutor({
            ...dispatching,
            round,
            selection: live.selection,
            isCurrent: () =>
              executors.current(live.selection.reg.instanceId, actor.id, live.selection.cwd)
                ?.snapshot === live.selection.snapshot,
            emit: (event: ExecutorTurnUpdate) => {
              const recipient = recipients.get(round.id);
              if (recipient?.readyState === 1) recipient.send(JSON.stringify(event));
            },
            resumed: live.session,
          });
          const after = readRound(transaction.db, head.id)?.attempt.phase;
          // A round that is still unobserved was not continued. It is not offered again here.
          if (after?.kind === "unobserved") return;
          continue;
        }
        if (
          (phase.kind !== "filed" && phase.kind !== "recovering") ||
          phase.gate === "held" ||
          (phase.kind === "recovering" && phase.action !== "retrySameDelivery")
        )
          return;
        const round = readRound(transaction.db, head.id);
        if (!round) return;
        const saved = executors.forThread(threadId);
        if (saved) {
          const thread = readThread(transaction.db, threadId);
          if (!thread) return;
          const selection = await executors.resolve(saved, actor.id, thread);
          if (!accepting) return;
          if (!selection) {
            const current = readRound(transaction.db, round.id);
            if (current?.version !== round.version) continue;
            discardPrepared(round.id);
            const reason = "Saved executor configuration unavailable";
            transaction.db.transaction(() => {
              setRoundPhase(transaction, current, {
                kind: "notDelivered",
                reason,
                lateReceipt: null,
              });
              advanceQueue(transaction, threadId);
            })();
            const recipient = recipients.get(round.id);
            if (recipient?.readyState === 1)
              recipient.send(
                JSON.stringify({
                  kind: "executor.failed",
                  roundId: round.id,
                  attemptId: round.attempt.attemptId,
                  reason: "invalidState",
                  message: reason,
                } satisfies ExecutorTurnUpdate),
              );
            recipients.delete(round.id);
            continue;
          }
          let ready = prepared.get(round.id);
          const fork = pendingFork(transaction, threadId);
          if (fork?.state === "pending") {
            const msg = readMessage(transaction.db, round.messageId);
            const who = msg?.author.kind === "person" ? msg.author.id : null;
            const current = () =>
              accepting &&
              executors.current(selection.reg.instanceId, actor.id, selection.cwd)?.snapshot ===
                selection.snapshot;
            const candidate =
              who &&
              (await prepareForkSession(
                transaction,
                {
                  id: who,
                  environmentId: transaction.writer.environmentId,
                  allows:
                    who === actor.id && actor.allows
                      ? actor.allows
                      : (right, t) =>
                          t.kind === "thread" &&
                          !!ceilingOn(authHost.store, transaction, who, t, right),
                },
                fork,
                round,
                selection,
                current,
              ));
            if (!candidate) {
              setRoundPhase(transaction, round, {
                kind: "notDelivered",
                reason: "Fork context unavailable or unconfirmed",
                lateReceipt: null,
              });
              return;
            }
            ready = candidate;
          }
          prepared.delete(round.id);
          await dispatchExecutor({
            ...dispatching,
            round,
            selection,
            isCurrent: () =>
              executors.current(selection.reg.instanceId, actor.id, selection.cwd)?.snapshot ===
              selection.snapshot,
            emit: (event: ExecutorTurnUpdate) => {
              const recipient = recipients.get(round.id);
              if (recipient?.readyState === 1) recipient.send(JSON.stringify(event));
            },
            prepared: ready,
          });
        } else if (pendingFork(transaction, threadId)?.state === "pending") return;
        else if (replay) {
          await dispatchReplay(
            transaction,
            round,
            commandId,
            replay,
            (event) => probe.update(event),
            controller.signal,
            steers,
          );
        } else return;
        const ended = readRound(transaction.db, round.id);
        if (ended?.attempt.phase.kind === "closing")
          await transaction.services.captures.finish(ended, false);
        recipients.delete(round.id);
        if (readRound(transaction.db, head.id)?.version === round.version) return;
      }
    };
    const run = Bun.sleep(0).then(pump);
    turns.set(threadId, run);
    void run.then(
      () => turns.delete(threadId),
      (error) => {
        turns.delete(threadId);
        // An input nobody claimed has not reached an executor. Leaving it filed would stall the
        // thread with nothing to show for it, so it ends here and the next input can go. A
        // closing writer leaves the input for the next start instead.
        try {
          const head = firstPending(loadQueue(transaction, threadId).rows);
          const round = head && readRound(transaction.db, head.id);
          const phase = round?.attempt.phase;
          if (!accepting || !round || phase?.kind !== "filed" || phase.gate !== "eligible") {
            console.error("Dispatch failed", { threadId, roundId: head?.id ?? null }, error);
            return;
          }
          const reason = "Dispatch failed before delivery";
          console.error(reason, { threadId, roundId: round.id }, error);
          discardPrepared(round.id);
          transaction.db.transaction(() => {
            setRoundPhase(transaction, round, { kind: "notDelivered", reason, lateReceipt: null });
            advanceQueue(transaction, threadId);
          })();
          const recipient = recipients.get(round.id);
          if (recipient?.readyState === 1)
            recipient.send(
              JSON.stringify({
                kind: "executor.failed",
                roundId: round.id,
                attemptId: round.attempt.attemptId,
                reason: "internalError",
                message: reason,
              } satisfies ExecutorTurnUpdate),
            );
          recipients.delete(round.id);
          schedule(threadId, commandId);
        } catch (failure) {
          console.error("Dispatch failure could not be recorded", { threadId }, failure, error);
        }
      },
    );
  }
  /**
   * Starts a thread and then prepares its worktree or asks for its dispatch. `modeCeiling` is the
   * highest permission mode the requester may choose; without one, none applies.
   */
  async function startThenSchedule(
    principal: LocalActor,
    req: Extract<SignedRequest, { method: "thread.start" }>,
    modeCeiling?: () => PermissionMode | null,
  ) {
    const receipt = await startThread(principal, req, modeCeiling);
    if (receipt.kind === "accepted" && receipt.result.kind === "threadStarted") {
      const claim = req.payload.worktreeId && readManaged(transaction.db, req.payload.worktreeId);
      if (
        claim &&
        (claim.claim.phase.kind === "building" || claim.claim.phase.kind === "preparing")
      )
        void resume(claim);
      else schedule(receipt.result.threadId, req.commandId);
    }
    return receipt;
  }
  /** A device's mode is capped by what the access store grants it on the project. */
  const startAndSchedule = (
    principal: LocalActor,
    req: Extract<SignedRequest, { method: "thread.start" }>,
  ) =>
    startThenSchedule(principal, req, () =>
      authHost.store.ceiling(
        principal.id,
        { kind: "project", projectId: req.payload.projectId },
        "thread.send",
      ),
    );
  const services: WriterServices = {
    store: transaction,
    host: authHost,
    executors,
    accountQuota,
    previewHosts,
    portDiscovery,
    schedule,
    sendInput,
    startThread: startAndSchedule,
    stopCommand: (actor, cmd) =>
      stops.command({ actor, transaction, commandId: cmd.commandId }, cmd),
    steerCommand: (actor, cmd) => steerInput(actor, cmd),
    ...(setup?.options?.upgradeEnvironment
      ? { upgradeEnvironment: setup.options.upgradeEnvironment }
      : {}),
    accepting: setup?.options?.accepting ?? (() => true),
    probe,
  };
  const connectionTools = { toolHost, gitStatusCache };
  const openThread = (nonce: string, reportPermissions = false) =>
    threadConnection(services, connectionTools, nonce, reportPermissions);

  async function startThread(
    actor: LocalActor,
    req: Pick<Extract<SignedRequest, { method: "thread.start" }>, "commandId" | "payload">,
    grantCeiling?: () => PermissionMode | null,
  ) {
    const { projectId } = req.payload;
    const id = req.payload.instanceId ?? executors.registry.defaultFor(projectId);
    const cwd = id ? projectDirectory(transaction, projectId) : null;
    let entry = id && cwd ? executors.current(id, actor.id, cwd) : null;
    if (
      id &&
      !entry &&
      actor.allows("thread.send", { kind: "project", projectId }) &&
      !readReceipt(transaction.db, actor.id, req.commandId)
    )
      entry = await executors.lookup(id, actor.id, projectId);
    if (!accepting) throw Error("Writer closed");
    const model = req.payload.model;
    const requestedMode = req.payload.requestedMode ?? req.payload.permission;
    const chosen = executors.select(entry, model, requestedMode);
    const authorizedMode = () =>
      !grantCeiling ||
      (chosen &&
        v.safeParse(InstancePermissionSchema, {
          ceiling: grantCeiling(),
          selected: chosen.permission.selected,
        }).success);
    return acceptFirstInput({
      verifiedActor: actor,
      commandId: req.commandId,
      threadStart: req.payload,
      transaction,
      validate: () =>
        id
          ? chosen && authorizedMode()
            ? null
            : "unsupported"
          : replay &&
              (!requestedMode || requestedMode === "ask") &&
              (!model || (model.id === replay.modelId && !Object.keys(model.options).length))
            ? null
            : "unsupported",
      selected(roundId) {
        if (chosen)
          transaction.db.run("INSERT INTO round_executors VALUES(?,?,?,?)", [
            roundId,
            chosen.reg.instanceId,
            chosen.reg.version,
            JSON.stringify(chosen.model),
          ]);
      },
    });
  }

  let startupRecovery = Promise.resolve();
  function recover(publish: () => void) {
    const afterReady = registerRecovery({
      store: transaction,
      replay: !!replay,
      inspections,
      schedule,
      resume,
      access: authHost,
      executors,
      replayModel: replay?.modelId ?? null,
    });
    publish();
    const dispatched = Bun.sleep(0);
    const dispatchWork = dispatched.then(() => {
      if (accepting) afterReady();
    });
    startupRecovery = Promise.all([
      dispatchWork,
      dispatched.then(() => transaction.recovery.run(controller.signal)),
    ])
      .then(() => {})
      .finally(() => {
        startupRecoveryPending = false;
      });

    // The caller can print readiness before recovery or preparation starts synchronous Git.
    void startupRecovery.catch((error) => console.error("Writer dispatch recovery failed", error));
  }
  const timer = setInterval(sweep, selectionSweepMs);
  timer.unref();
  return {
    openThread,
    services,
    accountQuota,
    startAndSchedule,
    /** For the local owner, who is not in the access store: no ceiling applies to its mode. */
    startUncapped: (
      principal: LocalActor,
      req: Extract<SignedRequest, { method: "thread.start" }>,
    ) => startThenSchedule(principal, req),
    startThread,
    schedule,
    steerInput,
    recipients,
    recover,
    get accepting() {
      return accepting;
    },
    get recovered() {
      return startupRecovery;
    },
    get busy() {
      return startupRecoveryPending || !!turns.size || !!preparing.size;
    },
    async close() {
      toolHost.close();
      accepting = false;
      clearInterval(timer);
      const gitStopped = gitStatusCache.close();
      controller.abort();
      await accountQuota.refreshes.close();

      await Promise.allSettled([
        gitStopped,
        startupRecovery,
        ...recovering.values(),
        ...turns.values(),
        ...preparing.values(),
        ...draining(transaction),
      ]);
      await Promise.allSettled(opening.values());
      for (const r of prepared.values())
        if (r.opened.kind === "ok") await r.opened.value.close("shutdown");
      for (const r of reattached.values()) await r.session.close("shutdown");

      await previewHosts.close();
      stops.close();
    },
  };
}

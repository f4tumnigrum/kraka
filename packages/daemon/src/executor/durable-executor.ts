import { MessageSchema } from "@kraka/protocol";
import * as v from "valibot";

import type { ExecutorToolHost } from "./executor-tool-host";
import type { ActiveSteers } from "./durable-replay";
import type { Round, ExecutorTurnUpdate } from "@kraka/protocol";
import {
  matchesAdapterEvent,
  turnContent,
  savedBinding,
  replaceBinding,
  latestFrozenSession,
  type OrdinaryStops,
  type ExecutorBinding,
  frozenInput,
  readThread,
  readRound,
  readMessage,
  recoverInputDelivery,
  recordInputEvidence,
  advanceQueue,
  type EnvironmentStore,
  type ExecutorSession,
  type RoundReport,
  type ThreadSessionBinding,
} from "@kraka/environment";
import {
  bindSession,
  freezeAndClaim,
  recordDeclaredPolicy,
  reattachedStart,
  writeInput,
  type OpenedSession,
  type Preparation,
} from "./executor-delivery";
import type { Dispatch, Live } from "./executor-dispatch";
import { eventSource, handleEvent } from "./executor-events";
import type { ExecutorSelection } from "./executor-instances";
import { closeLive, openLive, revokeLiveTools } from "./executor-live";

export async function resumeBinding(
  s: ExecutorSelection,
  savedThreadId: ExecutorBinding["nativeSessionId"] | null,
  expectedEpoch: number,
  attemptId: Round["attempt"]["attemptId"],
  threadTitle?: string,
  purpose?: "clear",
) {
  const opened = await s.probe.driver(expectedEpoch).open(savedThreadId, attemptId, {
    ...(threadTitle !== undefined && { threadTitle }),
    ...(purpose && { purpose }),
    workingDirectory: s.cwd,
    additionalDirectories: [],
    environment: {},
    model: s.model,
    permission: s.sessionPermission,
  });
  return { opened };
}
export type PreparedSession = Awaited<ReturnType<typeof resumeBinding>> & { installed?: true };
export async function reconcileExecutor(
  store: EnvironmentStore,
  initial: Round,
  s: ExecutorSelection,
  isCurrent: () => boolean,
  stops: OrdinaryStops,
  /**
   * Offered the resumed session when history holds no end for the root. Returning true takes the
   * session over: it stays open and the caller continues the same attempt on it.
   */
  reattach?: (session: ExecutorSession) => boolean,
) {
  const phase = initial.attempt.phase,
    prior = savedBinding(store, initial.threadId);
  if (
    phase.kind !== "unobserved" ||
    phase.seen.kind !== "root" ||
    !prior ||
    prior.family !== s.reg.family ||
    prior.instanceId !== s.reg.instanceId ||
    prior.context !== s.probe.bindingContext ||
    prior.attemptId !== initial.attempt.attemptId
  )
    return false;
  const support = s.snapshot.matrix.readHistory;
  if (support.kind !== "native") return false;
  const root = phase.seen.root;
  const { opened } = await resumeBinding(
    s,
    prior.nativeSessionId,
    prior.epoch,
    initial.attempt.attemptId,
  );
  if (opened.kind !== "ok") return false;
  let kept = false;
  try {
    const original = frozenInput(store, initial.attempt.deliveryId)?.target;
    if (
      !original ||
      !isCurrent() ||
      !replaceBinding(store, prior, { ...prior, epoch: opened.value.epoch })
    )
      return false;
    const result = await opened.value.invoke(
      { capabilityVersion: s.snapshot.version, support },
      {
        kind: "nativeAction",
        capability: "readHistory",
        action: "readHistory",
        deliveryId: initial.attempt.deliveryId,
        target: root.id,
      },
    );
    if (result.kind !== "ok" || result.value.kind !== "history") return false;
    if (!result.value.rows.length) {
      // The execution has no recorded end. It may still be running on a service that outlived us.
      if (isCurrent() && reattach?.(opened.value)) kept = true;
      return false;
    }
    const iterator = opened.value.events()[Symbol.asyncIterator]();
    let event = await iterator.next();
    // A recovered binding may publish persisted final bodies ahead of the end it read.
    const content = turnContent(store, initial, s.reg.instanceId);
    while (
      !event.done &&
      event.value.payload.kind === "contentDelta" &&
      event.value.payload.finalText !== null &&
      event.value.payload.attemptId === initial.attempt.attemptId &&
      matchesAdapterEvent(opened.value, event.value) &&
      isCurrent()
    ) {
      const body = event.value.payload,
        final = body.finalText;
      if (body.role === "assistant" && final !== null) {
        // What this round stored before the restart is the same body or the start of it.
        const earlier = store.db
          .query<{ data: string }, [string]>(
            "SELECT data FROM messages WHERE json_extract(data,'$.roundId')=? AND json_extract(data,'$.author.kind')='executor'",
          )
          .all(initial.id)
          .map((row) => v.parse(MessageSchema, JSON.parse(row.data)))
          .find((message) => final.startsWith(message.text));
        if (!earlier) content(body.itemId, body.text, final);
        else if (earlier.text !== final) {
          const message = v.parse(MessageSchema, {
            ...earlier,
            text: final,
            version: String(BigInt(earlier.version) + 1n),
          });
          store.db.transaction(() => {
            store.db.run("INSERT OR REPLACE INTO messages VALUES(?,?)", [
              message.id,
              JSON.stringify(message),
            ]);
            store.sync.record([{ objectType: "message", value: message }]);
          })();
          store.sync.notify();
        }
      }
      event = await iterator.next();
    }
    if (event.done || !matchesAdapterEvent(opened.value, event.value) || !isCurrent()) return false;
    const p = event.value.payload;
    if (
      p.kind !== "roundEnded" ||
      p.attemptId !== initial.attempt.attemptId ||
      p.nativeRootTurnId !== root.id
    )
      return false;
    const evidence = recordInputEvidence(store, original, {
      kind: "rootEnded",
      ...initial.attempt,
      root,
      endedAt: p.endedAt,
      endTimeEvidence: p.endTimeEvidence,
      nativeReason: p.outcome.nativeReason,
      ...(p.outcome.reason === "completed"
        ? ({
            outcome: "completed",
            captureId: store.captures.id(initial),
          } as const)
        : { outcome: p.outcome.reason }),
    });
    stops.ended(initial.attempt.attemptId);
    return evidence.kind === "ok";
  } finally {
    if (!kept) await opened.value.close("finished");
  }
}
/**
 * Opens the session a round will be delivered on, once the thread is found to be where it was
 * and bound to whom it was. Null when the dispatch ends here.
 */
async function openForDelivery(
  p: Preparation,
  prepared: PreparedSession | undefined,
): Promise<OpenedSession | null> {
  const { store, thread, selection, isCurrent, signal, instance } = p;
  const { reg } = selection;
  const cwd = store.directory(thread);
  if (!cwd || cwd !== selection.cwd || !isCurrent() || signal.aborted) {
    if (prepared?.opened.kind === "ok") await prepared.opened.value.close("restart");
    p.fail("invalidState", "Project directory or instance changed");
    return null;
  }
  const previous = savedBinding(store, thread.id);
  if (
    previous &&
    (previous.family !== reg.family ||
      previous.instanceId !== reg.instanceId ||
      previous.context !== selection.probe.bindingContext)
  ) {
    if (prepared?.opened.kind === "ok") await prepared.opened.value.close("restart");
    p.fail("invalidState", "Saved executor account, history or directory changed");
    return null;
  }
  const legacy = previous ? null : latestFrozenSession(store, p.round);
  const saved = previous?.nativeSessionId ?? legacy?.nativeSessionId ?? null;
  if (legacy && (legacy.family !== reg.family || legacy.instanceId !== instance.instanceId)) {
    p.fail("invalidState", "Saved executor changed");
    return null;
  }
  const { opened } =
    prepared ??
    (await resumeBinding(
      selection,
      saved,
      previous?.epoch ?? legacy?.epoch ?? 0,
      p.ids.attemptId,
      thread.title,
    ));
  if (opened.kind === "rejected") {
    p.fail(opened.reason, opened.message);
    return null;
  }
  return {
    session: opened.value,
    cwd,
    previous,
    legacy,
    saved,
    installed: !!prepared?.installed,
  };
}
export async function dispatchExecutor(
  store: EnvironmentStore,
  initial: Round,
  selection: ExecutorSelection,
  isCurrent: () => boolean,
  emit: (update: ExecutorTurnUpdate) => void,
  signal: AbortSignal,
  stops: OrdinaryStops,
  steers: ActiveSteers,
  prepared?: PreparedSession,
  now: () => number = Date.now,
  quota?: import("./account-quota").AccountQuota,
  usageCommitted?: (thread: Round["threadId"], round: Round["id"]) => void,
  toolHost?: ExecutorToolHost,
  /**
   * A session resumed on the service that still runs this attempt's root. The same attempt and
   * delivery continue on it: nothing is claimed and no input is written again.
   */
  resumed?: ExecutorSession,
) {
  const thread = readThread(store.db, initial.threadId),
    message = readMessage(store.db, initial.messageId);
  if (!thread || !message) throw Error("Missing committed executor input");
  const entry = initial.attempt.phase;
  const seenRoot =
    entry.kind === "unobserved" && entry.seen.kind === "root" ? entry.seen.root : null;
  const original = resumed ? frozenInput(store, initial.attempt.deliveryId)?.target : undefined;
  if (resumed ? !seenRoot || !original : entry.kind !== "filed" || entry.gate !== "eligible") {
    await resumed?.close("restart");
    return;
  }
  if (resumed) prepared = { opened: { kind: "ok", value: resumed }, installed: true };
  const { reg } = selection;
  const { attemptId, deliveryId } = initial.attempt,
    roundId = initial.id,
    ids = { roundId, attemptId },
    ticket = { attemptId, deliveryId };
  const instance = { family: reg.family, instanceId: reg.instanceId } as const;
  let binding: ThreadSessionBinding | null = null;
  function report(event: RoundReport) {
    if (!binding) throw Error("Unbound executor delivery");
    // Evidence of a continued attempt is recorded against the delivery as it was frozen.
    const result = recordInputEvidence(store, original ?? binding, event);
    if (result.kind === "rejected") throw Error(result.reason);
  }
  const failed = (reason: string, message: string | null, resetAt: number | null = null) => {
    const round = readRound(store.db, roundId);
    if (!round || round.attempt.attemptId !== attemptId) return;
    if (reason === "usageLimited") store.sync.observeQuota(round, { resetAt });
    const current = round.attempt.phase;
    if (current.kind === "armed" && reason !== "unsafeToRetry" && reason !== "unexpectedExit")
      report({ kind: "refused", ...ticket, reason: message ?? reason });
    else {
      if (current.kind === "filed" && round.version !== initial.version) return;
      const next =
        current.kind === "filed"
          ? { kind: "notDelivered" as const, reason: message ?? reason, lateReceipt: null }
          : recoverInputDelivery(current, "person", "none");
      store.db.transaction(() => {
        store.setPhase(round, next);
        advanceQueue(store, round.threadId);
      })();
    }
    emit({ kind: "executor.failed", ...ids, reason, message });
  };
  const preparation: Preparation = {
    store,
    round: initial,
    thread,
    message,
    selection,
    isCurrent,
    signal,
    ids,
    ticket,
    instance,
    resumed,
    seenRoot,
    report,
    fail: failed,
  };
  const opened = await openForDelivery(preparation, prepared);
  if (!opened) return;
  const { session } = opened;
  const content = turnContent(store, initial, reg.instanceId);
  const todos = session.todos(store.todos, initial, selection.probe.declaration);
  // Set once the session is bound. Until then nothing is up for it.
  let live: Live | undefined;
  let closing: ReturnType<typeof session.close> | undefined;
  const release = () => {
    if (live) revokeLiveTools(live);
    closing ??= session.close("shutdown");
    void closing.catch(() => {});
  };
  signal.addEventListener("abort", release, { once: true });
  try {
    const bound = bindSession(preparation, opened);
    if (!bound) return;
    binding = bound.binding;
    const { sessionId } = bound;
    const bindingLive: Live = {
      store,
      session,
      selection,
      binding: bound.binding,
      threadId: thread.id,
      roundId,
      attemptId,
      stops,
      steers,
      isCurrent,
      signal,
      revokeTools: undefined,
    };
    live = bindingLive;
    const delivery = freezeAndClaim(preparation, opened, bound.binding, sessionId);
    if (!delivery) return;
    // A continued attempt is working again before anything is installed for it. Its tool grant
    // and its requests are valid only for an attempt whose root is being observed.
    if (resumed && seenRoot) report({ kind: "rootStarted", ...ticket, root: seenRoot });
    bindingLive.revokeTools = await toolHost?.install(session, bound.binding, initial, selection);
    recordDeclaredPolicy(preparation, sessionId);
    openLive(bindingLive, "bound");
    if (!resumed) await store.captures.before(initial);
    signal.throwIfAborted();
    if (!isCurrent() || store.directory(thread) !== opened.cwd)
      return failed("invalidState", "Directory changed before delivery");
    const childSession = store.services.childTransfers.byRound(initial.id);
    const dispatch: Dispatch = {
      store,
      round: initial,
      selection,
      session,
      binding: bound.binding,
      sessionId,
      ids,
      ticket,
      content,
      todos,
      childSession,
      live: bindingLive,
      quota,
      isCurrent,
      now,
      emit,
      report,
      fail: failed,
      usageCommitted,
      root: null,
    };
    const source = eventSource(dispatch);
    const first = source.next();
    void first.catch(() => {});
    let next: Awaited<typeof first>;
    const { claim } = delivery;
    if (!claim) {
      if (!seenRoot) throw Error("Missing observed root");
      // The root this attempt had already started is observed again, on the resumed session.
      source.prime(first);
      next = reattachedStart(preparation, session, sessionId, seenRoot);
    } else {
      if (!(await writeInput(preparation, bindingLive, { ...delivery, claim }))) return;
      next = await first;
    }
    while (!next.done) {
      // Only a handler that waits is waited for, so the others read their next event at once.
      const outcome = handleEvent(dispatch, next.value);
      if ((outcome instanceof Promise ? await outcome : outcome) === "ended") return;
      next = await source.next();
    }
    throw new Error("executor session ended before its root");
  } catch {
    const interrupted = session.view.interrupted?.();
    failed(
      interrupted?.reason ?? "unsafeToRetry",
      interrupted?.message ?? "Executor delivery outcome could not be confirmed",
    );
  } finally {
    if (live) closeLive(live);
    todos.close(signal.aborted);
    signal.removeEventListener("abort", release);
    await (closing ?? session.close("finished"));
  }
}

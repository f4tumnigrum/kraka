import { recordSessionCost } from "./session-cost";
import { workflowStopEndpoint } from "./workflow-stops";
import { MessageSchema, PermissionModeSchema } from "@kraka/protocol";
import * as v from "valibot";

import type { ExecutorToolHost } from "./executor-tool-host";
import type { ActiveSteers } from "./durable-replay";
import { DeliveryIdSchema, type Round, type ExecutorTurnUpdate } from "@kraka/protocol";
import {
  matchesAdapterEvent,
  prepareChildResultTransfer,
  turnContent,
  savedBinding,
  replaceBinding,
  latestFrozenSession,
  type OrdinaryStops,
  type ExecutorBinding,
  frozenInput,
  recordAdapterActivity,
  recordUsageEvent,
  readThread,
  readRound,
  readMessage,
  recoverInputDelivery,
  claimNext,
  recordInputEvidence,
  recordSteerSubmission,
  recordSteerRead,
  advanceQueue,
  type EnvironmentStore,
  type AdapterAttachment,
  type ExecutorSession,
  type FrozenDelivery,
  type RoundReport,
  type ThreadSessionBinding,
} from "@kraka/environment";
import type { ExecutorSelection } from "./executor-instances";

/** Where each claimed attachment of a message is stored, with the digest recorded at its upload. */
function attachmentCarriers(
  store: EnvironmentStore,
  threadId: Round["threadId"],
  attachments: FrozenDelivery["input"]["attachments"],
): AdapterAttachment[] | null {
  const carriers: AdapterAttachment[] = [];
  for (const reference of attachments) {
    const saved = store.services.attachments.read(reference, threadId);
    if (!saved) return null;
    const { mediaType, byteLength, digest } = saved.attachment;
    carriers.push({ reference, path: saved.path, mediaType, byteLength, digest });
  }
  return carriers;
}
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
  const { reg, snapshot } = selection;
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
  const cwd = store.directory(thread);
  if (!cwd || cwd !== selection.cwd || !isCurrent() || signal.aborted) {
    if (prepared?.opened.kind === "ok") await prepared.opened.value.close("restart");
    return failed("invalidState", "Project directory or instance changed");
  }
  const previous = savedBinding(store, thread.id);
  if (
    previous &&
    (previous.family !== reg.family ||
      previous.instanceId !== reg.instanceId ||
      previous.context !== selection.probe.bindingContext)
  ) {
    if (prepared?.opened.kind === "ok") await prepared.opened.value.close("restart");
    return failed("invalidState", "Saved executor account, history or directory changed");
  }
  const legacy = previous ? null : latestFrozenSession(store, initial);
  const saved = previous?.nativeSessionId ?? legacy?.nativeSessionId ?? null;
  if (legacy && (legacy.family !== reg.family || legacy.instanceId !== instance.instanceId))
    return failed("invalidState", "Saved executor changed");
  const { opened } =
    prepared ??
    (await resumeBinding(
      selection,
      saved,
      previous?.epoch ?? legacy?.epoch ?? 0,
      attemptId,
      thread.title,
    ));
  if (opened.kind === "rejected") return failed(opened.reason, opened.message);
  const session = opened.value;
  const content = turnContent(store, initial, reg.instanceId);
  const todos = session.todos(store.todos, initial, selection.probe.declaration);
  let revokeTools: (() => void) | undefined;
  let closing: ReturnType<typeof session.close> | undefined;
  const release = () => {
    revokeTools?.();
    closing ??= session.close("shutdown");
    void closing.catch(() => {});
  };
  signal.addEventListener("abort", release, { once: true });
  try {
    const sessionId = session.nativeSessionId;
    if (
      !sessionId ||
      (saved !== null && saved !== sessionId) ||
      session.epoch !== (previous?.epoch ?? legacy?.epoch ?? 0) + (prepared?.installed ? 0 : 1) ||
      (prepared?.installed && previous?.attemptId !== attemptId) ||
      !isCurrent() ||
      signal.aborted ||
      store.directory(thread) !== cwd
    )
      return failed("invalidState", "Session binding changed");
    binding = {
      ...instance,
      epoch: session.epoch,
      nativeSessionId: sessionId,
      threadId: thread.id,
      attemptId,
    };
    // An executor that advertises image or file input receives the stored bytes with their digest.
    const wanted = message.attachments.some((a) => a.kind === "image")
      ? "submitImageInput"
      : message.attachments.length
        ? "submitFileInput"
        : "submitTextInput";
    const capability = snapshot.matrix[wanted].kind !== "unsupported" ? wanted : "submitTextInput";
    const carriers =
      capability === "submitTextInput" || resumed
        ? []
        : attachmentCarriers(store, thread.id, message.attachments);
    if (!carriers) return failed("invalidState", "Attachment is no longer available");
    const delivery: FrozenDelivery = {
      ...ticket,
      target: binding,
      messageVersion: message.version,
      input: {
        id: message.id,
        text: message.text,
        references: message.references,
        attachments: message.attachments,
      },
      parts: carriers.map((carrier) => ({
        kind: "attachment",
        attachment: carrier.reference,
        carrier: session.view.attachmentCarrier?.(carrier) ?? {
          kind: "executorPath",
          path: carrier.path,
          digest: carrier.digest,
        },
      })),
    };
    const support = snapshot.matrix[capability];
    // A substitute carrier is delivered too. Its published row says what the executor receives.
    if (support.kind === "unsupported" || snapshot.matrix.submitTextInput.kind !== "native")
      return failed("unsupported", null);
    const nextBinding = {
      ...binding,
      family: reg.family,
      nativeSessionId: sessionId,
      context: selection.probe.bindingContext,
    };
    const claim = resumed
      ? null
      : store.db.transaction(() => {
          if (!Bun.deepEquals(savedBinding(store, thread.id), previous))
            return { kind: "rejected" } as const;
          const claim = claimNext(store, thread.id, delivery, selection.probe.declaration.input);
          if (
            claim.kind === "ok" &&
            !prepared?.installed &&
            !replaceBinding(store, previous, nextBinding, legacy?.epoch)
          )
            throw Error("executor binding changed");
          return claim;
        })();
    if (claim?.kind === "rejected") return;
    // A continued attempt is working again before anything is installed for it. Its tool grant
    // and its requests are valid only for an attempt whose root is being observed.
    if (resumed && seenRoot) report({ kind: "rootStarted", ...ticket, root: seenRoot });
    revokeTools = await toolHost?.install(session, binding, initial, selection);
    if (reg.family === "acp" || reg.family === "opencode") {
      const current = readRound(store.db, roundId);
      if (current)
        store.setPhase(
          {
            ...current,
            executor: {
              nativeSessionId: sessionId,
              selectedMode: selection.sessionPermission.selected,
              supportedModes: v.parse(
                v.array(PermissionModeSchema),
                selection.probe.declaration.permission.modes,
              ),
              enforcement: selection.probe.declaration.permission.enforcement,
            },
          },
          current.attempt.phase,
        );
    }
    const compact = snapshot.matrix.compactContext;
    store.services.context.live.set(thread.id, {
      binding,
      support: compact,
      current: isCurrent,
      async invoke(id, instructions) {
        if (compact.kind === "unsupported") throw Error("Compact unavailable");
        const result = await session.invoke(
          { support: compact, capabilityVersion: snapshot.version },
          {
            kind: "service",
            capability: "compactContext",
            deliveryId: id,
            request: { kind: "compact", threadId: thread.id, instructions },
          },
        );
        if (result.kind === "ok") return result.value.result;
        return {
          action: "compact",
          threadId: thread.id,
          deliveryId: id,
          state:
            result.reason === "unsafeToRetry"
              ? { kind: "unknown", observedAt: Date.now() }
              : { kind: "failed", failedAt: Date.now(), reason: result.reason },
        };
      },
    });
    const workflowStops = workflowStopEndpoint(
      session,
      selection,
      thread.id,
      attemptId,
      () => isCurrent() && !signal.aborted,
    );
    if (workflowStops) store.services.workflows.live.set(attemptId, workflowStops);
    if (!resumed) await store.captures.before(initial);
    signal.throwIfAborted();
    if (!isCurrent() || store.directory(thread) !== cwd)
      return failed("invalidState", "Directory changed before delivery");
    const childSession = store.services.childTransfers.byRound(initial.id);
    const events = session.events()[Symbol.asyncIterator]();
    const activeBinding = binding;
    const read = async () => {
      let next = await events.next();
      while (!next.done && next.value.payload.kind === "sessionObservation") {
        recordAdapterActivity(store.sync, activeBinding, roundId, next.value, null);
        next = await events.next();
      }
      return next;
    };
    let primed: ReturnType<typeof read> | null = null;
    const nextEvent = () => {
      const pending = primed ?? read();
      primed = null;
      return pending;
    };
    const first = nextEvent();
    void first.catch(() => {});
    let root: import("@kraka/protocol").NativeRootTurnId | null = null;
    let next: Awaited<ReturnType<typeof read>>;
    if (!claim) {
      if (!seenRoot) throw Error("Missing observed root");
      // The root this attempt had already started is observed again, on the resumed session.
      primed = first;
      next = {
        done: false,
        value: {
          ...instance,
          sessionId,
          epoch: session.epoch,
          eventId: JSON.stringify(["reattached", attemptId, session.epoch]),
          payload: {
            kind: "roundStarted",
            attemptId,
            nativeRootTurnId: seenRoot.id,
            at: seenRoot.beganAt,
          },
        },
      };
    } else {
      const written = await session.invoke(
        { capabilityVersion: snapshot.version, support },
        {
          kind: "deliverInput",
          capability,
          ...ticket,
          input: claim.value.input,
          ...(carriers.length && { carriers }),
        },
      );
      if (written.kind === "rejected")
        return failed(written.reason, written.message, written.resetAt);
      if (
        written.value.kind === "service" &&
        Bun.deepEquals(written.value.result, { disposition: "handled" })
      ) {
        report({ kind: "handled", ...ticket, at: Date.now() });
        return;
      }
      if (written.value.kind !== "written" || written.value.deliveryId !== deliveryId)
        throw new Error("Unmatched delivery");
      report({ kind: "written", ...ticket, at: Date.now() });
      const pendingRoot = session.view.pendingRoot?.();
      const stopSupport = snapshot.matrix.stopRound;
      if (pendingRoot && stopSupport.kind === "native")
        stops.endpoints.set(attemptId, {
          root: pendingRoot,
          interrupt: async (id) =>
            (
              await session.invoke(
                { capabilityVersion: snapshot.version, support: stopSupport },
                { kind: "stop", capability: "stopRound", deliveryId: id, attemptId },
              )
            ).kind === "ok",
          inspect: async () => {},
        });
      next = await first;
    }
    while (!next.done) {
      const event = next.value,
        p = event.payload;
      if (
        p.kind === "sessionLost" &&
        p.failure.kind === "usageLimit" &&
        matchesAdapterEvent(binding, event)
      )
        store.sync.observeQuota(initial, { resetAt: p.failure.resetAt });
      if (
        p.kind === "sessionLost" &&
        p.observedAt !== undefined &&
        matchesAdapterEvent(binding, event) &&
        (p.failure.kind === "unexpectedExit" ||
          p.failure.kind === "transportError" ||
          p.failure.kind === "protocolError")
      ) {
        if (root) {
          report({ kind: "sessionLost", ...ticket, at: p.observedAt, failure: p.failure });
          emit({
            kind: "executor.failed",
            ...ids,
            reason: p.failure.kind,
            message: "Executor session lost",
          });
        } else failed("unsafeToRetry", "Executor session lost before root evidence");
        return;
      }
      if (p.kind === "contextOperation" && matchesAdapterEvent(binding, event)) {
        const endpoint = store.services.context.live.get(thread.id);
        if (endpoint?.binding === binding) store.services.context.observe(p.result, endpoint);
        next = await nextEvent();
        continue;
      }
      if (todos.event(event)) {
        next = await nextEvent();
        continue;
      }
      if (p.kind === "sessionObservationLinked" || p.kind === "fileChanged") {
        recordAdapterActivity(store.sync, binding, roundId, event, root);
        next = await nextEvent();
        continue;
      }
      if (
        !matchesAdapterEvent(binding, event) ||
        !("attemptId" in p) ||
        p.attemptId !== attemptId ||
        ("deliveryId" in p && p.deliveryId !== deliveryId)
      )
        throw new Error("Foreign executor event");
      switch (p.kind) {
        case "permissionApplied": {
          const current = readRound(store.db, roundId);
          if (
            current &&
            current.attempt.attemptId === attemptId &&
            p.mode === selection.sessionPermission.selected
          )
            store.setPhase(
              {
                ...current,
                executor: {
                  supportedModes: [...selection.probe.declaration.permission.modes].filter(
                    (m): m is "ask" | "edits" | "open" =>
                      m === "ask" || m === "edits" || m === "open",
                  ),
                  selectedMode: selection.sessionPermission.selected,
                  enforcement: p.enforcement,
                  nativeSessionId: sessionId,
                },
              },
              current.attempt.phase,
            );
          break;
        }
        case "quotaUpdated": {
          const target = isCurrent() && quota?.target(reg.instanceId);
          if (target) quota?.refreshes.observe(target, p.account, p.windows);
          break;
        }
        case "usageUpdated":
          if (
            isCurrent() &&
            recordUsageEvent(store, binding, initial, selection.model.id, event, now())
          )
            usageCommitted?.(thread.id, roundId);
          break;
        case "steerRead":
          recordSteerRead(store, thread.id, p.attemptId, p.messageId);
          break;
        case "childChanged":
          store.services.workflows.observe({ threadId: thread.id, attemptId, roundId }, p);
          break;
        case "deliveryReceived":
          if (p.receipt.kind === "input")
            report({
              kind: "received",
              ...ticket,
              proof: { sessionId: p.receipt.sessionId, itemId: p.receipt.itemId },
            });
          break;
        case "roundStarted": {
          root = p.nativeRootTurnId;
          const update = session.view.update?.(p, ids);
          const policy =
            update?.kind === "round.started" && update.enforcement === "adapter"
              ? {
                  toolPolicy: {
                    selectedMode: update.selectedMode,
                    effectiveMode: update.effectiveMode,
                    supportedModes: update.supportedModes,
                    enforcement: update.enforcement,
                  },
                }
              : {};
          report({
            kind: "rootStarted",
            ...ticket,
            root: { id: p.nativeRootTurnId, sessionId, beganAt: p.at, ...policy },
          });
          const stopSupport = snapshot.matrix.stopRound,
            readSupport = snapshot.matrix.readHistory;
          if (stopSupport.kind === "native")
            stops.endpoints.set(attemptId, {
              root: p.nativeRootTurnId,
              interrupt: async (id) =>
                (
                  await session.invoke(
                    { capabilityVersion: snapshot.version, support: stopSupport },
                    { kind: "stop", capability: "stopRound", deliveryId: id, attemptId },
                  )
                ).kind === "ok",
              inspect: async () => {
                if (readSupport.kind === "native")
                  await session.invoke(
                    { capabilityVersion: snapshot.version, support: readSupport },
                    {
                      kind: "nativeAction",
                      capability: "readHistory",
                      deliveryId: v.parse(DeliveryIdSchema, crypto.randomUUID()),
                      action: "readHistory",
                      target: p.nativeRootTurnId,
                    },
                  );
              },
            });
          store.services.forceStops.live.set(attemptId, {
            root: p.nativeRootTurnId,
            identity: () =>
              stopSupport.kind === "native" ? (session.view.childIdentity?.() ?? null) : null,
            async act(reservation) {
              if (stopSupport.kind !== "native") return null;
              const result = await session.invoke(
                { capabilityVersion: snapshot.version, support: stopSupport },
                {
                  kind: "forceStop",
                  capability: "stopRound",
                  deliveryId: reservation.dispatchId,
                  attemptId: reservation.attemptId,
                  root: reservation.root,
                  process: reservation.process,
                },
              );
              return result.kind === "ok" && result.value.kind === "forceStop"
                ? result.value.action
                : null;
            },
          });
          const steer = selection.probe.declaration.steering.insertCurrent;
          if (steer.support.kind === "native" && steer.accepts.includes("text")) {
            const support = steer.support;
            const attached = snapshot.matrix.steerCurrentWithAttachments;
            steers.set(attemptId, async (input, id) => {
              const carriers =
                input.attachments.length && attached.kind === "native"
                  ? attachmentCarriers(store, thread.id, input.attachments)
                  : null;
              const submission = await session.invoke(
                { capabilityVersion: snapshot.version, support },
                {
                  kind: "steer",
                  capability: carriers?.length
                    ? "steerCurrentWithAttachments"
                    : "steerCurrentRound",
                  attemptId,
                  deliveryId: id,
                  mode: "insertCurrent",
                  input,
                  ...(carriers?.length && { carriers }),
                },
              );
              recordSteerSubmission(
                store,
                roundId,
                attemptId,
                input.id,
                submission.kind === "ok" &&
                  submission.value.kind === "written" &&
                  submission.value.deliveryId === id
                  ? "submitted"
                  : submission.kind === "rejected" && submission.reason !== "unsafeToRetry"
                    ? "rejected"
                    : "unknown",
              );
            });
          }
          if (update) emit(update);
          break;
        }
        case "toolActivity": {
          const activity = recordAdapterActivity(store.sync, binding, roundId, event, root);
          if (activity === "conflict") throw Error("Conflicting tool event");
          if (activity === "unchanged") break;
          const update = session.view.update?.(p, ids);
          if (update) emit(update);
          break;
        }
        case "planChanged":
          // One attempt reports one plan. Each report replaces the whole list.
          store.services.search.commitPlan({
            threadId: initial.threadId,
            planId: attemptId,
            roundId,
            items: p.items,
          });
          break;
        case "contentDelta":
          if (
            p.role === "assistant" &&
            (childSession ||
              reg.family === "acp" ||
              reg.family === "opencode" ||
              p.finalText !== null)
          )
            content(p.itemId, p.text, p.finalText);
          emit({
            kind: p.finalText === null ? "assistant.delta" : "assistant.final",
            ...ids,
            itemId: p.itemId,
            text: p.finalText ?? p.text,
          });
          break;

        case "roundEnded": {
          const root = { id: p.nativeRootTurnId, sessionId, beganAt: null };
          const finishRound = () => {
            if (p.outcome.reason === "failed" && p.outcome.failure.kind === "usageLimit")
              store.sync.observeQuota(initial, { resetAt: p.outcome.failure.resetAt });
            report({
              kind: "rootEnded",
              ...ticket,
              root,
              endedAt: p.endedAt,
              endTimeEvidence: p.endTimeEvidence,
              nativeReason: p.outcome.nativeReason,
              ...(reg.family === "acp" &&
              p.outcome.reason === "failed" &&
              "message" in p.outcome.failure
                ? { failure: { kind: p.outcome.failure.kind, message: p.outcome.failure.message } }
                : {}),
              ...(p.outcome.reason === "completed"
                ? ({
                    outcome: "completed",
                    captureId: store.captures.id(initial),
                  } as const)
                : { outcome: p.outcome.reason }),
            });
          };
          revokeTools?.();
          const child = p.outcome.reason === "completed" && childSession;
          if (child) {
            const completed = {
              ...child,
              state: {
                kind: "completed" as const,
                result: content.text(),
              },
            };
            const prepared = prepareChildResultTransfer(completed);
            if (
              prepared.kind !== "ok" ||
              (await store.services.childTransfers.settle(
                completed,
                prepared.value,
                finishRound,
              )) === "conflict"
            )
              throw Error("Conflicting child completion");
            await store.services.childTransfers.returnToParent(prepared.value.id);
          } else store.db.transaction(finishRound)();
          stops.ended(attemptId);
          await recordSessionCost(
            store,
            session,
            selection,
            initial,
            deliveryId,
            isCurrent,
            now,
          ).catch(() => {});
          if (p.outcome.reason === "failed")
            emit({
              kind: "executor.failed",
              ...ids,
              reason: p.outcome.failure.kind,
              message:
                reg.family === "acp" && "message" in p.outcome.failure
                  ? p.outcome.failure.message
                  : p.outcome.nativeReason,
            });
          emit({
            kind: "round.ended",
            ...ids,
            nativeRootTurnId: root.id,
            endedAt: p.endedAt,
            endTimeEvidence: p.endTimeEvidence,
            outcome: p.outcome.reason,
          });
          return;
        }
      }
      next = await nextEvent();
    }
    throw new Error("executor session ended before its root");
  } catch {
    const interrupted = session.view.interrupted?.();
    failed(
      interrupted?.reason ?? "unsafeToRetry",
      interrupted?.message ?? "Executor delivery outcome could not be confirmed",
    );
  } finally {
    stops.endpoints.delete(attemptId);
    store.services.forceStops.live.delete(attemptId);
    steers.delete(attemptId);
    store.services.workflows.live.delete(attemptId);
    revokeTools?.();
    const endpoint = store.services.context.live.get(thread.id);
    if (endpoint && endpoint.binding === binding) {
      store.services.context.detach(endpoint);
      store.services.context.live.delete(thread.id);
    }
    todos.close(signal.aborted);
    signal.removeEventListener("abort", release);
    await (closing ?? session.close("finished"));
  }
}

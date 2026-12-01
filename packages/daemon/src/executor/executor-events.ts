import {
  matchesAdapterEvent,
  readRound,
  recordAdapterActivity,
  recordSteerRead,
  recordUsageEvent,
  type AdapterEventEnvelope,
  setRoundPhase,
} from "@kraka/environment";
import {
  foreignEvent,
  type Dispatch,
  type EventHandler,
  type EventKind,
  type EventOf,
} from "./executor-dispatch";
import { openLive } from "./executor-live";
import { roundEnded, sessionLost } from "./executor-round-ended";

/** A session observation belongs to no attempt yet. It is recorded without a root. */
const observedSession: EventHandler<"sessionObservation"> = (dispatch, _p, event) => {
  recordAdapterActivity(dispatch.store.sync, dispatch.binding, dispatch.ids.roundId, event, null);
};

const contextOperation: EventHandler<"contextOperation"> = (dispatch, p, event) => {
  const { store, binding } = dispatch;
  if (!matchesAdapterEvent(binding, event)) throw foreignEvent();
  const endpoint = store.services.context.live.get(dispatch.round.threadId);
  if (endpoint?.binding === binding) store.services.context.observe(p.result, endpoint);
};

/** Recorded as activity under the root known so far. Whose attempt it is, is not checked here. */
const linkedActivity = (
  dispatch: Dispatch,
  _p: EventOf<"sessionObservationLinked" | "fileChanged">,
  event: AdapterEventEnvelope,
) => {
  recordAdapterActivity(
    dispatch.store.sync,
    dispatch.binding,
    dispatch.ids.roundId,
    event,
    dispatch.root,
  );
};

/** Only the receipt of the attempt's input is evidence here. A steer receipt changes nothing. */
const inputReceived: EventHandler<"deliveryReceived"> = (dispatch, p) => {
  if (p.receipt.kind === "input")
    dispatch.report({
      kind: "received",
      ...dispatch.ticket,
      proof: { sessionId: p.receipt.sessionId, itemId: p.receipt.itemId },
    });
};

const permissionApplied: EventHandler<"permissionApplied"> = (dispatch, p) => {
  const { store, selection, sessionId } = dispatch;
  const { roundId, attemptId } = dispatch.ids;
  const current = readRound(store.db, roundId);
  if (
    current &&
    current.attempt.attemptId === attemptId &&
    p.mode === selection.sessionPermission.selected
  )
    setRoundPhase(
      store,
      {
        ...current,
        executor: {
          supportedModes: [...selection.probe.declaration.permission.modes].filter(
            (m): m is "ask" | "edits" | "open" => m === "ask" || m === "edits" || m === "open",
          ),
          selectedMode: selection.sessionPermission.selected,
          enforcement: p.enforcement,
          nativeSessionId: sessionId,
        },
      },
      current.attempt.phase,
    );
};

const quotaUpdated: EventHandler<"quotaUpdated"> = (dispatch, p) => {
  const { isCurrent, quota } = dispatch;
  const target = isCurrent() && quota?.target(dispatch.selection.reg.instanceId);
  if (target) quota?.refreshes.observe(target, p.account, p.windows);
};

const usageUpdated: EventHandler<"usageUpdated"> = (dispatch, _p, event) => {
  const { store, binding, round: initial, selection, isCurrent, now, usageCommitted } = dispatch;
  if (isCurrent() && recordUsageEvent(store, binding, initial, selection.model.id, event, now()))
    usageCommitted?.(initial.threadId, dispatch.ids.roundId);
};

const steerRead: EventHandler<"steerRead"> = (dispatch, p) => {
  recordSteerRead(dispatch.store, dispatch.round.threadId, p.attemptId, p.messageId);
};

const childChanged: EventHandler<"childChanged"> = (dispatch, p) => {
  const { roundId, attemptId } = dispatch.ids;
  dispatch.store.services.workflows.observe(
    { threadId: dispatch.round.threadId, attemptId, roundId },
    p,
  );
};

/**
 * The attempt's root has started. Its start is recorded as evidence, the ways to reach the
 * running round are put up (stop, force stop, steer), and the session's own update goes out.
 */
const roundStarted: EventHandler<"roundStarted"> = (dispatch, p) => {
  const { session, sessionId, ids, ticket, report, emit } = dispatch;
  dispatch.root = p.nativeRootTurnId;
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
  openLive(dispatch.live, "rootStarted", p.nativeRootTurnId);
  if (update) emit(update);
};

const toolActivity: EventHandler<"toolActivity"> = (dispatch, p, event) => {
  const { store, binding, session, ids, emit } = dispatch;
  const activity = recordAdapterActivity(store.sync, binding, ids.roundId, event, dispatch.root);
  if (activity === "conflict") throw Error("Conflicting tool event");
  if (activity === "unchanged") return;
  const update = session.view.update?.(p, ids);
  if (update) emit(update);
};

const planChanged: EventHandler<"planChanged"> = (dispatch, p) => {
  const { roundId, attemptId } = dispatch.ids;
  // One attempt reports one plan. Each report replaces the whole list.
  dispatch.store.services.search.commitPlan({
    threadId: dispatch.round.threadId,
    planId: attemptId,
    roundId,
    items: p.items,
  });
};

const contentDelta: EventHandler<"contentDelta"> = (dispatch, p) => {
  const { childSession, selection, content, emit, ids } = dispatch;
  if (
    p.role === "assistant" &&
    (childSession || selection.traits.storedText === "streamed" || p.finalText !== null)
  )
    content(p.itemId, p.text, p.finalText);
  emit({
    kind: p.finalText === null ? "assistant.delta" : "assistant.final",
    ...ids,
    itemId: p.itemId,
    text: p.finalText ?? p.text,
  });
};

/**
 * The event must be this binding's and name this attempt, and this delivery when it names one.
 * Anything else fails the dispatch.
 */
const ofAttempt =
  <K extends EventKind>(handler: EventHandler<K>): EventHandler<K> =>
  (dispatch, payload, event) => {
    if (
      !matchesAdapterEvent(dispatch.binding, event) ||
      !("attemptId" in payload) ||
      payload.attemptId !== dispatch.ticket.attemptId ||
      ("deliveryId" in payload && payload.deliveryId !== dispatch.ticket.deliveryId)
    )
      throw foreignEvent();
    return handler(dispatch, payload, event);
  };
/**
 * The round's todo session sees the event first. It takes the requests of the attempt and the
 * deliveries of their answers. It checks the session itself, so it comes before the attempt check.
 */
const todoFirst =
  <K extends EventKind>(handler: EventHandler<K>): EventHandler<K> =>
  (dispatch, payload, event) =>
    dispatch.todos.event(event) ? undefined : handler(dispatch, payload, event);
/** Accepted and without effect. */
const unhandled = () => {};

/**
 * What is done with each kind of adapter event. The type holds one handler per kind, so a kind
 * added to the adapter contract does not compile until it has an entry here.
 */
export const eventHandlers: { readonly [K in EventKind]: EventHandler<K> } = {
  // Recorded as it is read, ahead of its turn. See eventSource.
  sessionObservation: observedSession,

  // Of the session, not of one attempt.
  sessionLost,
  contextOperation,
  sessionObservationLinked: linkedActivity,
  fileChanged: linkedActivity,

  // The round's todo session takes what is its own. What it leaves is the attempt's.
  requestOpened: todoFirst(ofAttempt(unhandled)),
  requestClosed: todoFirst(ofAttempt(unhandled)),
  deliveryWritten: todoFirst(ofAttempt(unhandled)),
  deliveryReceived: todoFirst(ofAttempt(inputReceived)),

  // Of this attempt.
  permissionApplied: ofAttempt(permissionApplied),
  quotaUpdated: ofAttempt(quotaUpdated),
  usageUpdated: ofAttempt(usageUpdated),
  steerRead: ofAttempt(steerRead),
  childChanged: ofAttempt(childChanged),
  roundStarted: ofAttempt(roundStarted),
  toolActivity: ofAttempt(toolActivity),
  planChanged: ofAttempt(planChanged),
  contentDelta: ofAttempt(contentDelta),
  roundEnded: ofAttempt(roundEnded),
  // Names no attempt, so it is never this attempt's and always fails the dispatch.
  nativeActionCompleted: ofAttempt(unhandled),
};

function handle<K extends EventKind>(
  dispatch: Dispatch,
  payload: EventOf<K>,
  event: AdapterEventEnvelope,
) {
  const handler: EventHandler<K> = eventHandlers[payload.kind as K];
  return handler(dispatch, payload, event);
}
/** Hands one event to the handler of its kind. */
export function handleEvent(dispatch: Dispatch, event: AdapterEventEnvelope) {
  return handle(dispatch, event.payload, event);
}

/**
 * Reads the session's events one at a time. A session observation is handled as it is read and
 * is never handed on: reading starts before the attempt's input is written, so an observation
 * that arrives during the write is recorded even when the write is then refused.
 */
export function eventSource(dispatch: Dispatch) {
  const events = dispatch.session.events()[Symbol.asyncIterator]();
  const read = async () => {
    let next = await events.next();
    while (!next.done && next.value.payload.kind === "sessionObservation") {
      eventHandlers.sessionObservation(dispatch, next.value.payload, next.value);
      next = await events.next();
    }
    return next;
  };
  let primed: ReturnType<typeof read> | null = null;
  return {
    /** The next event that is not a session observation. */
    next() {
      const pending = primed ?? read();
      primed = null;
      return pending;
    },
    /** Makes the following call of next return this read, which was started earlier. */
    prime(pending: ReturnType<typeof read>) {
      primed = pending;
    },
  };
}

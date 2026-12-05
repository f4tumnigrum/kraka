import {
  matchesAdapterEvent,
  observeThreadContext,
  readRound,
  recordAdapterActivity,
  recordPlan,
  recordSteerRead,
  recordUsageEvent,
  type AdapterEventEnvelope,
  setRoundPhase,
} from "@kraka/environment";
import { PermissionModeSchema } from "@kraka/protocol";
import * as v from "valibot";
import {
  foreignEvent,
  type Dispatch,
  type EventHandler,
  type EventKind,
  type EventOf,
} from "./executor-dispatch";
import { catalogWindowTokens } from "./executor-instances";
import { openLive } from "./executor-live";
import { roundEnded, sessionLost } from "./executor-round-ended";

const observedSession: EventHandler<"sessionObservation"> = (dispatch, _p, event) => {
  recordAdapterActivity(dispatch.store.sync, dispatch.binding, dispatch.ids.roundId, event, null);
};

const contextOperation: EventHandler<"contextOperation"> = (dispatch, p, event) => {
  const { store, binding } = dispatch;
  if (!matchesAdapterEvent(binding, event)) throw foreignEvent();
  const endpoint = store.services.context.live.get(dispatch.round.threadId);
  if (endpoint?.binding === binding) store.services.context.observe(p.result, endpoint);
};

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

const inputReceived: EventHandler<"deliveryReceived"> = (dispatch, p) => {
  if (p.receipt.kind === "input")
    dispatch.report({
      kind: "received",
      ...dispatch.ticket,
      proof: { sessionId: p.receipt.sessionId, itemId: p.receipt.itemId },
    });
};

const permissionApplied: EventHandler<"permissionApplied"> = (dispatch, p) => {
  const { store, selection, sessionId, live } = dispatch;
  const { roundId, attemptId } = dispatch.ids;
  const current = readRound(store.db, roundId);
  const mode = v.safeParse(PermissionModeSchema, p.mode);
  const inForce =
    p.mode === selection.sessionPermission.selected ||
    (p.mode === live.requested && (p.effectiveAt === "now" || p.effectiveAt === "nextTool"));
  if (current && current.attempt.attemptId === attemptId && mode.success && inForce)
    setRoundPhase(
      store,
      {
        ...current,
        executor: {
          supportedModes: [...selection.probe.declaration.permission.modes].filter(
            (m): m is "ask" | "edits" | "open" => m === "ask" || m === "edits" || m === "open",
          ),
          selectedMode: mode.output,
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
  if (target)
    quota?.refreshes.observe(target, p.account, p.windows, {
      ...(p.planType === undefined ? {} : { planType: p.planType }),
      ...(p.credits === undefined ? {} : { credits: p.credits }),
    });
};

const contextUpdated: EventHandler<"contextUpdated"> = (dispatch, p) => {
  const { store, binding, round, selection, isCurrent, now } = dispatch;
  if (!isCurrent()) return;
  observeThreadContext(store, {
    threadId: round.threadId,
    instanceId: binding.instanceId,
    model: selection.model.id,
    usedTokens: p.usedTokens,
    windowTokens: p.windowTokens,
    catalogWindowTokens: catalogWindowTokens(selection.probe, selection.model),
    autoCompactAt: p.autoCompactAt,
    observedAt: now(),
  });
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
  dispatch.content.after(Date.now());
  if (activity === "unchanged") return;
  const update = session.view.update?.(p, ids);
  if (update) emit(update);
};

const planChanged: EventHandler<"planChanged"> = (dispatch, p) => {
  const { roundId, attemptId } = dispatch.ids;
  const threadId = dispatch.round.threadId;
  dispatch.store.services.search.commitPlan({
    threadId,
    planId: attemptId,
    roundId,
    items: p.items,
  });
  recordPlan(dispatch.store, { threadId, roundId, attemptId, steps: p.items });
};

const contentDelta: EventHandler<"contentDelta"> = (dispatch, p, event) => {
  const { childSession, selection, content, emit, ids } = dispatch;
  dispatch.liveContent?.publish({
    threadId: dispatch.round.threadId,
    ...ids,
    itemId: p.itemId,
    role: p.role,
    text: p.text,
    finalText: p.finalText,
  });
  if (p.role === "reasoning") {
    dispatch.reasoning(p.itemId, p.text, p.finalText, {
      eventId: event.eventId,
      root: dispatch.root,
    });
    dispatch.content.after(Date.now());
    return;
  }
  if (childSession || selection.traits.storedText === "streamed" || p.finalText !== null)
    content(p.itemId, p.text, p.finalText);
  emit({
    kind: p.finalText === null ? "assistant.delta" : "assistant.final",
    ...ids,
    itemId: p.itemId,
    text: p.finalText ?? p.text,
  });
};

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
const todoFirst =
  <K extends EventKind>(handler: EventHandler<K>): EventHandler<K> =>
  (dispatch, payload, event) =>
    dispatch.todos.event(event) ? undefined : handler(dispatch, payload, event);
const unhandled = () => {};

export const eventHandlers: { readonly [K in EventKind]: EventHandler<K> } = {
  sessionObservation: observedSession,

  sessionLost,
  contextOperation,
  sessionObservationLinked: linkedActivity,
  fileChanged: linkedActivity,

  requestOpened: todoFirst(ofAttempt(unhandled)),
  requestClosed: todoFirst(ofAttempt(unhandled)),
  deliveryWritten: todoFirst(ofAttempt(unhandled)),
  deliveryReceived: todoFirst(ofAttempt(inputReceived)),

  permissionApplied: ofAttempt(permissionApplied),
  quotaUpdated: ofAttempt(quotaUpdated),
  usageUpdated: ofAttempt(usageUpdated),
  contextUpdated: ofAttempt(contextUpdated),
  steerRead: ofAttempt(steerRead),
  childChanged: ofAttempt(childChanged),
  roundStarted: ofAttempt(roundStarted),
  toolActivity: ofAttempt(toolActivity),
  planChanged: ofAttempt(planChanged),
  contentDelta: ofAttempt(contentDelta),
  roundEnded: ofAttempt(roundEnded),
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
export function handleEvent(dispatch: Dispatch, event: AdapterEventEnvelope) {
  return handle(dispatch, event.payload, event);
}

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
    next() {
      const pending = primed ?? read();
      primed = null;
      return pending;
    },
    prime(pending: ReturnType<typeof read>) {
      primed = pending;
    },
  };
}

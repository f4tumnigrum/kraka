// What is put up for a live session so that the rest of the daemon can reach it, and how each
// of those is taken away again. A dispatch puts them up at three moments and takes all of them
// away at its end.
import { DeliveryIdSchema, type DeliveryId, type NativeRootTurnId } from "@kraka/protocol";
import { recordSteerSubmission } from "@kraka/environment";
import * as v from "valibot";
import { attachmentCarriers, type Live } from "./executor-dispatch";
import { workflowStopEndpoint } from "./workflow-stops";

/** The moments at which an endpoint may be put up, with what is known at each. */
type Moments = {
  /** The session is bound and its tools are installed. */
  bound: [];
  /** The input is written and no root was observed. The session may name the root it expects. */
  written: [pending: NativeRootTurnId | null];
  rootStarted: [root: NativeRootTurnId];
};
/** One way to reach a live session. It is put up at any of the moments it names. */
type LiveEndpoint = {
  readonly [M in keyof Moments]?: (live: Live, ...known: Moments[M]) => void;
} & {
  /**
   * Takes away what is up for this dispatch. It runs at the end of every dispatch, whether the
   * endpoint was put up or not: a dispatch that failed half way does not know how far it got.
   */
  readonly close: (live: Live) => void;
};

/** An ordinary stop interrupts the round. */
const interrupt = (live: Live) => {
  const { session, attemptId } = live;
  const { snapshot } = live.selection;
  const support = snapshot.matrix.stopRound;
  return support.kind === "native"
    ? async (id: DeliveryId) =>
        (
          await session.invoke(
            { capabilityVersion: snapshot.version, support },
            { kind: "stop", capability: "stopRound", deliveryId: id, attemptId },
          )
        ).kind === "ok"
    : null;
};
const ordinaryStop: LiveEndpoint = {
  // A root the session already names can be stopped before any of its events arrives.
  written(live, pending) {
    const stop = interrupt(live);
    if (pending && stop)
      live.stops.endpoints.set(live.attemptId, {
        root: pending,
        interrupt: stop,
        inspect: async () => {},
      });
  },
  // Once the root has started, a stop can also read its history to see how it ended.
  rootStarted(live, root) {
    const { session } = live;
    const { snapshot } = live.selection;
    const stop = interrupt(live),
      readSupport = snapshot.matrix.readHistory;
    if (stop)
      live.stops.endpoints.set(live.attemptId, {
        root,
        interrupt: stop,
        inspect: async () => {
          if (readSupport.kind === "native")
            await session.invoke(
              { capabilityVersion: snapshot.version, support: readSupport },
              {
                kind: "nativeAction",
                capability: "readHistory",
                deliveryId: v.parse(DeliveryIdSchema, crypto.randomUUID()),
                action: "readHistory",
                target: root,
              },
            );
        },
      });
  },
  close(live) {
    live.stops.endpoints.delete(live.attemptId);
  },
};

/** A force stop ends the round's native child. Every started root has an owner to ask for it. */
const forceStop: LiveEndpoint = {
  rootStarted(live, root) {
    const { store, session } = live;
    const { snapshot } = live.selection;
    const stopSupport = snapshot.matrix.stopRound;
    store.services.forceStops.live.set(live.attemptId, {
      root,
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
  },
  close(live) {
    live.store.services.forceStops.live.delete(live.attemptId);
  },
};

/** A steer inserts text into the running round, for an executor that takes it natively. */
const steer: LiveEndpoint = {
  rootStarted(live) {
    const { store, session, selection, steers, roundId, attemptId } = live;
    const { snapshot } = selection;
    const steer = selection.probe.declaration.steering.insertCurrent;
    if (steer.support.kind === "native" && steer.accepts.includes("text")) {
      const support = steer.support;
      const attached = snapshot.matrix.steerCurrentWithAttachments;
      steers.set(attemptId, async (input, id) => {
        const carriers =
          input.attachments.length && attached.kind === "native"
            ? attachmentCarriers(store, live.threadId, input.attachments)
            : null;
        const submission = await session.invoke(
          { capabilityVersion: snapshot.version, support },
          {
            kind: "steer",
            capability: carriers?.length ? "steerCurrentWithAttachments" : "steerCurrentRound",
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
  },
  close(live) {
    live.steers.delete(live.attemptId);
  },
};

/** A named workflow stop, for an executor that reports coordinated child work. */
const workflowStop: LiveEndpoint = {
  bound(live) {
    const { store, session, selection, threadId, attemptId, isCurrent, signal } = live;
    const workflowStops = workflowStopEndpoint(
      session,
      selection,
      threadId,
      attemptId,
      () => isCurrent() && !signal.aborted,
    );
    if (workflowStops) store.services.workflows.live.set(attemptId, workflowStops);
  },
  close(live) {
    live.store.services.workflows.live.delete(live.attemptId);
  },
};

/** The executor's grant to call tools for its own thread. dispatchExecutor installs it itself. */
const tools: LiveEndpoint = {
  close(live) {
    live.revokeTools?.();
  },
};

/** Compaction of the session's context. It is kept by thread, so only this binding's is taken away. */
const context: LiveEndpoint = {
  bound(live) {
    const { store, session, binding, threadId, isCurrent } = live;
    const { snapshot } = live.selection;
    const compact = snapshot.matrix.compactContext;
    store.services.context.live.set(threadId, {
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
            request: { kind: "compact", threadId, instructions },
          },
        );
        if (result.kind === "ok") return result.value.result;
        return {
          action: "compact",
          threadId,
          deliveryId: id,
          state:
            result.reason === "unsafeToRetry"
              ? { kind: "unknown", observedAt: Date.now() }
              : { kind: "failed", failedAt: Date.now(), reason: result.reason },
        };
      },
    });
  },
  close(live) {
    const { store, threadId } = live;
    const endpoint = store.services.context.live.get(threadId);
    if (endpoint && endpoint.binding === live.binding) {
      store.services.context.detach(endpoint);
      store.services.context.live.delete(threadId);
    }
  },
};

/**
 * Every endpoint of a live session, in the order they are taken away. The order is the one the
 * teardown always had, and it is kept rather than argued about. One part of it is visible: the
 * compaction is last, and it is closed before the session's todos are (see closeLive's caller).
 * Both write the journal, so their order is the order other readers receive the two changes in.
 * The five before it only remove entries held in memory, with nothing run in between.
 *
 * An endpoint added here is put up at its moments and taken away at the end without a change to
 * dispatchExecutor or to an event handler.
 */
const endpoints: readonly LiveEndpoint[] = [
  ordinaryStop,
  forceStop,
  steer,
  workflowStop,
  tools,
  context,
];

/** Puts up every endpoint that goes up at this moment. */
export function openLive<M extends keyof Moments>(live: Live, moment: M, ...known: Moments[M]) {
  for (const endpoint of endpoints) {
    // LiveEndpoint holds that a moment's function takes what is known at that moment. The
    // compiler does not carry that from the key to the value, so it is stated once here.
    const open = endpoint[moment] as ((live: Live, ...known: Moments[M]) => void) | undefined;
    open?.(live, ...known);
  }
}
/** Takes every endpoint away. Safe at any point after the session is bound. */
export function closeLive(live: Live) {
  for (const endpoint of endpoints) endpoint.close(live);
}
/** Takes the tool grant back ahead of the rest: at an abort, and when the round has ended. */
export function revokeLiveTools(live: Live) {
  tools.close(live);
}

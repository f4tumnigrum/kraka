import { DeliveryIdSchema, type DeliveryId, type NativeRootTurnId } from "@kraka/protocol";
import { recordSteerSubmission } from "@kraka/environment";
import * as v from "valibot";
import { attachmentCarriers, type Live } from "./executor-dispatch";
import { workflowStopEndpoint } from "./workflow-stops";

type Moments = {
  bound: [];
  written: [pending: NativeRootTurnId | null];
  rootStarted: [root: NativeRootTurnId];
};
type LiveEndpoint = {
  readonly [M in keyof Moments]?: (live: Live, ...known: Moments[M]) => void;
} & {
  readonly close: (live: Live) => void;
};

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
  written(live, pending) {
    const stop = interrupt(live);
    if (pending && stop)
      live.stops.endpoints.set(live.attemptId, {
        root: pending,
        interrupt: stop,
        inspect: async () => {},
      });
  },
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

const permission: LiveEndpoint = {
  rootStarted(live) {
    const { modes, session, selection, threadId, roundId, attemptId } = live;
    const { snapshot } = selection;
    const support = snapshot.matrix.changePermissionDuringRun;
    const effectiveAt = selection.probe.declaration.permission.changeEffective;
    if (!modes || support.kind === "unsupported") return;
    if (effectiveAt !== "now" && effectiveAt !== "nextTool") return;
    let applied = Promise.resolve();
    modes.set(threadId, {
      roundId,
      attemptId,
      effectiveAt,
      change(mode) {
        applied = applied
          .then(async () => {
            if (
              !live.isCurrent() ||
              live.signal.aborted ||
              modes.get(threadId)?.attemptId !== attemptId
            )
              return;
            live.requested = mode;
            await session.invoke(
              { capabilityVersion: snapshot.version, support },
              {
                kind: "setPermission",
                capability: "changePermissionDuringRun",
                deliveryId: v.parse(DeliveryIdSchema, crypto.randomUUID()),
                selected: mode,
              },
            );
          })
          .catch(() => {});
        return applied;
      },
    });
  },
  close(live) {
    if (live.modes?.get(live.threadId)?.attemptId === live.attemptId)
      live.modes.delete(live.threadId);
  },
};

const tools: LiveEndpoint = {
  close(live) {
    live.revokeTools?.();
  },
};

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

const endpoints: readonly LiveEndpoint[] = [
  ordinaryStop,
  forceStop,
  steer,
  workflowStop,
  permission,
  tools,
  context,
];

export function openLive<M extends keyof Moments>(live: Live, moment: M, ...known: Moments[M]) {
  for (const endpoint of endpoints) {
    const open = endpoint[moment] as ((live: Live, ...known: Moments[M]) => void) | undefined;
    open?.(live, ...known);
  }
}
export function closeLive(live: Live) {
  for (const endpoint of endpoints) endpoint.close(live);
}
export function revokeLiveTools(live: Live) {
  tools.close(live);
}

import type { SessionSnapshot } from "@kraka/client-runtime";
import type {
  EnvironmentId,
  Route,
  RouteDiagnostic,
  RouteFailureReason,
  RouteId,
  RouteStatus,
} from "@kraka/protocol";
import type { SshForward, SshForwardManager } from "./ssh-forward";
import type { CatalogRoute } from "./ssh-profiles";

export type RouteView = { close(): void; snapshot(): SessionSnapshot };
export type RouteSettled = {
  kind: "settled";
  environmentId: EnvironmentId;
  routeId: RouteId;
  epoch: number;
  result: "ready" | "unavailable";
  status: RouteStatus;
  diagnostics: RouteDiagnostic[];
};
export type RouteViewEvents = {
  snapshot(state: SessionSnapshot): void;
  diagnostic(diagnostic: RouteDiagnostic): void;
};
export type RouteSwitchHost<V extends RouteView> = {
  environmentId: EnvironmentId;
  route(routeId: RouteId): Promise<CatalogRoute | null>;
  forwards: SshForwardManager;
  epoch(): number;
  utcMilliseconds(): number;
  view(route: Route, events: RouteViewEvents, forward: SshForward | null): V;
  current(viewer: V | null): void;
  settled?(event: RouteSettled): void;
};

type Active<V> = { viewer: V; routeId: RouteId; forward: SshForward | null };
type Pending = {
  routeId: RouteId;
  promise: Promise<"ready" | "unavailable">;
  cancelled: boolean;
  cancel(): void;
};

export function routeSwitch<V extends RouteView>(host: RouteSwitchHost<V>) {
  const { environmentId, forwards } = host;
  const states = new Map<RouteId, { status: RouteStatus; diagnostics: RouteDiagnostic[] }>();
  let current: Active<V> | null = null;
  let pending: Pending | null = null;
  let lost: RouteId | null = null;
  let closed = false;
  const unavailable = (reason: RouteFailureReason): RouteStatus => ({
    kind: "unavailable",
    checkedAt: host.utcMilliseconds(),
    reason,
  });

  async function attempt(routeId: RouteId, token: Pending): Promise<"ready" | "unavailable"> {
    const route = await host.route(routeId);
    if (token.cancelled || closed || !route || route.environmentId !== environmentId)
      return "unavailable";
    const diagnostics: RouteDiagnostic[] = [];
    let settledOnce = false;
    let epoch = 0;
    function settle(result: RouteSettled["result"], status: RouteStatus) {
      states.set(routeId, { status, diagnostics });
      if (settledOnce) return;
      settledOnce = true;
      host.settled?.({
        kind: "settled",
        environmentId,
        routeId,
        epoch,
        result,
        status,
        diagnostics: [...diagnostics],
      });
    }
    let forward: SshForward | null = null;
    if (route.kind === "ssh" || route.sshProfileReference !== undefined) {
      const opened = await forwards.open({ environmentId, routeId });
      if (opened.kind !== "ready") {
        if (opened.epoch === null) return "unavailable";
        epoch = opened.epoch;
        if (opened.detail)
          diagnostics.push({
            routeId,
            environmentId,
            observedAt: host.utcMilliseconds(),
            detail: opened.detail,
          });
        settle("unavailable", unavailable("noResponse"));
        return "unavailable";
      }
      forward = opened.forward;
      epoch = forward.epoch;
      if (token.cancelled || closed) {
        await forwards.release(forward);
        return "unavailable";
      }
    } else epoch = host.epoch();
    if (current && current.viewer.snapshot().phase !== "sendable") {
      const dead = current;
      current = null;
      host.current(null);
      dead.viewer.close();
      if (dead.forward) void forwards.release(dead.forward);
    }
    const dialed: Route = {
      id: route.id,
      environmentId: route.environmentId,
      kind: route.kind,
      endpoint: forward?.origin ?? route.endpoint,
      status: { kind: "untested" },
    };
    const first = Promise.withResolvers<"ready" | "unavailable">();
    const early: SessionSnapshot[] = [];
    let viewer: V | undefined;
    let adopted = false;
    let failed = false;
    function end(mine: V) {
      mine.close();
      if (forward) void forwards.release(forward);
    }
    function handle(mine: V, state: SessionSnapshot) {
      if (state.phase === "sendable") {
        if (adopted || token.cancelled) return;
        adopted = true;
        const previous = current?.viewer === mine ? null : current;
        current = { viewer: mine, routeId, forward };
        lost = null;
        host.current(mine);
        previous?.viewer.close();
        if (previous?.forward && previous.forward !== forward)
          void forwards.release(previous.forward);
        if (forward) void forwards.accept(forward);
        settle("ready", { kind: "reachable", checkedAt: host.utcMilliseconds() });
        first.resolve("ready");
        return;
      }
      const owner = current?.viewer === mine;
      if (state.phase !== "failed" && state.phase !== "closed" && !(adopted && owner && forward))
        return;
      const reason =
        state.phase === "failed" && state.failure.stage === "route" && "reason" in state.failure
          ? state.failure.reason
          : "noResponse";
      if (!adopted) {
        if (token.cancelled || failed) return;
        failed = true;
        if (forward || current) end(mine);
        else {
          current = { viewer: mine, routeId, forward: null };
          host.current(mine);
        }
        settle("unavailable", unavailable(reason));
        first.resolve("unavailable");
      } else if (owner && forward) {
        current = null;
        lost = routeId;
        host.current(null);
        states.set(routeId, { status: unavailable(reason), diagnostics });
        end(mine);
      }
    }
    token.cancel = () => {
      token.cancelled = true;
      if (viewer && !adopted) end(viewer);
      first.resolve("unavailable");
    };
    const events: RouteViewEvents = {
      snapshot(state) {
        if (viewer) handle(viewer, state);
        else early.push(state);
      },
      diagnostic(diagnostic) {
        diagnostics.push(diagnostic);
      },
    };
    viewer = host.view(dialed, events, forward);
    if (forward) {
      const mine = viewer;
      void forward.exited.then(() => {
        if (!adopted) events.snapshot({ phase: "closed", generation: 0 });
        else if (current?.viewer === mine) handle(mine, { phase: "closed", generation: 0 });
      });
    }
    for (const state of early) handle(viewer, state);
    return first.promise;
  }

  return {
    connect(routeId: RouteId): Promise<"ready" | "unavailable"> {
      if (closed) return Promise.resolve("unavailable");
      if (current?.routeId === routeId && current.viewer.snapshot().phase === "sendable")
        return Promise.resolve("ready");
      if (pending?.routeId === routeId) return pending.promise;
      pending?.cancel();
      const token: Pending = {
        routeId,
        cancelled: false,
        cancel() {
          token.cancelled = true;
        },
        promise: Promise.resolve("unavailable"),
      };
      token.promise = attempt(routeId, token).finally(() => {
        if (pending === token) pending = null;
      });
      pending = token;
      return token.promise;
    },
    viewer: () => current?.viewer ?? null,
    state: (routeId: RouteId) => states.get(routeId),
    foreground() {
      if (!current && !pending && lost) void this.connect(lost);
    },
    async close() {
      closed = true;
      pending?.cancel();
      const last = current;
      current = null;
      last?.viewer.close();
      await forwards.closeAll();
    },
  };
}

import { expect, test } from "bun:test";
import * as v from "valibot";
import {
  DeviceIdSchema,
  DeviceKeyIdSchema,
  DevicePrincipalSchema,
  EnvironmentIdSchema,
  EnvironmentIdentitySchema,
  ROUTE_LIMITS,
  RouteCatalogSchema,
  RouteIdSchema,
  SshProfileSchema,
  describeHost,
  type Route,
} from "@kraka/protocol";
import {
  connectSavedRoute,
  selectRoute,
  type RouteClock,
  type SessionSnapshot,
  type SocketEvent,
} from "@kraka/client-runtime";
import { routeSwitch, type RouteSettled, type RouteViewEvents } from "./route-switch";
import {
  SshForwardManager,
  sshForwardArguments,
  type SshForward,
  type SshForwardEvent,
} from "./ssh-forward";
import { planSshRoute, resolveSshProfile, type CatalogRoute } from "./ssh-profiles";

const E = v.parse(EnvironmentIdSchema, "E");
const F = v.parse(EnvironmentIdSchema, "F");
const identity = v.parse(EnvironmentIdentitySchema, {
  id: "E",
  publicKey: "A".repeat(87),
  keyVersion: 1,
});
const direct: CatalogRoute = {
  id: v.parse(RouteIdSchema, "direct"),
  environmentId: E,
  kind: "lan",
  endpoint: "https://environment.test",
  status: { kind: "untested" },
};
const saved: CatalogRoute = {
  id: v.parse(RouteIdSchema, "ssh"),
  environmentId: E,
  kind: "ssh",
  endpoint: "http://127.0.0.1:4100",
  sshProfileReference: "workstation",
  status: { kind: "untested" },
};
const profile = v.parse(SshProfileSchema, {
  reference: "workstation",
  environmentId: "E",
  hostAlias: "devbox",
  remotePort: 4100,
});
const key = { environmentId: E, routeId: saved.id };
const tick = async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
};

class Clock implements RouteClock {
  now = 0;
  timers = new Set<{ at: number; call: () => void }>();
  nowMilliseconds() {
    return this.now;
  }
  utcMilliseconds() {
    return this.now + 1000000;
  }
  after(ms: number, call: () => void) {
    const timer = { at: this.now + ms, call };
    this.timers.add(timer);
    return () => {
      this.timers.delete(timer);
    };
  }
  advance(ms: number) {
    const end = this.now + ms;
    for (;;) {
      const timer = [...this.timers].sort((a, b) => a.at - b.at)[0];
      if (!timer || timer.at > end) break;
      this.now = timer.at;
      this.timers.delete(timer);
      timer.call();
    }
    this.now = end;
  }
}

function tunnels(ports: number[], resolve = async () => profile as typeof profile | null) {
  const clock = new Clock();
  const events: SshForwardEvent[] = [];
  const children: Array<{
    pid: number;
    args: readonly string[];
    killed: boolean;
    say(...lines: string[]): void;
    exit(): void;
  }> = [];
  let epoch = 0;
  const manager = new SshForwardManager({
    profile: resolve,
    freePort: async () => {
      const port = ports.shift();
      if (port === undefined) throw Error("No fixture port left");
      return port;
    },
    launch(args) {
      const listeners: Array<(line: string) => void> = [];
      const exited = Promise.withResolvers<void>();
      const child = {
        pid: 7000 + children.length,
        args,
        killed: false,
        say: (...lines: string[]) => {
          for (const line of lines) for (const listener of listeners) listener(line);
        },
        exit: () => exited.resolve(),
      };
      children.push(child);
      return {
        pid: child.pid,
        lines: (listener) => {
          listeners.push(listener);
        },
        exited: exited.promise,
        kill() {
          child.killed = true;
          exited.resolve();
        },
      };
    },
    after: (ms, call) => clock.after(ms, call),
    epoch: () => ++epoch,
    observe: (event) => events.push(event),
  });
  const child = (i: number) => {
    const found = children[i];
    if (!found) throw Error(`Missing SSH child ${i}`);
    return found;
  };
  const ready = (i: number, port: number) =>
    child(i).say(
      "debug1: Server host key: ssh-ed25519 SHA256:fixture",
      "debug1: Host '[127.0.0.1]:2200' is known and matches the ED25519 host key.",
      'Authenticated to 127.0.0.1 ([127.0.0.1]:2200) using "publickey".',
      `debug1: Local forwarding listening on 127.0.0.1 port ${port}.`,
      "debug1: channel 0: new port-listener [port listener] (inactive timeout: 0)",
    );
  return { manager, clock, events, children, child, ready };
}
async function opened(t: ReturnType<typeof tunnels>, i: number, port: number) {
  const open = t.manager.open(key);
  await tick();
  t.ready(i, port);
  const result = await open;
  if (result.kind !== "ready") throw Error("Expected a ready forward");
  return result.forward;
}

/** The shared route supervisor behind a local session adapter, with a counted device signer. */
function supervised(clock: Clock) {
  const signed: string[] = [];
  const sockets: Array<{ url: URL; emit(event: SocketEvent): void; closed: number[] }> = [];
  const selectors: Array<ReturnType<typeof selectRoute>> = [];
  let serial = 0;
  function view(route: Route, events: RouteViewEvents, _forward: SshForward | null) {
    let state: SessionSnapshot = { phase: "opening", generation: 1 };
    const selector = selectRoute({
      expectedIdentity: identity,
      orderedRoutes: [route],
      activeEpoch: 1,
      clock,
      random: { bytes: (length) => new Uint8Array(length).fill(length === 4 ? 0 : ++serial) },
      credentials: {
        identity,
        principal: v.parse(DevicePrincipalSchema, {
          kind: "device",
          id: "principal",
          ownerId: "owner",
          deviceId: "device",
        }),
        signer: {
          kind: "device",
          deviceId: v.parse(DeviceIdSchema, "device"),
          keyId: v.parse(DeviceKeyIdSchema, "key"),
        },
        async sign(text) {
          signed.push(text);
          return "S".repeat(86);
        },
      },
      verify: async (_key, _text, signature) => signature === "S".repeat(86),
      dial(url, emit) {
        const closed: number[] = [];
        sockets.push({ url: new URL(url), emit, closed });
        return { send() {}, close: (code) => closed.push(code) };
      },
      observe(event) {
        if (event.kind === "diagnostic") events.diagnostic(event.diagnostic);
        if (event.kind !== "route" || event.status.kind !== "unavailable") return;
        state = {
          phase: "failed",
          generation: 1,
          failure: { stage: "route", reason: event.status.reason },
        };
        events.snapshot(state);
      },
    });
    selectors.push(selector);
    return {
      snapshot: () => state,
      close() {
        selector.close();
        state = { phase: "closed", generation: 1 };
        events.snapshot(state);
      },
    };
  }
  function hello(i: number, from = identity) {
    const socket = sockets[i];
    if (!socket) throw Error(`Missing socket ${i}`);
    socket.emit({
      kind: "frame",
      value: {
        kind: "server.hello",
        identity: from,
        identityProof: "S".repeat(86),
        connectionId: `c${i}`,
        challengeId: `q${i}`,
        challenge: "Q".repeat(43),
        clientNonce: socket.url.searchParams.get("nonce"),
        protocolVersion: { major: 1, minor: 0 },
        features: [],
      },
    });
  }
  return { view, signed, sockets, selectors, hello };
}
function switching<V extends { close(): void; snapshot(): SessionSnapshot }>(
  t: ReturnType<typeof tunnels>,
  view: (route: Route, events: RouteViewEvents, forward: SshForward | null) => V,
  rows: CatalogRoute[] = [direct, saved],
) {
  const settled: RouteSettled[] = [];
  const owners: Array<V | null> = [];
  let epoch = 100;
  const routes = routeSwitch<V>({
    environmentId: E,
    route: async (id) => rows.find((row) => row.id === id) ?? null,
    forwards: t.manager,
    epoch: () => ++epoch,
    utcMilliseconds: () => t.clock.utcMilliseconds(),
    view,
    current: (viewer) => owners.push(viewer),
    settled: (event) => settled.push(event),
  });
  return { routes, settled, owners };
}

test("a saved profile resolves only for its environment", async () => {
  expect(resolveSshProfile([profile], E, saved)).toEqual(profile);
  expect(resolveSshProfile([profile], F, { ...saved, environmentId: F })).toBeNull();
  expect(resolveSshProfile([], E, saved)).toBeNull();
  expect(resolveSshProfile([profile], E, { ...saved, sshProfileReference: "other" })).toBeNull();
  expect(
    resolveSshProfile([profile], E, { ...saved, endpoint: "http://127.0.0.1:4101" }),
  ).toBeNull();
  expect(resolveSshProfile([profile], E, direct)).toBeNull();

  const plan = planSshRoute([], [direct], E, saved, profile);
  expect(plan.routes).toEqual([direct, saved]);
  expect(plan.profiles).toEqual([profile]);
  expect(planSshRoute(plan.profiles, plan.routes, E, saved, profile).routes).toEqual([
    direct,
    saved,
  ]);
  expect(() => planSshRoute([{ ...profile, environmentId: F }], [], E, saved, profile)).toThrow();
  expect(() => planSshRoute([], [], F, { ...saved, environmentId: F }, profile)).toThrow();
  for (const hostAlias of ["-oProxyCommand=x", "user@host", "host name", "host:22", ""])
    expect(v.safeParse(SshProfileSchema, { ...profile, hostAlias }).success).toBe(false);
  for (const extra of [{ password: "p" }, { privateKey: "k" }, { command: "ssh host" }])
    expect(v.safeParse(SshProfileSchema, { ...profile, ...extra }).success).toBe(false);
  expect(
    v.safeParse(RouteCatalogSchema.entries.environments.item.entries.routes.item, {
      ...saved,
      command: "ssh devbox",
    }).success,
  ).toBe(false);

  // A reference that does not resolve starts no process and opens no epoch.
  const t = tunnels([5001], async () => null);
  expect(await t.manager.open(key)).toEqual({
    kind: "unavailable",
    epoch: null,
    reason: "unknownRoute",
  });
  const foreign = tunnels([5001], async () => ({ ...profile, environmentId: F }));
  expect((await foreign.manager.open(key)).kind).toBe("unavailable");
  expect([t.children.length, foreign.children.length]).toEqual([0, 0]);
}, 30000);

test("the tunnel command is an argument vector built from the saved profile", () => {
  expect(sshForwardArguments(profile, 5001)).toEqual([
    "-N",
    "-o",
    "BatchMode=yes",
    "-o",
    "ExitOnForwardFailure=yes",
    "-o",
    "StrictHostKeyChecking=yes",
    "-o",
    "LogLevel=DEBUG1",
    "-L",
    "127.0.0.1:5001:127.0.0.1:4100",
    "--",
    "devbox",
  ]);
  expect(sshForwardArguments(profile, 5001, "/fixture/config").slice(0, 2)).toEqual([
    "-F",
    "/fixture/config",
  ]);
}, 30000);

test("a host key change stops before device signing", async () => {
  const t = tunnels([5001, 5002]);
  const s = supervised(t.clock);
  const { routes, settled } = switching(t, s.view);
  const result = routes.connect(saved.id);
  await tick();
  t.child(0).say(
    "debug1: Server host key: ssh-ed25519 SHA256:changed",
    "@    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @",
    "Host key for [127.0.0.1]:2200 has changed and you have requested strict checking.",
    "Host key verification failed.",
  );
  t.child(0).exit();
  expect(await result).toBe("unavailable");
  expect(settled).toEqual([
    {
      kind: "settled",
      environmentId: E,
      routeId: saved.id,
      epoch: 1,
      result: "unavailable",
      status: { kind: "unavailable", checkedAt: 1000000, reason: "noResponse" },
      diagnostics: [
        {
          routeId: saved.id,
          environmentId: E,
          observedAt: 1000000,
          detail: { stage: "sshHostKey", reason: "keyChanged" },
        },
      ],
    },
  ]);
  // No other port is tried, no business socket is opened and nothing is signed.
  expect(t.children).toHaveLength(1);
  expect(s.sockets).toHaveLength(0);
  expect(s.signed).toHaveLength(0);
  expect(routes.state(saved.id)?.status.kind).toBe("unavailable");
  expect(t.manager.status(key)).toEqual({ kind: "closed" });

  const unknown = tunnels([5001]);
  const open = unknown.manager.open(key);
  await tick();
  unknown
    .child(0)
    .say(
      "No ED25519 host key is known for [127.0.0.1]:2200 and you have requested strict checking.",
      "Host key verification failed.",
    );
  unknown.child(0).exit();
  expect(await open).toMatchObject({
    reason: "hostKey",
    detail: { stage: "sshHostKey", reason: "unknownHost" },
  });
}, 30000);

test("a failed bind retries with a new local port", async () => {
  const t = tunnels([5001, 5002]);
  const open = t.manager.open(key);
  await tick();
  expect(t.manager.status(key)).toEqual({ kind: "opening" });
  // SSH announces the listener before it reports that the bind failed.
  t.child(0).say(
    "debug1: Local forwarding listening on 127.0.0.1 port 5001.",
    "bind [127.0.0.1]:5001: Address already in use",
    "channel_setup_fwd_listener_tcpip: cannot listen to port: 5001",
    "Could not request local forwarding.",
  );
  t.child(0).exit();
  await tick();
  t.ready(1, 5002);
  const result = await open;
  if (result.kind !== "ready") throw Error("Expected the second bind to succeed");
  expect(result.forward).toMatchObject({
    ...key,
    epoch: 1,
    pid: 7001,
    localPort: 5002,
    origin: "http://127.0.0.1:5002",
    hostKey: { algorithm: "ssh-ed25519", fingerprint: "SHA256:fixture" },
  });
  expect(t.children.map((child) => child.args.at(-3))).toEqual([
    "127.0.0.1:5001:127.0.0.1:4100",
    "127.0.0.1:5002:127.0.0.1:4100",
  ]);
  expect(t.events).toEqual([
    { ...key, kind: "spawned", epoch: 1, pid: 7000, attempt: 1 },
    { ...key, kind: "exited", epoch: 1, pid: 7000 },
    { ...key, kind: "spawned", epoch: 1, pid: 7001, attempt: 2 },
    { ...key, kind: "bound", epoch: 1, pid: 7001, localPort: 5002 },
  ]);
  expect(t.manager.status(key)).toEqual({ kind: "ready", epoch: 1, pid: 7001, localPort: 5002 });

  const busy = tunnels([6001, 6002, 6003, 6004]);
  const exhausted = busy.manager.open(key);
  for (let i = 0; i < ROUTE_LIMITS.sshBindAttempts; i++) {
    await tick();
    busy.child(i).say(`bind [127.0.0.1]:${6001 + i}: Address already in use`);
    busy.child(i).exit();
  }
  expect(await exhausted).toEqual({ kind: "unavailable", epoch: 1, reason: "bindFailed" });
  expect(busy.children).toHaveLength(3);

  const silent = tunnels([7001, 7002]);
  const late = silent.manager.open(key);
  await tick();
  silent.clock.advance(ROUTE_LIMITS.sshReadyTimeoutMs - 1);
  expect(silent.child(0).killed).toBe(false);
  silent.clock.advance(1);
  expect(await late).toEqual({ kind: "unavailable", epoch: 1, reason: "notReady" });
  expect(silent.children).toHaveLength(1);
  expect(silent.child(0).killed).toBe(true);
}, 30000);

test("a refused remote connect is reported by the tunnel that saw it", async () => {
  const t = tunnels([5001]);
  const forward = await opened(t, 0, 5001);
  const refused = forward.watch().closed();
  t.child(0).say(
    "debug1: Connection to port 5001 forwarding to 127.0.0.1 port 4100 requested.",
    "channel 1: open failed: connect failed: Connection refused",
    "debug1: channel 1: free: direct-tcpip: listening port 5001 for 127.0.0.1 port 4100",
  );
  expect(await refused).toBe("connectionRefused");
  const reset = forward.watch().closed();
  t.child(0).say("debug1: channel 2: free: direct-tcpip: listening port 5001");
  expect(await reset).toBeUndefined();
  const gone = forward.watch().closed();
  t.child(0).exit();
  expect(await gone).toBeUndefined();
}, 30000);

test("an authenticated wrong environment reports its ID without a device proof", async () => {
  const t = tunnels([5001]);
  const s = supervised(t.clock);
  const { routes, settled } = switching(t, s.view);
  const result = routes.connect(saved.id);
  await tick();
  t.ready(0, 5001);
  await tick();
  // The identity deadline belongs to the local forward origin, which exists only now.
  expect(s.sockets[0]?.url.origin).toBe("ws://127.0.0.1:5001");
  s.hello(
    0,
    v.parse(EnvironmentIdentitySchema, { ...identity, id: "F", publicKey: "B".repeat(87) }),
  );
  expect(await result).toBe("unavailable");
  expect(settled[0]).toMatchObject({
    epoch: 1,
    result: "unavailable",
    status: { reason: { kind: "wrongEnvironment", actualEnvironmentId: "F" } },
  });
  expect(s.signed).toHaveLength(0);
  expect(t.child(0).killed).toBe(true);
}, 30000);

test("a previous forward closes only after its replacement is configured", async () => {
  const t = tunnels([5001, 5002, 5003]);
  const views: Array<{
    route: Route;
    forward: SshForward | null;
    closed: boolean;
    push(state: SessionSnapshot): void;
  }> = [];
  const { routes, settled, owners } = switching(t, (route, events, forward) => {
    let state: SessionSnapshot = { phase: "opening", generation: 1 };
    const record = {
      route,
      forward,
      closed: false,
      push(next: SessionSnapshot) {
        state = next;
        events.snapshot(next);
      },
    };
    views.push(record);
    return {
      snapshot: () => state,
      close() {
        record.closed = true;
        record.push({ phase: "closed", generation: 1 });
      },
    };
  });
  const view = (i: number) => {
    const found = views[i];
    if (!found) throw Error(`Missing view ${i}`);
    return found;
  };
  const sendable = (i: number): SessionSnapshot =>
    ({ phase: "sendable", generation: i }) as SessionSnapshot;

  const first = routes.connect(saved.id);
  expect(routes.connect(saved.id)).toBe(first);
  await tick();
  t.ready(0, 5001);
  await tick();
  expect(view(0).route).toEqual({
    ...direct,
    id: saved.id,
    kind: "ssh",
    endpoint: "http://127.0.0.1:5001",
  });
  view(0).push(sendable(1));
  expect(await first).toBe("ready");
  expect(await routes.connect(saved.id)).toBe("ready");
  expect(t.children).toHaveLength(1);

  // The session is lost. Its epoch ends with its tunnel, and the reconnect gets a new port and epoch.
  view(0).push({ phase: "opening", generation: 2 });
  expect(view(0).closed).toBe(true);
  expect(t.child(0).killed).toBe(true);
  expect(routes.viewer()).toBeNull();
  const second = routes.connect(saved.id);
  await tick();
  t.ready(1, 5002);
  await tick();
  view(1).push(sendable(2));
  expect(await second).toBe("ready");
  expect(settled.map((event) => [event.epoch, event.result])).toEqual([
    [1, "ready"],
    [2, "ready"],
  ]);

  // A direct replacement keeps the SSH session and tunnel until its own configuration is installed.
  const third = routes.connect(direct.id);
  await tick();
  expect(view(2).route.endpoint).toBe(direct.endpoint);
  expect([view(1).closed, t.child(1).killed]).toEqual([false, false]);
  view(2).push(sendable(3));
  expect(await third).toBe("ready");
  expect([view(1).closed, t.child(1).killed]).toEqual([true, true]);
  expect(owners.at(-1)).toBe(routes.viewer());

  // A replacement that fails is released and the current session stays.
  const fourth = routes.connect(saved.id);
  await tick();
  t.ready(2, 5003);
  await tick();
  view(3).push({
    phase: "failed",
    generation: 1,
    failure: { stage: "route", reason: "connectionRefused" },
  });
  expect(await fourth).toBe("unavailable");
  expect([view(3).closed, t.child(2).killed, view(2).closed]).toEqual([true, true, false]);
  expect(routes.state(saved.id)?.status).toMatchObject({ reason: "connectionRefused" });
  await routes.close();
  expect(view(2).closed).toBe(true);
}, 30000);

test("closing a forward leaves the remote host status unknown", async () => {
  const t = tunnels([5001]);
  const s = supervised(t.clock);
  const forward = await opened(t, 0, 5001);
  const session = s.view(
    { ...direct, id: saved.id, kind: "ssh", endpoint: forward.origin },
    {
      snapshot() {},
      diagnostic() {},
    },
    forward,
  );
  s.hello(0);
  await tick();
  const selector = s.selectors[0];
  if (!selector) throw Error("Missing route supervisor");
  expect(selector.status(saved.id)?.kind).toBe("reachable");

  await t.manager.close(key);
  s.sockets[0]?.emit({ kind: "closed" });
  // Only the owned child stopped. No other command ran and no host exit was recorded.
  expect(t.child(0).killed).toBe(true);
  expect(t.children).toHaveLength(1);
  expect(t.events.at(-1)).toEqual({ ...key, kind: "exited", epoch: 1, pid: 7000 });
  expect(t.manager.status(key)).toEqual({ kind: "closed" });
  expect(selector.status(saved.id)).toMatchObject({ kind: "unavailable", reason: "noResponse" });
  expect(selector.hostStatus()).toEqual(describeHost(null, null));
  expect(selector.hostStatus()).toEqual({ kind: "unknown", lastObservedAt: null });
  session.close();
}, 30000);

test("a browser without a bridge cannot open SSH", async () => {
  const catalog = v.parse(RouteCatalogSchema, {
    formatVersion: 1,
    environments: [
      {
        environmentId: E,
        pinnedIdentity: identity,
        preferredRouteId: direct.id,
        routes: [direct, saved],
      },
    ],
  });
  const input = { environmentId: E, routeId: saved.id };
  // The local result names the route and nothing else: no forward address and no host key.
  expect(await connectSavedRoute({}, catalog, input)).toEqual({ kind: "unsupported", ...input });
  expect(await connectSavedRoute({}, catalog, { environmentId: E, routeId: direct.id })).toEqual({
    kind: "direct",
    route: direct,
  });
  expect(await connectSavedRoute({}, catalog, { environmentId: F, routeId: saved.id })).toEqual({
    kind: "unavailable",
    environmentId: F,
    routeId: saved.id,
  });
  const calls: unknown[] = [];
  const desktop = {
    async connectRoute(request: typeof input) {
      calls.push(request);
      return "ready" as const;
    },
  };
  expect(await connectSavedRoute({ desktop }, catalog, input)).toEqual({ kind: "ready", ...input });
  expect(calls).toEqual([input]);
}, 30000);

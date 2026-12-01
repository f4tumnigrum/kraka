import { observeNativeThread, type InstalledThread } from "@kraka/client-runtime/native-thread";
import type { EnvironmentId, RouteId, ThreadId } from "@kraka/protocol";
import type { openDesktopProfile } from "./profile";
import { routeSwitch } from "./route-switch";
import { SshForwardManager } from "./ssh-forward";
import { freeLoopbackPort, spawnSystemSsh } from "./ssh-process";

type Profile = Awaited<ReturnType<typeof openDesktopProfile>>;
type Viewer = ReturnType<typeof observeNativeThread>;

export function savedRoutes(host: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  profile: Pick<Profile, "registration" | "sign" | "store" | "route" | "sshProfile">;
  sshConfig?: string;
  observed(record: object): void;
  installed(record: InstalledThread | undefined): void;
  changed?(): void;
}) {
  const { environmentId, threadId, profile } = host;
  let viewer: Viewer | undefined;
  let epochs = 0,
    deviceSignatures = 0;
  const forwards = new SshForwardManager({
    profile: (key) =>
      key.environmentId === environmentId ? profile.sshProfile(key.routeId) : Promise.resolve(null),
    freePort: freeLoopbackPort,
    launch: spawnSystemSsh,
    after(ms, callback) {
      const timer = setTimeout(callback, ms);
      return () => clearTimeout(timer);
    },
    epoch: () => ++epochs,
    ...(host.sshConfig && { configFile: host.sshConfig }),
    observe: host.observed,
  });
  const routes = routeSwitch<Viewer>({
    environmentId,
    route: (id) => profile.route(id),
    forwards,
    epoch: () => ++epochs,
    utcMilliseconds: Date.now,
    current(next) {
      viewer = next ?? undefined;
      host.installed(undefined);
    },
    settled: (result) => host.observed({ ...result, deviceSignatures }),
    view(route, events, forward) {
      const own: { viewer?: Viewer } = {};
      own.viewer = observeNativeThread({
        route,
        registration: profile.registration,
        sign(text) {
          deviceSignatures++;
          return profile.sign(text);
        },
        store: profile.store,
        threadId,
        snapshot(state) {
          if (viewer === own.viewer && state.phase !== "sendable") host.installed(undefined);
          events.snapshot(state);
          host.changed?.();
        },
        installed(record) {
          if (viewer === own.viewer) host.installed(record);
        },
        failed() {
          if (viewer === own.viewer) host.changed?.();
        },
        diagnostic: events.diagnostic,
        ...(forward && { transport: () => forward.watch() }),
      });
      return own.viewer;
    },
  });
  return {
    connect: (routeId: RouteId) => routes.connect(routeId),
    viewer: () => viewer,
    state: routes.state,
    foreground() {
      viewer?.foreground();
      routes.foreground();
    },
    close: () => routes.close(),
  };
}

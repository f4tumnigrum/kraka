import {
  ROUTE_LIMITS,
  type EnvironmentId,
  type RouteDiagnostic,
  type RouteId,
  type SshProfile,
} from "@kraka/protocol";
import { sshTargetArguments } from "./ssh-command";

export type ForwardKey = { environmentId: EnvironmentId; routeId: RouteId };
export type SshHostKeyFailure = Extract<RouteDiagnostic["detail"], { stage: "sshHostKey" }>;

export type SshChild = {
  pid: number;
  lines(listener: (line: string) => void): void;
  exited: Promise<void>;
  kill(): void;
};
export type SshForwardEvent = ForwardKey & { epoch: number; pid: number } & (
    | { kind: "spawned"; attempt: number }
    | { kind: "bound"; localPort: number }
    | { kind: "exited" }
  );
export type SshForwardHost = {
  profile(key: ForwardKey): Promise<SshProfile | null>;
  freePort(): Promise<number>;
  launch(args: readonly string[]): SshChild;
  after(milliseconds: number, callback: () => void): () => void;
  epoch(): number;
  configFile?: string;
  observe?(event: SshForwardEvent): void;
};

export type SshForward = ForwardKey & {
  readonly epoch: number;
  readonly pid: number;
  readonly localPort: number;
  readonly origin: string;
  readonly hostKey: { algorithm: string; fingerprint: string } | null;
  readonly exited: Promise<void>;
  watch(): { closed(): Promise<"connectionRefused" | undefined> };
};
export type SshForwardOpen =
  | { kind: "ready"; forward: SshForward }
  | {
      kind: "unavailable";
      epoch: number | null;
      reason:
        | "unknownRoute"
        | "hostKey"
        | "login"
        | "bindFailed"
        | "notReady"
        | "exited"
        | "closed";
      detail?: SshHostKeyFailure;
    };
export type SshForwardStatus =
  | { kind: "closed" }
  | { kind: "opening" }
  | { kind: "ready"; epoch: number; pid: number; localPort: number };

const LISTENING = /^debug1: Local forwarding listening on 127\.0\.0\.1 port (\d+)\.$/;
const LISTENER = /^debug1: channel \d+: new (?:\S+ )?\[port listener\]/;
const HOST_KEY = /^debug1: Server host key: (\S+) (SHA256:\S+)$/;
const KEY_CHANGED = /REMOTE HOST IDENTIFICATION HAS CHANGED/;
const KEY_UNKNOWN = /^No \S+ host key is known for .+ and you have requested strict checking\.$/;
const KEY_REJECTED = /^Host key verification failed\.$|REVOKED HOST KEY DETECTED/;
const BIND_FAILED =
  /^bind \[?127\.0\.0\.1\]?:\d+: |cannot listen to port: \d+|^Could not request local forwarding\.$/;
const LOGIN_DENIED = /^.+: Permission denied \(|^Too many authentication failures/;
const REFUSED = /^channel \d+: open failed: connect failed: Connection refused/;
const CHANNEL_FREED = /^debug1: channel \d+: free: direct-tcpip/;

type Live = {
  forward: SshForward | null;
  child: SshChild;
  exited: boolean;
  close(): Promise<void>;
};
type Entry = { opening: Promise<SshForwardOpen> | null; cancelled: boolean; live: Set<Live> };
type Attempt =
  | { kind: "ready"; forward: SshForward }
  | {
      kind: "failed";
      reason: Extract<SshForwardOpen, { kind: "unavailable" }>["reason"];
      detail?: SshHostKeyFailure;
    };

export function sshForwardArguments(
  profile: Pick<SshProfile, "hostAlias" | "remotePort" | "user" | "port">,
  localPort: number,
  configFile?: string,
) {
  return [
    ...(configFile ? ["-F", configFile] : []),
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
    `127.0.0.1:${localPort}:127.0.0.1:${profile.remotePort}`,
    ...sshTargetArguments(profile),
    "--",
    profile.hostAlias,
  ];
}

export class SshForwardManager {
  private readonly entries = new Map<string, Entry>();
  constructor(private readonly host: SshForwardHost) {}

  private entry(key: ForwardKey) {
    const name = JSON.stringify([key.environmentId, key.routeId]);
    let entry = this.entries.get(name);
    if (!entry) {
      entry = { opening: null, cancelled: false, live: new Set() };
      this.entries.set(name, entry);
    }
    return entry;
  }

  open(key: ForwardKey): Promise<SshForwardOpen> {
    const entry = this.entry(key);
    entry.cancelled = false;
    entry.opening ??= this.start(key, entry).finally(() => {
      entry.opening = null;
    });
    return entry.opening;
  }

  private async start(key: ForwardKey, entry: Entry): Promise<SshForwardOpen> {
    const profile = await this.host.profile(key);
    if (!profile || profile.environmentId !== key.environmentId)
      return { kind: "unavailable", epoch: null, reason: "unknownRoute" };
    const epoch = this.host.epoch();
    for (let attempt = 1; attempt <= ROUTE_LIMITS.sshBindAttempts; attempt++) {
      if (entry.cancelled) return { kind: "unavailable", epoch, reason: "closed" };
      const port = await this.host.freePort();
      if (entry.cancelled) return { kind: "unavailable", epoch, reason: "closed" };
      const result = await this.attempt(key, entry, epoch, attempt, port, profile);
      if (result.kind === "ready") return result;
      if (result.reason !== "bindFailed")
        return {
          kind: "unavailable",
          epoch,
          reason: entry.cancelled ? "closed" : result.reason,
          ...(result.detail && { detail: result.detail }),
        };
    }
    return { kind: "unavailable", epoch, reason: "bindFailed" };
  }

  private attempt(
    key: ForwardKey,
    entry: Entry,
    epoch: number,
    attempt: number,
    port: number,
    profile: SshProfile,
  ): Promise<Attempt> {
    const { host } = this;
    const child = host.launch(sshForwardArguments(profile, port, host.configFile));
    const settled = Promise.withResolvers<Attempt>();
    const waiting = new Set<(refused: boolean) => void>();
    let refusals = 0;
    let announced: number | null = null;
    let hostKey: SshForward["hostKey"] = null;
    let failure: Extract<Attempt, { kind: "failed" }> | null = null;
    let ready = false;
    const live: Live = {
      forward: null,
      child,
      exited: false,
      async close() {
        if (!live.exited) child.kill();
        await child.exited;
      },
    };
    entry.live.add(live);
    host.observe?.({ ...key, kind: "spawned", epoch, pid: child.pid, attempt });
    const expire = host.after(ROUTE_LIMITS.sshReadyTimeoutMs, () => {
      failure ??= { kind: "failed", reason: "notReady" };
      child.kill();
    });
    child.lines((raw) => {
      const line = raw.trimEnd();
      if (ready) {
        if (REFUSED.test(line)) {
          refusals++;
          for (const resolve of [...waiting]) resolve(true);
        } else if (CHANNEL_FREED.test(line)) for (const resolve of [...waiting]) resolve(false);
        return;
      }
      const key256 = HOST_KEY.exec(line);
      const listening = LISTENING.exec(line);
      if (key256?.[1] && key256[2]) hostKey = { algorithm: key256[1], fingerprint: key256[2] };
      else if (listening) announced = Number(listening[1]);
      else if (KEY_CHANGED.test(line))
        failure = {
          kind: "failed",
          reason: "hostKey",
          detail: { stage: "sshHostKey", reason: "keyChanged" },
        };
      else if (KEY_UNKNOWN.test(line))
        failure ??= {
          kind: "failed",
          reason: "hostKey",
          detail: { stage: "sshHostKey", reason: "unknownHost" },
        };
      else if (KEY_REJECTED.test(line))
        failure ??= {
          kind: "failed",
          reason: "hostKey",
          detail: { stage: "sshHostKey", reason: "rejected" },
        };
      else if (LOGIN_DENIED.test(line)) failure ??= { kind: "failed", reason: "login" };
      else if (BIND_FAILED.test(line)) failure ??= { kind: "failed", reason: "bindFailed" };
      else if (LISTENER.test(line) && announced !== null && !failure && !entry.cancelled) {
        ready = true;
        expire();
        const forward: SshForward = {
          ...key,
          epoch,
          pid: child.pid,
          localPort: announced,
          origin: `http://127.0.0.1:${announced}`,
          hostKey,
          exited: child.exited,
          watch() {
            const mark = refusals;
            return {
              closed: () =>
                new Promise((resolve) => {
                  if (refusals > mark) return resolve("connectionRefused");
                  if (live.exited) return resolve(undefined);
                  const settle = (refused: boolean) => {
                    waiting.delete(settle);
                    resolve(refused ? "connectionRefused" : undefined);
                  };
                  waiting.add(settle);
                }),
            };
          },
        };
        live.forward = forward;
        host.observe?.({ ...key, kind: "bound", epoch, pid: child.pid, localPort: announced });
        settled.resolve({ kind: "ready", forward });
      }
    });
    void child.exited.then(() => {
      live.exited = true;
      expire();
      entry.live.delete(live);
      for (const resolve of [...waiting]) resolve(false);
      host.observe?.({ ...key, kind: "exited", epoch, pid: child.pid });
      settled.resolve(failure ?? { kind: "failed", reason: "exited" });
    });
    return settled.promise;
  }

  status(key: ForwardKey): SshForwardStatus {
    const entry = this.entry(key);
    const ready = [...entry.live].reverse().find((live) => live.forward && !live.exited)?.forward;
    if (entry.opening) return { kind: "opening" };
    return ready
      ? { kind: "ready", epoch: ready.epoch, pid: ready.pid, localPort: ready.localPort }
      : { kind: "closed" };
  }

  async accept(forward: SshForward) {
    const stale = [...this.entry(forward).live].filter((live) => live.forward !== forward);
    await Promise.all(stale.map((live) => live.close()));
  }

  async release(forward: SshForward) {
    await Promise.all(
      [...this.entry(forward).live]
        .filter((live) => live.forward === forward)
        .map((live) => live.close()),
    );
  }

  async close(key: ForwardKey) {
    const entry = this.entry(key);
    entry.cancelled = true;
    await Promise.all([...entry.live].map((live) => live.close()));
    await entry.opening?.catch(() => {});
  }

  async closeAll() {
    await Promise.all(
      [...this.entries.values()].map(async (entry) => {
        entry.cancelled = true;
        await Promise.all([...entry.live].map((live) => live.close()));
        await entry.opening?.catch(() => {});
      }),
    );
  }
}

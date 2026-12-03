import * as v from "valibot";
import {
  canonicalJson,
  CommandIdSchema,
  DESKTOP_WORK_LIMITS,
  hasMethodPermissions,
  keyString,
  LINK_FACTS_MINOR,
  REQUEST_METHODS,
  ROUTE_LIMITS,
  sameHead,
  type CommandReceipt,
  type ControlMessage,
  type DesktopWorkFailure,
  type DesktopWorkPush,
  type DesktopWorkReply,
  type DesktopWorkRequest,
  type EarlierSettledPage,
  type EarlierSettledRequest,
  type EnvironmentId,
  type GitStatusChanged,
  type HistoryAnchorId,
  type HistoryPage,
  type InputContent,
  type PrivateSecretRequest,
  type ProjectId,
  shouldRenewDeviceKey,
  type DeviceKey as DeviceKeyRecord,
  type RegisteredDevice,
  type Route,
  type SyncCursor,
  type ThreadId,
  type UploadedAttachment,
} from "@kraka/protocol";
import {
  emptyThreadCache,
  installedList,
  inputScopeKey,
  type InputOutbox,
  type InputScope,
  type OutboxConnection,
  type PendingInput,
  type SessionSnapshot,
  type ThreadCache,
  type ThreadCacheStore,
  type ThreadInstallation,
  type ThreadReplica,
  type ToolActivityView,
  type TransactionalState,
} from "@kraka/client-runtime";
import { deviceKeyRenewal, renewedDeviceKey, type SuccessorKey } from "@kraka/client-runtime";
import { DeviceKeyMissing, type DeviceKey } from "../device-key";
import type { DaemonReport } from "./local-daemon";
import { cacheChanges, persistDelay } from "./work-cache";
import {
  openWorkConnection,
  webSocketFactory,
  type WorkConnection,
  type WorkSocketFactory,
} from "./work-connection";
import { localRoute, savedEnvironments, savedLocalRoutes, saveLocalRoute } from "./local-site";

export type BootstrapAnswer = "registered" | "unavailable" | "refused";

export interface WorkSite {
  readonly environments: () => EnvironmentId[];
  readonly key: (environmentId: EnvironmentId) => Promise<DeviceKey>;
  readonly instance: (starting: () => void) => Promise<DaemonReport>;
  readonly bootstrap?: (environmentId: EnvironmentId) => Promise<BootstrapAnswer>;
  readonly unregistrable?: string;
  readonly renewal?: KeyRenewal;
  readonly state: TransactionalState;
  readonly outbox: InputOutbox;
}

export interface KeyRenewal {
  readonly successor: (environmentId: EnvironmentId) => Promise<SuccessorKey>;
  readonly adopt: (environmentId: EnvironmentId, renewed: DeviceKeyRecord) => Promise<void>;
}

export type ListedRow = NonNullable<ReturnType<typeof installedList>>["rows"][number];

export interface ServiceProject {
  readonly id: ProjectId;
  readonly environmentId: EnvironmentId;
  readonly root?: { readonly realPath: string } | undefined;
}

export interface WorkClient {
  readonly push: (message: DesktopWorkPush) => void;
}

type StatePush = Extract<DesktopWorkPush, { kind: "state" }>;
type ScopePush = Extract<DesktopWorkPush, { kind: "feed.scope" }>;
type ScopeState = ScopePush["scope"];
type ScopeProblem = NonNullable<ScopeState["problem"]>;
type Inputs = {
  readonly pending: readonly PendingInput[];
  readonly returned: readonly { readonly revision: string; readonly content: InputContent }[];
};
type GitWatch = Omit<Extract<DesktopWorkRequest, { kind: "git.watch" }>["watch"], "watch">;
type Bare = SessionSnapshot extends infer S
  ? S extends SessionSnapshot
    ? Omit<S, "generation">
    : never
  : never;

type Window = {
  readonly client: WorkClient;
  attached: boolean;
  pending: number;
  readonly feeds: Map<string, Entry>;
  readonly watches: Map<string, GitWatcher>;
  readonly uploads: Map<string, Upload>;
};

type Holder = { readonly window: Window; readonly handle: string };

type Entry = {
  readonly key: string;
  refs: number;
  installation: ThreadInstallation | null;
  problem: ScopeProblem | null;
  scope: ScopeState;
  pushed: string;
  readonly holders: Set<Holder>;
} & (
  | {
      readonly kind: "list";
      readonly projectId: ProjectId | null;
      earlier: readonly EarlierSettledPage[];
      next: EarlierSettledRequest["after"];
    }
  | {
      readonly kind: "thread";
      readonly threadId: ThreadId;
      inputs: Inputs;
      anchor: HistoryAnchorId | null;
      exhausted: boolean;
      held: boolean;
      timer: ReturnType<typeof setTimeout> | undefined;
      sending: Promise<unknown>;
    }
);
type ListEntry = Extract<Entry, { kind: "list" }>;
type ThreadEntry = Extract<Entry, { kind: "thread" }>;

type GitWatcher = {
  readonly watch: GitWatch;
  readonly window: Window;
  readonly handle: string;
  last: string | null;
  sequence: number | null;
  busy: boolean;
  armed: ThreadReplica | null;
  stale: boolean;
  refused: ThreadReplica | null;
};

type Upload = {
  readonly attachmentId: Extract<DesktopWorkRequest, { kind: "upload.begin" }>["attachmentId"];
  readonly target: Extract<DesktopWorkRequest, { kind: "upload.begin" }>["target"];
  readonly mediaType: string;
  readonly bytes: Uint8Array;
  received: number;
  finishing: boolean;
};

class Refused extends Error {
  override readonly name = "WorkRefused";
  constructor(readonly failure: DesktopWorkFailure) {
    super(failure);
  }
}

const refuse = (failure: DesktopWorkFailure) => new Refused(failure);
const noInputs: Inputs = { pending: [], returned: [] };
const opening: ScopeState = { phase: "opening", permissions: [], problem: null };
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const uploadBudget = DESKTOP_WORK_LIMITS.uploadBytes;
const uploadBudgetAll = 2 * DESKTOP_WORK_LIMITS.uploadBytes;
const activeKinds: ReadonlySet<string> = new Set(["preparation", "wait", "work", "quota"]);

function retryable(snapshot: SessionSnapshot): boolean {
  if (snapshot.phase !== "failed") return false;
  const { failure } = snapshot;
  if (failure.stage === "connection") return failure.reason !== "signingFailed";
  return (
    failure.stage === "route" &&
    "reason" in failure &&
    failure.diagnostic === undefined &&
    (failure.reason === "noResponse" || failure.reason === "connectionRefused")
  );
}

function sameScope(a: ScopeState, b: ScopeState): boolean {
  return (
    a.phase === b.phase &&
    a.problem === b.problem &&
    a.permissions.length === b.permissions.length &&
    a.permissions.every((permission, index) => b.permissions[index] === permission)
  );
}

function guarded<T>(promise: Promise<T>): Promise<T> {
  return promise.catch((error: unknown) => {
    throw error instanceof Refused ? error : refuse("interrupted");
  });
}

export function openWorkService(options: {
  readonly site: WorkSite;
  readonly socket?: WorkSocketFactory;
  readonly gitPollMs?: number;
  readonly tickMs?: number;
  readonly persistMs?: number;
  readonly persistMaxMs?: number;
  readonly unpairedMs?: number;
  readonly listed?: (rows: readonly ListedRow[]) => void;
}) {
  const { site } = options;
  const socket = options.socket ?? webSocketFactory;
  const gitPollMs = options.gitPollMs ?? 2000;
  const tickMs = options.tickMs ?? 16;
  const persistMs = options.persistMs ?? 1000;
  const persistMaxMs = options.persistMaxMs ?? 5000;
  const unpairedMs = options.unpairedMs ?? 5000;
  const windows = new Map<WorkClient, Window>();
  const entries = new Map<string, Entry>();
  const watches = new Set<GitWatcher>();
  let generation = 0;
  let link: Omit<StatePush, "kind"> = {
    session: { generation, phase: "opening" },
    environment: null,
    local: true,
    permissions: [],
    project: null,
    reconnecting: false,
    start: null,
  };
  let started = false;
  let suspended = false;
  let watched: ListEntry | null = null;
  let listedKey = "";
  let closed = false;
  let turn = 0;
  let attempts = 0;
  let handles = 0;
  let conn: WorkConnection | null = null;
  let ready: ThreadReplica | null = null;
  let registration: RegisteredDevice | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let tickTimer: ReturnType<typeof setTimeout> | undefined;
  let gitTimer: ReturnType<typeof setTimeout> | undefined;
  let persistTimer: ReturnType<typeof setTimeout> | undefined;
  let persistSince: number | null = null;
  let unpairedTimer: ReturnType<typeof setTimeout> | undefined;
  const refusedBy = new Set<EnvironmentId>();
  let unavailableTries = 0;
  let cache = emptyThreadCache();
  let persisted = cache;
  let sent = cache;
  let revision = 0;
  let cacheKey: string | null = null;

  const synthetic = (phase: Bare): SessionSnapshot =>
    ({ ...phase, generation: ++generation }) as SessionSnapshot;

  function attachedWindows(): Window[] {
    return [...windows.values()].filter((window) => window.attached);
  }

  function broadcast(message: DesktopWorkPush) {
    for (const window of attachedWindows()) window.client.push(message);
  }

  function statePush(): StatePush {
    return { kind: "state", ...link };
  }

  function publish(patch: Partial<Omit<StatePush, "kind">>) {
    link = { ...link, ...patch };
    broadcast(statePush());
    refresh();
  }

  const store: ThreadCacheStore = {
    async transact(edit) {
      const { next, result } = edit(cache);
      if (next !== cache) {
        cache = next;
        persistSoon();
        refresh();
      }
      return result;
    },
  };

  function flushCache() {
    if (cache === sent) return;
    const changes = cacheChanges(sent, cache);
    sent = cache;
    if (changes.length === 0) return;
    revision += 1;
    broadcast({ kind: "cache.delta", revision, changes });
  }

  function resetCache(next: ThreadCache) {
    cache = next;
    sent = next;
    revision += 1;
    for (const window of attachedWindows())
      window.client.push({ kind: "cache.reset", revision, cache });
    refresh();
  }

  function persistSoon() {
    if (cacheKey === null || closed) return;
    const now = Date.now();
    persistSince ??= now;
    clearTimeout(persistTimer);
    persistTimer = setTimeout(
      () => void persist(),
      persistDelay(now, persistSince, persistMs, persistMaxMs),
    );
  }

  async function persist() {
    clearTimeout(persistTimer);
    persistTimer = undefined;
    persistSince = null;
    if (cacheKey === null || cache === persisted) return;
    const saving = cache;
    persisted = saving;
    await site.state
      .commit([{ key: cacheKey, value: encoder.encode(JSON.stringify(saving)) }])
      .catch(() => {
        if (persisted === saving) persisted = emptyThreadCache();
      });
  }

  async function loadCache(device: RegisteredDevice) {
    const key = canonicalJson(["work", device.identity.id, device.principal.id]);
    if (cacheKey === key) return;
    await persist();
    cacheKey = key;
    let loaded = emptyThreadCache();
    try {
      const bytes = await site.state.read(key);
      const parsed: unknown = bytes ? JSON.parse(decoder.decode(bytes)) : null;
      if (
        typeof parsed === "object" &&
        parsed !== null &&
        "format" in parsed &&
        parsed.format === 1
      )
        loaded = parsed as ThreadCache;
    } catch {
      loaded = emptyThreadCache();
    }
    if (cacheKey === key) {
      persisted = loaded;
      resetCache(loaded);
    }
  }

  function sendable(): ThreadReplica | null {
    const replica = conn?.replica() ?? null;
    return replica !== null && replica === ready ? replica : null;
  }

  function connecting(): boolean {
    const phase = link.session as SessionSnapshot;
    return (
      phase.phase === "opening" ||
      phase.phase === "helloVerified" ||
      phase.phase === "authorizedAwaitingConfiguration" ||
      (phase.phase === "sendable" && sendable() === null)
    );
  }

  function cursorOf(entry: Entry): SyncCursor | null {
    return cache.scopes[entry.key]?.cursor ?? null;
  }

  function scopeOf(entry: Entry): ScopeState {
    const installation = entry.installation;
    const permissions = installation?.state.permissions ?? entry.scope.permissions;
    if (entry.problem?.kind === "refused")
      return { phase: "refused", permissions, problem: entry.problem };
    if (sendable() && installation?.state.status === "current")
      return { phase: "current", permissions, problem: null };
    if (sendable() && entry.problem?.kind !== "ended")
      return { phase: "opening", permissions, problem: entry.problem };
    return {
      phase: connecting() && cursorOf(entry) === null ? "opening" : "stale",
      permissions,
      problem: entry.problem,
    };
  }

  function scopePush(entry: Entry, feed: string): ScopePush {
    return {
      kind: "feed.scope",
      feed,
      scope: entry.scope,
      installed: entry.installation?.state.installed ?? cursorOf(entry),
      status: entry.installation?.state.status ?? "cached",
    };
  }

  function toHolders(entry: Entry, build: (feed: string) => DesktopWorkPush) {
    for (const holder of entry.holders)
      if (holder.window.attached) holder.window.client.push(build(holder.handle));
  }

  function tick() {
    clearTimeout(tickTimer);
    tickTimer = undefined;
    flushCache();
    for (const entry of entries.values()) {
      const shown = scopePush(entry, "");
      const key = canonicalJson([shown.scope, shown.installed, shown.status]);
      if (key === entry.pushed) continue;
      entry.pushed = key;
      toHolders(entry, (feed) => ({ ...shown, feed }));
    }
    report();
  }

  function listedRows(): readonly ListedRow[] | null {
    const installation = watched?.installation;
    if (!installation) return null;
    try {
      return installedList(cache, installation.state)?.rows ?? null;
    } catch {
      return null;
    }
  }

  function report() {
    const listed = options.listed;
    const installation = watched?.installation;
    if (!listed || !installation) return;
    const key = canonicalJson([
      revision,
      installation.state.installed,
      installation.state.status,
      watched?.key ?? null,
    ]);
    if (key === listedKey) return;
    listedKey = key;
    const rows = listedRows();
    if (rows) listed(rows);
  }

  function watchList(projectId: ProjectId | null) {
    if (watched && watched.projectId === projectId && entries.get(watched.key) === watched) return;
    const previous = watched;
    watched = listEntry(projectId);
    if (previous) release(previous);
  }

  function refresh() {
    for (const entry of entries.values()) {
      const next = scopeOf(entry);
      if (!sameScope(next, entry.scope)) entry.scope = next;
    }
    if (tickTimer === undefined && !closed) tickTimer = setTimeout(tick, tickMs);
  }

  function scopeFor(threadId: ThreadId): InputScope | null {
    return registration
      ? {
          principalId: registration.principal.id,
          environmentId: registration.identity.id,
          threadId,
        }
      : null;
  }

  function outboxFor(entry: ThreadEntry, scope: InputScope): OutboxConnection {
    const connection: OutboxConnection = {
      writable(asked) {
        const replica = sendable();
        const installation = entry.installation;
        const row = cache.rows[keyString({ objectType: "thread", id: entry.threadId })]?.row;
        return inputScopeKey(asked) === inputScopeKey(scope) &&
          replica &&
          installation?.state.status === "current" &&
          row?.objectType === "thread" &&
          hasMethodPermissions(REQUEST_METHODS.sendInput, new Set(installation.state.permissions))
          ? replica.peer.epoch
          : null;
      },
      async send(intent) {
        const replica = sendable();
        if (!replica) return null;
        try {
          const result = await replica.submitInput(
            intent,
            () => connection.writable(scope) === replica.peer.epoch,
            (run) => {
              const timer = setTimeout(run, ROUTE_LIMITS.noAnswerTimeoutMs);
              return () => clearTimeout(timer);
            },
          );
          return { principalId: scope.principalId, ...result };
        } catch {
          return null;
        }
      },
      async installed(asked, id) {
        const replica = sendable();
        const head = entry.installation?.state.installed;
        if (inputScopeKey(asked) !== inputScopeKey(scope) || !replica || !head) return false;
        const key = keyString({ objectType: "message", id });
        const matches = () => {
          const row = cache.rows[key]?.row;
          return row?.objectType === "message" && row.value.threadId === entry.threadId;
        };
        if (cache.scopes[entry.key]?.members[key] && matches()) return true;
        let anchor: HistoryAnchorId | null = null;
        const seen = new Set<HistoryAnchorId>();
        do {
          if (sendable() !== replica) return false;
          const page: HistoryPage | null = await replica
            .history(
              head,
              anchor,
              (row) => !("threadId" in row.value) || row.value.threadId === entry.threadId,
            )
            .catch(() => null);
          if (!page || !sameHead(page.verifiedAt, head)) return false;
          if (page.rows.some((row) => row.objectType === "message" && row.value.id === id))
            return matches();
          if (seen.has(page.anchor)) return false;
          seen.add(page.anchor);
          anchor = page.olderAnchor;
        } while (anchor);
        return false;
      },
    };
    return connection;
  }

  function inputsPush(entry: ThreadEntry, feed: string): DesktopWorkPush {
    return {
      kind: "feed.inputs",
      feed,
      pending: [...entry.inputs.pending],
      returned: [...entry.inputs.returned],
    };
  }

  async function refreshInputs(entry: ThreadEntry) {
    const scope = scopeFor(entry.threadId);
    if (!scope) return;
    const inspected = await site.outbox.inspect(scope);
    const current = inspected.drafts.current;
    const returned = [...inspected.drafts.returned, ...(current ? [current] : [])].filter(
      (draft) =>
        draft.content.text.length > 0 ||
        draft.content.attachments.length > 0 ||
        draft.content.references.length > 0,
    );
    entry.inputs = {
      pending: inspected.queue.items,
      returned: returned.map(({ revision: kept, content }) => ({ revision: kept, content })),
    };
    toHolders(entry, (feed) => inputsPush(entry, feed));
    if (entry.held && inspected.queue.items.length === 0) {
      entry.held = false;
      release(entry);
    }
  }

  function wake(entry: ThreadEntry) {
    const scope = scopeFor(entry.threadId);
    if (!scope || closed || entries.get(entry.key) !== entry) return;
    clearTimeout(entry.timer);
    void site.outbox
      .flushHead(scope, outboxFor(entry, scope))
      .then(async (outcome) => {
        if (closed || entries.get(entry.key) !== entry) return;
        if (outcome?.kind === "retry") entry.timer = setTimeout(() => wake(entry), outcome.after);
        await refreshInputs(entry);
        if (outcome?.kind === "settled") wake(entry);
      })
      .catch(() => undefined);
  }

  function attachInstallation(installation: ThreadInstallation) {
    const request = installation.state.request;
    const key =
      request.method === "subscription.openList"
        ? canonicalJson({ kind: "list", projectId: request.payload.projectId })
        : canonicalJson({ kind: "thread", threadId: request.payload.threadId });
    const entry = entries.get(key);
    if (!entry) return;
    entry.installation = installation;
    if (entry.problem?.kind !== "reset") entry.problem = null;
    refresh();
  }

  async function subscribe(entry: Entry) {
    const replica = sendable();
    if (!replica || entries.get(entry.key) !== entry) return;
    entry.installation = null;
    entry.problem = null;
    if (entry.kind === "list") {
      entry.next = null;
      entry.earlier = [];
      toHolders(entry, (feed) => ({ kind: "feed.earlier", feed, pages: [] }));
    } else {
      entry.anchor = null;
      entry.exhausted = false;
    }
    refresh();
    try {
      const cursor = cursorOf(entry);
      const opened =
        entry.kind === "list"
          ? await replica.openList(entry.projectId, cursor)
          : await replica.open(entry.threadId, cursor);
      const receipt = await opened.receipt;
      if (sendable() !== replica || entries.get(entry.key) !== entry) return;
      if (receipt.kind !== "accepted") entry.problem = { kind: "refused", receipt };
    } catch {
      if (sendable() !== replica) return;
    }
    refresh();
  }

  function unsubscribe(entry: Entry) {
    const replica = sendable();
    const subscriptionId = entry.installation?.state.request.payload.subscriptionId;
    if (replica && subscriptionId !== undefined)
      void replica.rpc("subscription.close", { subscriptionId }).catch(() => undefined);
  }

  function release(entry: Entry) {
    entry.refs -= 1;
    if (entry.refs > 0 || entries.get(entry.key) !== entry) return;
    entries.delete(entry.key);
    if (entry.kind === "thread") clearTimeout(entry.timer);
    unsubscribe(entry);
  }

  function noticed(kind: string, message: unknown) {
    if (kind === "subscription.page" || kind.startsWith("transport.")) return;
    const notice = message as ControlMessage;
    if (notice.kind === "git.statusChanged") gitChanged(notice);
    if (notice.kind === "subscription.reset" || notice.kind === "subscription.ended") {
      for (const entry of entries.values())
        if (entry.installation?.state.request.payload.subscriptionId === notice.subscriptionId) {
          if (notice.kind === "subscription.reset")
            entry.problem = { kind: "reset", reason: notice.reason };
          else if (notice.reason !== "clientClosed")
            entry.problem = { kind: "ended", reason: notice.reason };
        }
      refresh();
    }
    broadcast({ kind: "notice", message: notice });
  }

  function installedHead(head: SyncCursor) {
    attempts = 0;
    refresh();
    if (head.scope.kind !== "thread") return;
    const entry = entries.get(canonicalJson(head.scope));
    if (entry?.kind === "thread") wake(entry);
  }

  function reopenStale() {
    for (const entry of entries.values())
      if (entry.installation?.state.status === "gap") {
        unsubscribe(entry);
        void subscribe(entry);
      }
  }

  function stop() {
    clearTimeout(reconnectTimer);
    reconnectTimer = undefined;
    clearTimeout(unpairedTimer);
    unpairedTimer = undefined;
    const was = conn;
    conn = null;
    ready = null;
    was?.close();
    for (const entry of entries.values()) entry.installation = null;
    for (const watcher of watches) watcher.armed = null;
  }

  function scheduleReconnect() {
    clearTimeout(reconnectTimer);
    const delay = 1000 * 2 ** Math.min(5, attempts++);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = undefined;
      void evaluate(true);
    }, delay);
    publish({ reconnecting: true });
  }

  function startConnection(key: DeviceKey, routes: readonly Route[], mine: number) {
    const connection: WorkConnection = openWorkConnection({
      key,
      routes,
      store,
      read: () => cache,
      socket,
      snapshot(snapshot) {
        if (conn !== connection || mine !== turn) return;
        if (snapshot.phase === "sendable") {
          attempts = 0;
          publish({ session: snapshot, reconnecting: false });
          return;
        }
        if (snapshot.phase === "failed") {
          stop();
          publish({ session: snapshot });
          if (retryable(snapshot)) scheduleReconnect();
          else publish({ reconnecting: false });
          return;
        }
        if (snapshot.phase === "opening") ready = null;
        publish({ session: snapshot });
      },
      events: {
        ready(replica) {
          if (conn !== connection || mine !== turn || closed) return;
          ready = replica;
          if (registration) void renewKey(replica, registration, mine);
          refresh();
          for (const entry of entries.values()) void subscribe(entry);
          void pollGit();
        },
        opened: attachInstallation,
        receipt: refresh,
        staleBase: reopenStale,
        installed: installedHead,
        received: noticed,
        live(frame) {
          broadcast({ kind: "live", frame });
        },
      },
    });
    conn = connection;
  }

  let renewing = false;

  async function renewKey(replica: ThreadReplica, held: RegisteredDevice, mine: number) {
    const renewal = site.renewal;
    const state = held.deviceKey.state;
    if (
      !renewal ||
      renewing ||
      state.kind !== "usable" ||
      !shouldRenewDeviceKey(state.expiresAt, Date.now())
    )
      return;
    renewing = true;
    try {
      const environmentId = held.identity.id;
      const successor = await renewal.successor(environmentId);
      const request = await deviceKeyRenewal({
        environmentId,
        deviceId: held.deviceId,
        current: { keyId: held.keyId, expiresAt: state.expiresAt },
        successor,
        now: Date.now(),
      });
      if (request === null || closed) return;
      const receipt = await replica.rpc(request.method, request.payload);
      const renewed = renewedDeviceKey(receipt, successor, held.deviceId);
      if (renewed === null) return;
      await renewal.adopt(environmentId, renewed);
      if (mine === turn && !closed) void evaluate(true);
    } catch {
      return;
    } finally {
      renewing = false;
    }
  }

  async function evaluate(quiet = false) {
    const mine = ++turn;
    stop();
    if (closed || suspended) return;
    if (!quiet) publish({ session: synthetic({ phase: "opening" }) });
    const unpaired = (running: boolean) => {
      publish({
        session: synthetic({
          phase: "unpaired",
          reason: site.bootstrap ? "notRegistered" : "pairingRequired",
        }),
        environment: null,
        permissions: [],
        project: null,
        reconnecting: false,
        start:
          site.unregistrable === undefined ? null : { phase: "failed", detail: site.unregistrable },
      });
      unpairedTimer = setTimeout(
        () => {
          unpairedTimer = undefined;
          void evaluate(true);
        },
        running ? unpairedMs : unpairedMs * 2 ** Math.min(4, unavailableTries),
      );
    };
    const corrupt = () =>
      publish({
        session: synthetic({
          phase: "failed",
          failure: { stage: "credentials", reason: "corruptRecord" },
        }),
        reconnecting: false,
      });
    const absent = (forget: boolean) => {
      publish({
        session: synthetic({
          phase: "failed",
          failure: { stage: "route", reason: "connectionRefused" },
        }),
        ...(forget ? { environment: null, permissions: [], project: null } : {}),
      });
      scheduleReconnect();
    };
    const registeredNow = (): EnvironmentId[] | null => {
      try {
        return site.environments();
      } catch (error) {
        return error instanceof DeviceKeyMissing ? [] : null;
      }
    };
    const notRunning = () =>
      synthetic({ phase: "failed", failure: { stage: "route", reason: "connectionRefused" } });
    const local = await site
      .instance(() => {
        if (mine === turn && !closed)
          publish({ session: notRunning(), reconnecting: true, start: { phase: "starting" } });
      })
      .catch((): DaemonReport => ({ kind: "absent" }));
    if (mine !== turn || closed) return;
    if (local.kind === "failed") {
      publish({
        session: notRunning(),
        reconnecting: false,
        start: { phase: "failed", detail: local.detail },
      });
      return;
    }
    const instance = local.kind === "running" ? local.instance : null;
    let registered = registeredNow();
    if (registered === null) return corrupt();
    if (instance && !registered.includes(instance.environmentId)) {
      const bootstrap = site.bootstrap;
      if (!bootstrap || refusedBy.has(instance.environmentId)) return unpaired(true);
      const answer = await bootstrap(instance.environmentId).catch(
        (): BootstrapAnswer => "unavailable",
      );
      if (mine !== turn || closed) return;
      if (answer === "refused") refusedBy.add(instance.environmentId);
      unavailableTries = answer === "unavailable" ? unavailableTries + 1 : 0;
      registered = registeredNow();
      if (registered === null) return corrupt();
      if (answer !== "registered" || !registered.includes(instance.environmentId))
        return unpaired(true);
    }
    unavailableTries = 0;
    if (link.start !== null) publish({ start: null });
    const saved = instance
      ? []
      : await savedEnvironments(site.state).catch((): EnvironmentId[] => []);
    if (mine !== turn || closed) return;
    const environmentId = instance
      ? instance.environmentId
      : (registered.find((id) => saved.includes(id)) ??
        (registered.length === 1 ? registered[0] : undefined));
    if (environmentId === undefined) return absent(true);
    let key: DeviceKey;
    try {
      key = await site.key(environmentId);
    } catch (error) {
      if (mine !== turn || closed) return;
      if (error instanceof DeviceKeyMissing) unpaired(instance !== null);
      else corrupt();
      return;
    }
    if (mine !== turn || closed) return;
    registration = key.registration;
    const target = key.registration.target;
    const project = target.kind === "project" ? target.projectId : null;
    watchList(project);
    publish({
      environment: { id: environmentId },
      permissions: key.registration.permissions,
      project,
    });
    const route = instance ? localRoute(instance) : null;
    if (route) await saveLocalRoute(site.state, key.registration.identity, route).catch(() => {});
    const routes = await savedLocalRoutes(site.state, key.registration.identity).catch(
      (): Route[] => [],
    );
    await loadCache(key.registration);
    if (mine !== turn || closed) return;
    for (const entry of entries.values()) if (entry.kind === "thread") void refreshInputs(entry);
    if (routes.length === 0) return absent(false);
    startConnection(key, routes, mine);
  }

  function pushedGit(): boolean {
    const snapshot = conn?.snapshot();
    return (
      snapshot?.phase === "sendable" &&
      snapshot.authorization.protocolVersion.minor >= LINK_FACTS_MINOR
    );
  }

  function sameWatch(a: GitWatch, b: GitWatch): boolean {
    return a.granularity === b.granularity && canonicalJson(a.target) === canonicalJson(b.target);
  }

  function gitChanged(notice: GitStatusChanged) {
    let wanted = false;
    for (const watcher of watches)
      if (
        watcher.watch.granularity === notice.granularity &&
        canonicalJson(watcher.watch.target) === canonicalJson(notice.target) &&
        watcher.sequence !== notice.sequence
      ) {
        watcher.stale = true;
        wanted = true;
      }
    if (wanted) void pollGit();
  }

  function unwatchGit(watcher: GitWatcher) {
    watches.delete(watcher);
    if (watches.size === 0) {
      clearTimeout(gitTimer);
      gitTimer = undefined;
    }
    const replica = sendable();
    if (!replica || watcher.armed !== replica) return;
    if (
      [...watches].some((other) => other.armed === replica && sameWatch(other.watch, watcher.watch))
    )
      return;
    void replica.rpc("git.readStatus", { ...watcher.watch, watch: false }).catch(() => undefined);
  }

  async function pollGit() {
    clearTimeout(gitTimer);
    gitTimer = undefined;
    const replica = sendable();
    if (!replica || watches.size === 0 || closed) return;
    const pushed = pushedGit();
    await Promise.all(
      [...watches].map(async (watcher) => {
        if (watcher.busy || watcher.refused === replica) return;
        if (pushed && watcher.armed === replica && !watcher.stale) return;
        watcher.busy = true;
        watcher.stale = false;
        try {
          const arm = pushed && watcher.armed !== replica;
          const receipt = await replica.rpc(
            "git.readStatus",
            arm ? { ...watcher.watch, watch: true } : watcher.watch,
          );
          if (!watches.has(watcher) || !watcher.window.attached) return;
          if (receipt.kind !== "accepted" || receipt.result.kind !== "gitStatus") {
            watcher.refused = replica;
            watcher.window.client.push({ kind: "git.problem", watch: watcher.handle, receipt });
            return;
          }
          if (arm) watcher.armed = replica;
          const snapshot = receipt.result.snapshot;
          watcher.sequence = "sequence" in snapshot ? snapshot.sequence : null;
          const seen = canonicalJson(snapshot);
          if (seen === watcher.last) return;
          watcher.last = seen;
          watcher.window.client.push({
            kind: "git.status",
            watch: watcher.handle,
            status: snapshot,
          });
        } catch {
          return;
        } finally {
          watcher.busy = false;
        }
      }),
    );
    const polling = [...watches].some(
      (watcher) => watcher.refused !== replica && (!pushed || watcher.armed !== replica),
    );
    if (!closed && polling && gitTimer === undefined && sendable() === replica)
      gitTimer = setTimeout(() => void pollGit(), gitPollMs);
  }

  function acquire(key: string, create: () => Entry): Entry {
    const known = entries.get(key);
    if (known) {
      known.refs += 1;
      return known;
    }
    const entry = create();
    entries.set(key, entry);
    entry.scope = scopeOf(entry);
    void subscribe(entry);
    return entry;
  }

  function threadEntry(threadId: ThreadId): ThreadEntry {
    const key = canonicalJson({ kind: "thread", threadId });
    const entry = acquire(key, () => ({
      kind: "thread",
      key,
      threadId,
      refs: 1,
      installation: null,
      problem: null,
      scope: opening,
      pushed: "",
      holders: new Set(),
      inputs: noInputs,
      anchor: null,
      exhausted: false,
      held: false,
      timer: undefined,
      sending: Promise.resolve(),
    }));
    if (entry.kind !== "thread") throw refuse("refused");
    void refreshInputs(entry).catch(() => undefined);
    return entry;
  }

  function listEntry(projectId: ProjectId | null): ListEntry {
    const key = canonicalJson({ kind: "list", projectId });
    const entry = acquire(key, () => ({
      kind: "list",
      key,
      projectId,
      refs: 1,
      installation: null,
      problem: null,
      scope: opening,
      pushed: "",
      holders: new Set(),
      earlier: [],
      next: null,
    }));
    if (entry.kind !== "list") throw refuse("refused");
    return entry;
  }

  function serialize<T>(entry: ThreadEntry, work: () => Promise<T>): Promise<T> {
    const result = entry.sending.then(work);
    entry.sending = result.catch(() => undefined);
    return result;
  }

  function handleOf(prefix: "f" | "w" | "u"): string {
    handles += 1;
    return `${prefix}${String(handles)}`;
  }

  function hold(window: Window, entry: Entry): string {
    const handle = handleOf("f");
    window.feeds.set(handle, entry);
    entry.holders.add({ window, handle });
    flushCache();
    const shown = scopePush(entry, handle);
    window.client.push(shown);
    if (entry.kind === "list")
      window.client.push({ kind: "feed.earlier", feed: handle, pages: [...entry.earlier] });
    else window.client.push(inputsPush(entry, handle));
    return handle;
  }

  function unhold(window: Window, handle: string) {
    const entry = window.feeds.get(handle);
    if (!entry) return;
    window.feeds.delete(handle);
    for (const holder of entry.holders)
      if (holder.window === window && holder.handle === handle) entry.holders.delete(holder);
    release(entry);
  }

  function feedOf<K extends Entry["kind"]>(window: Window, handle: string, kind: K) {
    const entry = window.feeds.get(handle);
    if (entry?.kind !== kind) throw refuse("refused");
    return entry as Extract<Entry, { kind: K }>;
  }

  function begin() {
    if (suspended) {
      suspended = false;
      attempts = 0;
      queueMicrotask(() => void evaluate());
      return;
    }
    if (!started) {
      started = true;
      queueMicrotask(() => void evaluate());
    }
  }

  function attach(window: Window) {
    window.attached = true;
    begin();
    flushCache();
    window.client.push(statePush());
    window.client.push({ kind: "cache.reset", revision, cache });
  }

  function detach(window: Window) {
    window.attached = false;
    for (const handle of [...window.feeds.keys()]) unhold(window, handle);
    for (const watcher of window.watches.values()) unwatchGit(watcher);
    window.watches.clear();
    window.uploads.clear();
  }

  function held(window: Window): number {
    let total = 0;
    for (const upload of window.uploads.values()) total += upload.bytes.byteLength;
    return total;
  }

  function heldEverywhere(): number {
    let total = 0;
    for (const window of windows.values()) total += held(window);
    return total;
  }

  function readActivity(
    threadId: ThreadId,
    itemId: Extract<DesktopWorkRequest, { kind: "activity.read" }>["itemId"],
  ) {
    const cached = () => cache.activities?.[JSON.stringify([threadId, itemId])];
    const replica = sendable();
    if (!replica) {
      const known = cached();
      return known ? Promise.resolve(known) : Promise.reject(refuse("offline"));
    }
    return new Promise<ToolActivityView>((resolve, reject) => {
      let done = false;
      let closeStream: (() => Promise<void>) | null = null;
      const settle = (view: ToolActivityView | undefined, reason: DesktopWorkFailure) => {
        if (done) return;
        done = true;
        if (view) resolve(view);
        else reject(refuse(reason));
        void closeStream?.().catch(() => undefined);
      };
      replica
        .readActivity({
          threadId,
          itemId,
          expectedVersion: null,
          onVersion: (view) => settle(view, "interrupted"),
          onError: () => settle(cached(), "interrupted"),
        })
        .then((outcome) => {
          if (outcome.kind === "opened") {
            closeStream = outcome.close;
            if (done) void outcome.close().catch(() => undefined);
          } else settle(undefined, outcome.kind === "unsupported" ? "unsupported" : "expired");
        })
        .catch(() => settle(cached(), "interrupted"));
    });
  }

  async function run(
    window: Window,
    request: DesktopWorkRequest,
    bytes: Uint8Array | null,
  ): Promise<unknown> {
    switch (request.kind) {
      case "attach":
      case "detach":
        return null;
      case "retry":
        attempts = 0;
        unavailableTries = 0;
        refusedBy.clear();
        suspended = false;
        void evaluate();
        return null;
      case "rpc": {
        const replica = sendable();
        if (!replica) throw refuse(registration ? "offline" : "unpaired");
        return guarded(replica.rpc(request.method, request.payload));
      }
      case "list.open":
      case "thread.open": {
        if (window.feeds.size >= DESKTOP_WORK_LIMITS.feeds) throw refuse("limit");
        const entry =
          request.kind === "list.open"
            ? listEntry(request.projectId)
            : threadEntry(request.threadId);
        return { feed: hold(window, entry) };
      }
      case "feed.close":
        if (!window.feeds.has(request.feed)) throw refuse("refused");
        unhold(window, request.feed);
        return null;
      case "list.earlier": {
        const list = feedOf(window, request.feed, "list");
        const replica = sendable();
        const head = list.installation?.state.installed;
        if (!replica || !head || list.installation?.state.status !== "current")
          throw refuse("offline");
        const page = await guarded(replica.earlier(head, list.next));
        list.next = page.next;
        list.earlier = [...list.earlier, page];
        toHolders(list, (feed) => ({ kind: "feed.earlier", feed, pages: [...list.earlier] }));
        return page.next !== null;
      }
      case "thread.older": {
        const entry = feedOf(window, request.feed, "thread");
        if (entry.exhausted) return false;
        const replica = sendable();
        const head = entry.installation?.state.installed;
        if (!replica || !head) throw refuse("offline");
        const page = await guarded(
          replica.history(
            head,
            entry.anchor,
            (row) => !("threadId" in row.value) || row.value.threadId === entry.threadId,
          ),
        );
        entry.anchor = page.olderAnchor;
        entry.exhausted = page.olderAnchor === null;
        return !entry.exhausted;
      }
      case "thread.markRead": {
        const entry = feedOf(window, request.feed, "thread");
        const replica = sendable();
        const installation = entry.installation;
        const cursor = installation?.state.installed;
        if (!replica || !installation || !cursor || installation.state.status !== "current")
          throw refuse("offline");
        return guarded(
          replica.rpc("thread.markRead", {
            threadId: entry.threadId,
            subscriptionId: installation.state.request.payload.subscriptionId,
            cursor,
          }),
        );
      }
      case "activity.read":
        return readActivity(request.threadId, request.itemId);
      case "input.send": {
        const scope = scopeFor(request.threadId);
        if (!scope) throw refuse("unpaired");
        const entry = threadEntry(request.threadId);
        const { content } = request;
        let queued = false;
        try {
          await serialize(entry, async () => {
            const draft = await site.outbox.saveDraft(scope, content.text, {
              attachments: content.attachments,
              references: content.references,
            });
            await site.outbox.queueInput(scope, draft.revision);
          });
          queued = true;
        } catch {
          throw refuse("interrupted");
        } finally {
          if (queued && !entry.held) entry.held = true;
          else release(entry);
        }
        await refreshInputs(entry);
        wake(entry);
        return null;
      }
      case "input.recover": {
        const scope = scopeFor(request.threadId);
        if (!scope) throw refuse("unpaired");
        const entry = threadEntry(request.threadId);
        try {
          return await guarded(
            serialize(entry, async () => {
              const inspected = await site.outbox.inspect(scope);
              const current = inspected.drafts.current;
              const content =
                current?.revision === request.revision
                  ? current.content
                  : (await site.outbox.recoverReturned(scope, request.revision)).content;
              await site.outbox.saveDraft(scope, "");
              await refreshInputs(entry);
              return content;
            }),
          );
        } finally {
          release(entry);
        }
      }
      case "queue.edit": {
        const replica = sendable();
        const snapshot = conn?.snapshot();
        if (!replica || snapshot?.phase !== "sendable") throw refuse("offline");
        if (!snapshot.authorization.features.includes("queueEditing")) throw refuse("unsupported");
        const { receipt } = await guarded(
          replica.submitQueueEdit(request.edit, v.parse(CommandIdSchema, crypto.randomUUID())),
        );
        return receipt;
      }
      case "secret.submit": {
        const replica = sendable();
        const connection = conn;
        if (!replica || !connection) throw refuse("offline");
        const choice: PrivateSecretRequest["payload"]["choice"] =
          request.secret === null ? { kind: "declined" } : { kind: "value", value: request.secret };
        return guarded(
          replica.submitSecret(() =>
            connection.signSecret(replica, { target: request.target, choice }),
          ),
        );
      }
      case "upload.begin": {
        if (
          window.uploads.size >= DESKTOP_WORK_LIMITS.uploads ||
          held(window) + request.byteLength > uploadBudget ||
          heldEverywhere() + request.byteLength > uploadBudgetAll
        )
          throw refuse("limit");
        const upload = handleOf("u");
        window.uploads.set(upload, {
          attachmentId: request.attachmentId,
          target: request.target,
          mediaType: request.mediaType,
          bytes: new Uint8Array(request.byteLength),
          received: 0,
          finishing: false,
        });
        return { upload };
      }
      case "upload.chunk": {
        const upload = window.uploads.get(request.upload);
        if (
          !upload ||
          upload.finishing ||
          bytes === null ||
          bytes.byteLength !== request.byteLength ||
          upload.received + bytes.byteLength > upload.bytes.byteLength
        ) {
          window.uploads.delete(request.upload);
          throw refuse("refused");
        }
        upload.bytes.set(bytes, upload.received);
        upload.received += bytes.byteLength;
        return null;
      }
      case "upload.finish": {
        const upload = window.uploads.get(request.upload);
        if (!upload || upload.finishing || upload.received !== upload.bytes.byteLength) {
          window.uploads.delete(request.upload);
          throw refuse("refused");
        }
        const replica = sendable();
        if (!replica) {
          window.uploads.delete(request.upload);
          throw refuse("offline");
        }
        upload.finishing = true;
        try {
          const uploaded: UploadedAttachment = await guarded(
            replica.uploadAttachment({
              attachmentId: upload.attachmentId,
              target: upload.target,
              mediaType: upload.mediaType,
              bytes: upload.bytes,
            }),
          );
          return uploaded;
        } finally {
          if (window.uploads.get(request.upload) === upload) window.uploads.delete(request.upload);
        }
      }
      case "upload.cancel":
        if (!window.uploads.get(request.upload)?.finishing) window.uploads.delete(request.upload);
        return null;
      case "git.watch": {
        if (window.watches.size >= DESKTOP_WORK_LIMITS.watches) throw refuse("limit");
        const handle = handleOf("w");
        const watcher: GitWatcher = {
          watch: { target: request.watch.target, granularity: request.watch.granularity },
          window,
          handle,
          last: null,
          sequence: null,
          busy: false,
          armed: null,
          stale: false,
          refused: null,
        };
        window.watches.set(handle, watcher);
        watches.add(watcher);
        void pollGit();
        return { watch: handle };
      }
      case "git.unwatch": {
        const watcher = window.watches.get(request.watch);
        if (!watcher) throw refuse("refused");
        window.watches.delete(request.watch);
        unwatchGit(watcher);
        return null;
      }
    }
  }

  return {
    async handle(
      client: WorkClient,
      request: DesktopWorkRequest,
      bytes: Uint8Array | null,
    ): Promise<DesktopWorkReply> {
      if (closed) return { kind: "failed", failure: "offline" };
      let window = windows.get(client);
      if (request.kind === "attach") {
        if (!window) {
          window = {
            client,
            attached: false,
            pending: 0,
            feeds: new Map(),
            watches: new Map(),
            uploads: new Map(),
          };
          windows.set(client, window);
        }
        attach(window);
        return { kind: "done", value: null };
      }
      if (!window?.attached) return { kind: "failed", failure: "refused" };
      if (request.kind === "detach") {
        detach(window);
        return { kind: "done", value: null };
      }
      if (window.pending >= DESKTOP_WORK_LIMITS.pending)
        return { kind: "failed", failure: "limit" };
      window.pending += 1;
      try {
        return { kind: "done", value: await run(window, request, bytes) };
      } catch (error) {
        return {
          kind: "failed",
          failure: error instanceof Refused ? error.failure : "interrupted",
        };
      } finally {
        window.pending -= 1;
      }
    },
    forget(client: WorkClient) {
      const window = windows.get(client);
      if (!window) return;
      detach(window);
      windows.delete(client);
    },
    foreground() {
      conn?.foreground();
    },
    start: begin,
    environment: (): EnvironmentId | null => link.environment?.id ?? null,
    suspend() {
      if (closed || suspended || !started) return;
      suspended = true;
      ++turn;
      stop();
      publish({ session: synthetic({ phase: "closed" }), reconnecting: false });
    },
    projects(): ServiceProject[] {
      return Object.values(cache.rows).flatMap((held) => {
        const row = held?.row;
        return row?.objectType === "project" ? [row.value] : [];
      });
    },
    async stopRounds(): Promise<number> {
      const replica = sendable();
      const rows = listedRows();
      if (!replica || !rows) return 0;
      const targets = new Map<string, { threadId: ThreadId; attemptId: string }>();
      for (const row of rows)
        for (const cause of row.causes)
          if (cause.key.object.kind === "round" && activeKinds.has(cause.kind))
            targets.set(cause.key.object.attemptId, {
              threadId: cause.key.threadId,
              attemptId: cause.key.object.attemptId,
            });
      const stopped = await Promise.all(
        [...targets.values()].map((target) =>
          replica
            .rpc("round.stop", target as never)
            .then((receipt) => receipt.kind === "accepted")
            .catch(() => false),
        ),
      );
      return stopped.filter(Boolean).length;
    },
    async close() {
      if (closed) return;
      for (const client of [...windows.keys()]) {
        const window = windows.get(client);
        if (window) detach(window);
      }
      windows.clear();
      closed = true;
      ++turn;
      stop();
      clearTimeout(gitTimer);
      clearTimeout(tickTimer);
      for (const entry of entries.values()) if (entry.kind === "thread") clearTimeout(entry.timer);
      entries.clear();
      watches.clear();
      await persist();
    },
  };
}

export type WorkService = ReturnType<typeof openWorkService>;

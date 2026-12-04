import * as v from "valibot";
import {
  canonicalHttpOrigin,
  canonicalJson,
  ClientAuthenticationSchema,
  CommandIdSchema,
  decodeFrame,
  DEFAULT_DEVICE_PERMISSIONS,
  EnvironmentIdentitySchema,
  hasMethodPermissions,
  keyString,
  DEVICE_ADMIN_MINOR,
  LINK_FACTS_MINOR,
  PairingInviteIdSchema,
  PairingRequestIdSchema,
  PrivateSecretRequestSchema,
  ProjectIdSchema,
  PROTOCOL_FEATURES,
  registrationProject,
  REQUEST_METHODS,
  ROUTE_LIMITS,
  RouteIdSchema,
  sameHead,
  shouldRenewDeviceKey,
  SignedRequestSchema,
  SubscriptionIdSchema,
  wireBytes,
  type CommandReceipt,
  type ControlMessage,
  type EarlierSettledPage,
  type EarlierSettledRequest,
  type EnvironmentId,
  type EnvironmentIdentity,
  type GitStatus,
  type GitStatusChanged,
  type HistoryAnchorId,
  type HistoryPage,
  type InputContent,
  type PairingInviteId,
  type PairingPending,
  type PendingRegistration,
  type PermissionItem,
  type PrivateSecretRequest,
  type ProjectId,
  type RegisteredDevice,
  type RouteCatalog,
  type RoundLiveFrame,
  type SecretTarget,
  type SignedRequest,
  type SyncCursor,
  type ThreadId,
  type TransportFrame,
  type UploadedAttachment,
  type WireMessage,
} from "@kraka/protocol";
import {
  emptyThreadCache,
  sameEnvironmentIdentity,
  inputScopeKey,
  installedList,
  renewedDeviceKey,
  ThreadReplica,
  type InputScope,
  type ListReading,
  type OutboxConnection,
  type PendingInput,
  type SessionHandle,
  type SessionSnapshot,
  type ThreadCache,
  type ThreadCacheStore,
  type ThreadInstallation,
  type ToolActivityView,
} from "@kraka/client-runtime";
import { browserSocketFactory, type BrowserSocketFactory } from "./control-socket";
import type { BrowserCredentials, BrowserSessionInput } from "./platform";
import { openBrowserSession, openSession } from "./session";
import {
  addBrowserRoute,
  browserPins,
  createBrowserCredentials,
  pairingLabels,
  readBrowserCatalog,
  state as browserState,
} from "./storage";
import { browserInputs } from "./thread";

export interface WorkReadable<T> {
  readonly get: () => T;
  readonly subscribe: (listener: () => void) => () => void;
}

export interface PairingInvite {
  readonly identity: EnvironmentIdentity;
  readonly projectId: ProjectId | null;
  readonly inviteId: PairingInviteId;
}

export interface WorkDevice {
  readonly deviceId: string;
  readonly label: string | null;
  readonly keyExpiresAt: number | null;
  readonly environmentWide: boolean;
}

export type WorkPairing =
  | { readonly stage: "identify"; readonly invite: PairingInvite | null }
  | { readonly stage: "request"; readonly invite: PairingInvite | null }
  | {
      readonly stage: "approve";
      readonly waiting: boolean;
      readonly pending: PairingPending | null;
    };

export interface WorkLinkState {
  readonly session: SessionSnapshot;
  readonly identity: EnvironmentIdentity | null;
  readonly local: boolean;
  readonly permissions: readonly PermissionItem[];
  readonly project: ProjectId | null;
  readonly reconnecting: boolean;
  readonly pairing: WorkPairing | null;
  readonly device: WorkDevice | null;
}

export type WorkScopeProblem =
  | {
      readonly kind: "reset";
      readonly reason: Extract<ControlMessage, { kind: "subscription.reset" }>["reason"];
    }
  | {
      readonly kind: "ended";
      readonly reason: Extract<ControlMessage, { kind: "subscription.ended" }>["reason"];
    }
  | { readonly kind: "refused"; readonly receipt: CommandReceipt };

export interface WorkScope {
  readonly phase: "opening" | "current" | "stale" | "refused";
  readonly permissions: readonly PermissionItem[];
  readonly problem: WorkScopeProblem | null;
}

export interface WorkInputs {
  readonly pending: readonly PendingInput[];
  readonly returned: readonly { readonly revision: string; readonly content: InputContent }[];
}

export interface WorkListFeed {
  readonly reading: WorkReadable<ListReading | null>;
  readonly scope: WorkReadable<WorkScope>;
  readonly earlier: WorkReadable<readonly EarlierSettledPage[]>;
  readonly readEarlier: () => Promise<boolean>;
  readonly close: () => void;
}

export interface WorkThreadFeed {
  readonly cache: WorkReadable<ThreadCache>;
  readonly scope: WorkReadable<WorkScope>;
  readonly inputs: WorkReadable<WorkInputs>;
  readonly older: () => Promise<boolean>;
  readonly markRead: () => Promise<CommandReceipt>;
  readonly close: () => void;
}

type Method = SignedRequest["method"];
type Payload<M extends Method> = Extract<SignedRequest, { method: M }>["payload"];
type ActivityItem = Payload<"tool.readActivity">["itemId"];
type GitWatch = Payload<"git.readStatus">;
type Upload = Parameters<ThreadReplica["uploadAttachment"]>[0];
type Bare = SessionSnapshot extends infer S
  ? S extends SessionSnapshot
    ? Omit<S, "generation">
    : never
  : never;

export type WorkFailure = "offline" | "unpaired" | "unsupported" | "expired" | "interrupted";

export interface WorkPairingActions {
  readonly offer: (link: string) => boolean;
  readonly proceed: (label?: string | null) => Promise<void>;
  readonly cancel: () => void;
  readonly restart: () => Promise<void>;
}

export interface WorkLink {
  readonly state: WorkReadable<WorkLinkState>;
  readonly rpc: (method: Method, payload: unknown) => Promise<CommandReceipt>;
  readonly openList: (projectId: ProjectId | null) => WorkListFeed;
  readonly openThread: (threadId: ThreadId) => WorkThreadFeed;
  readonly readActivity: (threadId: ThreadId, itemId: ActivityItem) => Promise<ToolActivityView>;
  readonly sendInput: (threadId: ThreadId, content: InputContent) => Promise<void>;
  readonly recoverInput: (threadId: ThreadId, revision: string) => Promise<InputContent>;
  readonly editQueued: (edit: Payload<"input.editQueued">) => Promise<CommandReceipt>;
  readonly submitSecret: (target: SecretTarget, secret: string | null) => Promise<CommandReceipt>;
  readonly uploadAttachment: (upload: Upload) => Promise<UploadedAttachment>;
  readonly watchGit: (
    watch: GitWatch,
    listener: (status: GitStatus) => void,
    problem: (receipt: CommandReceipt) => void,
  ) => () => void;
  readonly notices: (listener: (message: ControlMessage) => void) => () => void;
  readonly live: (listener: (frame: RoundLiveFrame) => void) => () => void;
  readonly pairing: WorkPairingActions;
  readonly forget: () => Promise<boolean>;
  readonly held: () => {
    readonly feeds: number;
    readonly notices: number;
    readonly frames: number;
    readonly watches: number;
  };
  readonly retry: () => void;
  readonly close: () => void;
}

export interface WorkSocketEvents {
  readonly message: (data: WireMessage) => void;
  readonly closed: (code: number) => void;
}

export interface WorkSocket {
  readonly send: (data: WireMessage) => void;
  readonly close: (code: number) => void;
}

export type WorkSocketFactory = (url: string, events: WorkSocketEvents) => WorkSocket;

export interface WorkLinkOptions {
  readonly socket?: WorkSocketFactory;
  readonly control?: BrowserSocketFactory;
  readonly invite?: string | null;
  readonly gitPollMs?: number;
  readonly environment?: EnvironmentId;
}

class Cell<T> implements WorkReadable<T> {
  #value: T;
  readonly #listeners = new Set<() => void>();
  constructor(value: T) {
    this.#value = value;
  }
  readonly get = (): T => this.#value;
  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };
  set(value: T): void {
    if (Object.is(value, this.#value)) return;
    this.#value = value;
    for (const listener of [...this.#listeners]) listener();
  }
}

type Entry = {
  readonly key: string;
  refs: number;
  installation: ThreadInstallation | null;
  problem: WorkScopeProblem | null;
  readonly scope: Cell<WorkScope>;
} & (
  | {
      readonly kind: "list";
      readonly projectId: ProjectId | null;
      readonly reading: Cell<ListReading | null>;
      readonly earlier: Cell<readonly EarlierSettledPage[]>;
      next: EarlierSettledRequest["after"];
      readFrom: unknown;
      readKey: string;
    }
  | {
      readonly kind: "thread";
      readonly threadId: ThreadId;
      readonly inputs: Cell<WorkInputs>;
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
  readonly listener: (status: GitStatus) => void;
  readonly problem: (receipt: CommandReceipt) => void;
  last: string | null;
  sequence: number | null;
  busy: boolean;
  armed: ThreadReplica | null;
  stale: boolean;
  refused: ThreadReplica | null;
};

type Connection = {
  readonly session: SessionHandle;
  readonly registration: RegisteredDevice;
  readonly credentials: BrowserCredentials;
  replica: ThreadReplica | null;
  signSecret: ((payload: PrivateSecretRequest["payload"]) => Promise<PrivateSecretRequest>) | null;
};

type Target = {
  readonly identity: EnvironmentIdentity;
  readonly catalog: RouteCatalog;
  readonly local: boolean;
};

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const utf8 = {
  encode: (text: string) => encoder.encode(text),
  decode: (bytes: Uint8Array) => decoder.decode(bytes),
};
const noInputs: WorkInputs = { pending: [], returned: [] };

function failure(reason: WorkFailure): Error {
  const error = new Error(reason);
  error.name = "WorkLinkError";
  return error;
}

function readInvite(text: string): PairingInvite | null {
  const at = text.indexOf("#");
  const params = new URLSearchParams(at === -1 ? text : text.slice(at + 1));
  const identity = v.safeParse(EnvironmentIdentitySchema, {
    id: params.get("environmentId"),
    publicKey: params.get("publicKey"),
    keyVersion: Number(params.get("keyVersion")),
  });
  const named = params.get("projectId");
  const projectId = v.safeParse(v.nullable(ProjectIdSchema), named);
  const inviteId = v.safeParse(PairingInviteIdSchema, params.get("inviteId"));
  return identity.success && projectId.success && inviteId.success
    ? { identity: identity.output, projectId: projectId.output, inviteId: inviteId.output }
    : null;
}

function startingInvite(): PairingInvite | null {
  if (typeof location === "undefined" || location.hash.length < 2) return null;
  const invite = readInvite(location.hash);
  if (invite !== null && typeof history !== "undefined")
    history.replaceState(history.state, "", location.pathname + location.search);
  return invite;
}

const browserWorkSocket: WorkSocketFactory = (url, events) => {
  const socket = new WebSocket(url, "kraka.thread.v1");
  socket.binaryType = "arraybuffer";
  socket.onmessage = (event) => {
    events.message(typeof event.data === "string" ? event.data : new Uint8Array(event.data));
  };
  socket.onclose = (event) => events.closed(event.code);
  return {
    send: (data) => socket.send(typeof data === "string" ? data : new Uint8Array(data)),
    close: (code) => socket.close(code === 1000 || (code >= 3000 && code <= 4999) ? code : 4000),
  };
};

function retryable(snapshot: SessionSnapshot): boolean {
  if (snapshot.phase !== "failed") return false;
  const { failure: cause } = snapshot;
  if (cause.stage === "connection") return cause.reason !== "signingFailed";
  return (
    cause.stage === "route" &&
    "reason" in cause &&
    cause.diagnostic === undefined &&
    (cause.reason === "noResponse" || cause.reason === "connectionRefused")
  );
}

function lostDevice(snapshot: SessionSnapshot): boolean {
  if (snapshot.phase !== "failed") return false;
  const cause = snapshot.failure;
  if (cause.stage !== "route" || !("reason" in cause)) return false;
  const reason = cause.reason;
  return (
    reason === "revoked" ||
    (typeof reason === "object" &&
      reason.kind === "authenticationRejected" &&
      (reason.reason === "revokedKey" ||
        reason.reason === "keyExpired" ||
        reason.reason === "unknownKey"))
  );
}

function labelKey(identity: EnvironmentIdentity): string {
  return `device-label/${identity.id}`;
}

function sameScope(a: WorkScope, b: WorkScope): boolean {
  return (
    a.phase === b.phase &&
    a.problem === b.problem &&
    a.permissions.length === b.permissions.length &&
    a.permissions.every((permission, index) => b.permissions[index] === permission)
  );
}

export function openWorkLink(options: WorkLinkOptions = {}): WorkLink {
  const origin = location.origin;
  const dial = options.socket ?? browserWorkSocket;
  const control = options.control ?? browserSocketFactory;
  const gitPollMs = options.gitPollMs ?? 2000;
  const remote = options.environment ?? null;
  let invite =
    remote !== null
      ? null
      : options.invite === undefined
        ? startingInvite()
        : readInvite(options.invite ?? "");
  let generation = 0;
  const state = new Cell<WorkLinkState>({
    session: { generation, phase: "opening" },
    identity: null,
    local: false,
    permissions: [],
    project: null,
    reconnecting: false,
    pairing: null,
    device: null,
  });
  const publish = (patch: Partial<WorkLinkState>) => state.set({ ...state.get(), ...patch });
  const synthetic = (phase: Bare): SessionSnapshot =>
    ({ ...phase, generation: ++generation }) as SessionSnapshot;

  let closed = false;
  let turn = 0;
  let target: Target | null = null;
  let pairingSession: SessionHandle | null = null;
  let pending: PairingPending | null = null;
  let conn: Connection | null = null;
  let registration: RegisteredDevice | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let attempts = 0;
  let cache = emptyThreadCache();
  let cacheKey: string | null = null;
  let persistTimer: ReturnType<typeof setTimeout> | undefined;
  const cacheCell = new Cell<ThreadCache>(cache);
  const entries = new Map<string, Entry>();
  const noticeListeners = new Set<(message: ControlMessage) => void>();
  const liveListeners = new Set<(frame: RoundLiveFrame) => void>();
  const watches = new Set<GitWatcher>();
  let gitTimer: ReturnType<typeof setTimeout> | undefined;

  const store: ThreadCacheStore = {
    async transact(edit) {
      const { next, result } = edit(cache);
      if (next !== cache) {
        cache = next;
        cacheCell.set(next);
        persistSoon();
        refresh();
      }
      return result;
    },
  };

  function persistSoon() {
    if (cacheKey === null || persistTimer !== undefined) return;
    persistTimer = setTimeout(() => void persist(), 250);
  }

  async function persist() {
    clearTimeout(persistTimer);
    persistTimer = undefined;
    if (cacheKey === null) return;
    await browserState
      .commit([{ key: cacheKey, value: utf8.encode(JSON.stringify(cache)) }])
      .catch(() => undefined);
  }

  async function loadCache(device: RegisteredDevice) {
    const key = `cache/work/${canonicalJson([device.identity.id, device.principal.id])}`;
    if (cacheKey === key) return;
    await persist();
    cacheKey = key;
    let loaded = emptyThreadCache();
    try {
      const bytes = await browserState.read(key);
      const parsed: unknown = bytes ? JSON.parse(utf8.decode(bytes)) : null;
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
    if (cacheKey !== key) return;
    cache = loaded;
    cacheCell.set(loaded);
    refresh();
  }

  function sendable(): ThreadReplica | null {
    return conn?.replica && conn.session.snapshot().phase === "sendable" ? conn.replica : null;
  }

  function connecting(): boolean {
    const phase = state.get().session.phase;
    return (
      phase === "opening" ||
      phase === "helloVerified" ||
      phase === "authorizedAwaitingConfiguration" ||
      (phase === "sendable" && conn?.replica === null)
    );
  }

  function cursorOf(entry: Entry): SyncCursor | null {
    return cache.scopes[entry.key]?.cursor ?? null;
  }

  function scopeOf(entry: Entry): WorkScope {
    const installation = entry.installation;
    const permissions = installation?.state.permissions ?? entry.scope.get().permissions;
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

  function refresh() {
    for (const entry of entries.values()) {
      const next = scopeOf(entry);
      if (!sameScope(next, entry.scope.get())) entry.scope.set(next);
      if (entry.kind !== "list") continue;
      const installed = entry.installation?.state.installed ?? cursorOf(entry);
      const status = entry.installation?.state.status ?? "cached";
      const from = `${status}:${installed ? canonicalJson(installed) : ""}`;
      if (entry.readFrom === cache && entry.readKey === from) continue;
      entry.readFrom = cache;
      entry.readKey = from;
      entry.reading.set(installed ? installedList(cache, { installed, status }) : null);
    }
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

  async function refreshInputs(entry: ThreadEntry) {
    const scope = scopeFor(entry.threadId);
    if (!scope) return;
    const inspected = await browserInputs.inspect(scope);
    const current = inspected.drafts.current;
    const returned = [...inspected.drafts.returned, ...(current ? [current] : [])].filter(
      (draft) =>
        draft.content.text.length > 0 ||
        draft.content.attachments.length > 0 ||
        draft.content.references.length > 0,
    );
    entry.inputs.set({
      pending: inspected.queue.items,
      returned: returned.map(({ revision, content }) => ({ revision, content })),
    });
    if (entry.held && inspected.queue.items.length === 0) {
      entry.held = false;
      release(entry);
    }
  }

  function wake(entry: ThreadEntry) {
    const scope = scopeFor(entry.threadId);
    if (!scope || closed || entries.get(entry.key) !== entry) return;
    clearTimeout(entry.timer);
    void browserInputs
      .flushHead(scope, outboxFor(entry, scope))
      .then(async (outcome) => {
        if (closed || entries.get(entry.key) !== entry) return;
        if (outcome?.kind === "retry") entry.timer = setTimeout(() => wake(entry), outcome.after);
        await refreshInputs(entry);
        if (outcome?.kind === "settled") wake(entry);
      })
      .catch(() => undefined);
  }

  function attach(installation: ThreadInstallation) {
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
      entry.earlier.set([]);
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

  function resubscribe() {
    for (const entry of entries.values()) void subscribe(entry);
    void pollGit();
  }

  function noticed(kind: string, message: unknown) {
    if (kind === "subscription.page") return;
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
    for (const listener of [...noticeListeners]) listener(notice);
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

  function threadSockets(c: Connection): BrowserSocketFactory {
    return (url, receive) => {
      let first: Extract<TransportFrame, { lane: "control" }> | undefined;
      let size = 0;
      let local: ThreadReplica | undefined;
      const socket = dial(url, {
        message(wire) {
          try {
            if (local) {
              local.peer.input(wire);
              local.peer.pump();
              return;
            }
            const frame = decodeFrame(wire, utf8);
            if (
              first ||
              frame.lane !== "control" ||
              frame.message.kind !== "server.hello" ||
              frame.epoch !== frame.message.connectionId
            )
              throw Error("Expected server hello");
            first = frame;
            size = wireBytes(wire, utf8);
            receive({ kind: "message", data: JSON.stringify(frame.message) });
          } catch {
            socket.close(4000);
          }
        },
        closed(code) {
          local?.close();
          if (c.replica === local) c.replica = null;
          receive({ kind: "close", code, reason: "" });
        },
      });
      return {
        close(code) {
          local?.close();
          socket.close(code);
        },
        send(data) {
          if (first?.message.kind !== "server.hello" || typeof data !== "string" || local)
            throw Error("Unexpected thread handshake");
          const auth = v.parse(ClientAuthenticationSchema, JSON.parse(data));
          const hello = first.message;
          const device = c.registration;
          let sequence = auth.sequence;
          const envelope = {
            kind: "signedRequest" as const,
            protocolVersion: auth.protocolVersion,
            environmentId: device.identity.id,
            connectionId: hello.connectionId,
            challenge: hello.challenge,
            challengeId: hello.challengeId,
            signer: auth.signer,
          };
          const signed = async (method: string, payload: unknown, commandId?: string) => {
            const fields = {
              ...envelope,
              method,
              payload,
              commandId: commandId ?? crypto.randomUUID(),
              sequence: ++sequence,
            };
            const signature = await c.credentials.sign(
              device.keyId,
              utf8.encode(canonicalJson(fields)),
            );
            return { ...fields, signature };
          };
          c.signSecret = async (payload) =>
            v.parse(PrivateSecretRequestSchema, await signed("todo.submitSecret", payload));
          const replica = new ThreadReplica(
            hello,
            { ...auth, principal: device.principal },
            {
              utf8,
              now: () => performance.now(),
              write(wire) {
                socket.send(wire);
                return 1;
              },
            },
            {
              store,
              read: () => cache,
              id: () => v.parse(SubscriptionIdSchema, crypto.randomUUID()),
              handshake(message) {
                receive({ kind: "message", data: JSON.stringify(message) });
              },
              sign: async (method, payload, commandId) =>
                v.parse(SignedRequestSchema, await signed(method, payload, commandId)),
              opened(installation) {
                if (c.replica === replica) attach(installation);
              },
              receipt() {
                if (c.replica === replica) refresh();
              },
              staleBase() {
                if (c.replica === replica) reopenStale();
              },
              installed(head) {
                if (c.replica === replica) installedHead(head);
              },
              received(kind, message) {
                if (c.replica === replica) noticed(kind, message);
              },
              live(frame) {
                if (c.replica !== replica) return;
                for (const listener of [...liveListeners]) listener(frame);
              },
            },
          );
          local = replica;
          c.replica = replica;
          void replica.ready
            .then(() => {
              if (c.replica === replica && conn === c && !closed) {
                refresh();
                resubscribe();
                void renewKey(c, replica);
              }
            })
            .catch(() => undefined);
          replica.authenticate(first, size, auth);
        },
      };
    };
  }

  let renewing: Connection | null = null;

  function renewalLock(environment: string, work: () => Promise<boolean>): Promise<boolean> {
    const locks = (globalThis.navigator as Navigator | undefined)?.locks;
    if (locks === undefined) return work();
    return locks.request(`kraka/renew/${environment}`, { ifAvailable: true }, (lock) =>
      lock === null ? false : work(),
    );
  }

  async function renewKey(c: Connection, replica: ThreadReplica) {
    const device = c.registration;
    const keyState = device.deviceKey.state;
    const snapshot = c.session.snapshot();
    if (
      renewing === c ||
      keyState.kind !== "usable" ||
      snapshot.phase !== "sendable" ||
      snapshot.authorization.protocolVersion.minor < DEVICE_ADMIN_MINOR
    )
      return;
    renewing = c;
    try {
      const held = await c.credentials.renewal();
      const recovering = held !== null && held.oldKeyId === device.keyId;
      if (!recovering && !shouldRenewDeviceKey(keyState.expiresAt, Date.now())) return;
      const reconnect = await renewalLock(device.identity.id, async () => {
        const found = await c.credentials.discover(device.identity.id);
        if (found.kind !== "available" || found.registration.kind !== "registered") return false;
        if (found.registration.keyId !== device.keyId) return true;
        const earlier = await c.credentials.renewal();
        if (earlier !== null && earlier.oldKeyId !== device.keyId)
          await c.credentials.dropRenewal(earlier);
        const staged =
          earlier?.oldKeyId === device.keyId
            ? earlier
            : await c.credentials.stageRenewal(device, Date.now());
        if (staged === null || conn !== c || c.replica !== replica) return false;
        const receipt = await replica.rpc(
          "device.renewKey",
          { keyId: staged.keyId, publicKey: staged.publicKey, proof: staged.proof },
          staged.commandId,
        );
        if (receipt.kind === "rejected") {
          await c.credentials.dropRenewal(staged);
          return false;
        }
        const renewed = renewedDeviceKey(receipt, staged, device.deviceId);
        if (renewed === null) return false;
        return (await c.credentials.adoptRenewal(staged, renewed)) === "stored";
      });
      if (reconnect && conn === c && !closed) void evaluate();
    } catch {
      return;
    } finally {
      if (renewing === c) renewing = null;
    }
  }

  async function dropCache() {
    clearTimeout(persistTimer);
    persistTimer = undefined;
    const key = cacheKey;
    cacheKey = null;
    cache = emptyThreadCache();
    cacheCell.set(cache);
    if (key !== null) await browserState.commit([{ key, value: null }]).catch(() => undefined);
  }

  async function lose(c: Connection, snapshot: SessionSnapshot, mine: number) {
    const environment = c.registration.identity.id;
    const found = await c.credentials.discover(environment);
    if (mine !== turn || closed) return;
    if (
      found.kind === "available" &&
      found.registration.kind === "registered" &&
      found.registration.keyId !== c.registration.keyId
    ) {
      void evaluate();
      return;
    }
    await c.credentials.forget();
    await dropCache();
    if (mine !== turn || closed) return;
    registration = null;
    publish({
      session: snapshot,
      pairing: remote === null ? { stage: "request", invite: null } : null,
      permissions: [],
      project: null,
      reconnecting: false,
      device: null,
    });
    refresh();
  }

  async function forget(): Promise<boolean> {
    const current = target;
    if (closed || current === null) return false;
    const mine = ++turn;
    stop();
    const credentials = createBrowserCredentials({ origin, environmentId: current.identity.id });
    const removed = await credentials.forget();
    if (removed !== "removed") {
      if (mine === turn && !closed) void evaluate();
      return false;
    }
    await dropCache();
    await browserState
      .commit([{ key: labelKey(current.identity), value: null }])
      .catch(() => undefined);
    registration = null;
    pending = null;
    invite = null;
    if (mine === turn && !closed) await evaluate();
    return true;
  }

  function stop() {
    clearTimeout(reconnectTimer);
    reconnectTimer = undefined;
    const pairingWas = pairingSession;
    pairingSession = null;
    pairingWas?.close();
    const was = conn;
    conn = null;
    was?.replica?.close();
    was?.session.close();
    for (const entry of entries.values()) entry.installation = null;
  }

  function scheduleReconnect() {
    clearTimeout(reconnectTimer);
    const delay = 1000 * 2 ** Math.min(5, attempts++);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = undefined;
      void evaluate();
    }, delay);
    publish({ reconnecting: true });
  }

  function inputFor(identity: EnvironmentIdentity, catalog: RouteCatalog) {
    const credentials = createBrowserCredentials({
      origin,
      environmentId: identity.id,
      showPending(summary) {
        pending = summary;
        const pairing = state.get().pairing;
        if (pairing?.stage === "approve")
          publish({ pairing: { stage: "approve", waiting: pairing.waiting, pending: summary } });
      },
    });
    const input: BrowserSessionInput = {
      pageOrigin: origin,
      expectedIdentity: identity,
      routeCatalog: catalog,
      credentials,
      socketFactory: control,
      ...(remote === null ? {} : { linked: true }),
    };
    return input;
  }

  function startPairing(input: BrowserSessionInput, mine: number) {
    const session = openBrowserSession(input);
    pairingSession = session;
    publish({ pairing: { stage: "approve", waiting: true, pending } });
    session.subscribe((snapshot) => {
      if (pairingSession !== session || mine !== turn) return;
      if (snapshot.phase === "sendable") {
        pairingSession = null;
        session.close();
        pending = null;
        void evaluate();
        return;
      }
      const waiting = snapshot.phase !== "failed" && snapshot.phase !== "closed";
      publish({ session: snapshot, pairing: { stage: "approve", waiting, pending } });
    });
  }

  function startWork(input: BrowserSessionInput, device: RegisteredDevice, mine: number) {
    const holder: { current: Connection | null } = { current: null };
    const socketFactory: BrowserSocketFactory = (url, receive) => {
      const c = holder.current;
      if (!c) throw Error("Connection not ready");
      return threadSockets(c)(url, receive);
    };
    const session = openSession({ ...input, socketFactory }, [...PROTOCOL_FEATURES]);
    const c: Connection = {
      session,
      registration: device,
      credentials: input.credentials,
      replica: null,
      signSecret: null,
    };
    holder.current = c;
    conn = c;
    session.subscribe((snapshot) => {
      if (conn !== c || mine !== turn) return;
      if (snapshot.phase === "sendable") {
        attempts = 0;
        publish({ session: snapshot, reconnecting: false });
        refresh();
        return;
      }
      if (snapshot.phase === "failed") {
        c.replica?.close();
        c.replica = null;
        if (lostDevice(snapshot)) {
          void lose(c, snapshot, mine);
          return;
        }
        publish({ session: snapshot });
        if (retryable(snapshot)) scheduleReconnect();
        else publish({ reconnecting: false });
        refresh();
        return;
      }
      publish({ session: snapshot });
      refresh();
    });
  }

  async function evaluate() {
    const mine = ++turn;
    stop();
    if (closed) return;
    publish({ session: synthetic({ phase: "opening" }) });
    refresh();
    const loaded = await readBrowserCatalog().catch(() => null);
    if (mine !== turn || closed) return;
    if (loaded === null || loaded.kind !== "ready") {
      publish({
        session: synthetic({
          phase: "failed",
          failure: {
            stage: "preDial",
            reason: loaded?.kind === "unsupportedFormat" ? "unsupportedFormat" : "invalidCatalog",
          },
        }),
        pairing: null,
        reconnecting: false,
      });
      refresh();
      return;
    }
    const row = loaded.catalog.environments.find((environment) =>
      remote === null
        ? environment.pinnedIdentity !== null &&
          environment.routes.some((route) => canonicalHttpOrigin(route.endpoint, URL) === origin)
        : environment.pinnedIdentity !== null && environment.environmentId === remote,
    );
    const identity = row?.pinnedIdentity ?? null;
    if (!row || !identity) {
      target = null;
      publish({
        session: synthetic({ phase: "unpaired", reason: "pairingRequired" }),
        identity: invite?.identity ?? null,
        pairing: remote === null ? { stage: "identify", invite } : null,
        permissions: [],
        project: null,
        reconnecting: false,
        device: null,
      });
      refresh();
      return;
    }
    const route = row.routes.find((each) => canonicalHttpOrigin(each.endpoint, URL) === origin);
    target = {
      identity,
      catalog: loaded.catalog,
      local: remote === null && route?.kind === "local",
    };
    publish({ identity, local: target.local });
    const input = inputFor(identity, loaded.catalog);
    const found = await input.credentials.discover(identity.id);
    if (mine !== turn || closed) return;
    switch (found.kind) {
      case "notRegistered":
        publish({
          session: synthetic({ phase: "unpaired", reason: "notRegistered" }),
          pairing:
            remote === null
              ? {
                  stage: "request",
                  invite:
                    invite && sameEnvironmentIdentity(invite.identity, identity) ? invite : null,
                }
              : null,
          permissions: [],
          project: null,
          reconnecting: false,
          device: null,
        });
        break;
      case "storageUnavailable":
      case "corruptRecord":
        publish({
          session: synthetic({
            phase: "failed",
            failure: { stage: "credentials", reason: found.kind },
          }),
          pairing: null,
          reconnecting: false,
        });
        break;
      case "keyMissing":
      case "keyUnusable":
        publish({
          session: synthetic({ phase: "unpaired", reason: found.kind }),
          pairing:
            remote === null && found.registration.kind === "pendingExchange"
              ? { stage: "approve", waiting: false, pending: null }
              : null,
          reconnecting: false,
        });
        break;
      case "available": {
        const device = found.registration;
        if (device.kind === "pendingExchange") {
          if (remote === null) startPairing(input, mine);
          else
            publish({
              session: synthetic({ phase: "unpaired", reason: "pendingExchange" }),
              pairing: null,
              reconnecting: false,
            });
          break;
        }
        registration = device;
        const named = await browserState.read(labelKey(identity)).catch(() => null);
        if (mine !== turn || closed) return;
        publish({
          pairing: null,
          permissions: device.permissions,
          project: registrationProject(device.target),
          device: {
            deviceId: device.deviceId,
            label: named ? utf8.decode(named) : null,
            keyExpiresAt:
              device.deviceKey.state.kind === "usable" ? device.deviceKey.state.expiresAt : null,
            environmentWide: device.target.kind === "environment",
          },
        });
        await loadCache(device);
        if (mine !== turn || closed) return;
        for (const entry of entries.values())
          if (entry.kind === "thread") void refreshInputs(entry);
        startWork(input, device, mine);
        break;
      }
    }
    refresh();
  }

  async function proceed(label?: string | null) {
    const pairing = state.get().pairing;
    if (closed || pairing === null || remote !== null) return;
    if (pairing.stage === "approve") {
      if (!pairing.waiting) await evaluate();
      return;
    }
    const offered = pairing.invite;
    if (offered === null) return;
    if (pairing.stage === "identify") {
      const pinned = await browserPins.pin({
        origin,
        environmentId: offered.identity.id,
        verifiedIdentity: offered.identity,
        confirmed: true,
      });
      if (pinned === "conflict" || pinned === "commitFailed") {
        publish({
          session: synthetic({
            phase: "failed",
            failure:
              pinned === "conflict"
                ? { stage: "preDial", reason: "identityConflict" }
                : { stage: "credentials", reason: "storageUnavailable" },
          }),
        });
        return;
      }
      await addBrowserRoute(offered.identity.id, {
        id: v.parse(RouteIdSchema, `${offered.identity.id}-browser`),
        environmentId: offered.identity.id,
        kind: new URL(origin).protocol === "https:" ? "lan" : "local",
        endpoint: origin,
        lastObservedSecureContext: globalThis.isSecureContext === true,
        status: { kind: "untested" },
      });
      await evaluate();
      return;
    }
    const current = target;
    if (current === null || !sameEnvironmentIdentity(current.identity, offered.identity)) return;
    const credentials = createBrowserCredentials({ origin, environmentId: current.identity.id });
    const key = await credentials.createDeviceKey();
    const requestId = v.parse(PairingRequestIdSchema, crypto.randomUUID());
    const named = label?.trim() ?? "";
    if (named !== "") pairingLabels.set(requestId, named);
    await browserState
      .commit([
        { key: labelKey(current.identity), value: named === "" ? null : utf8.encode(named) },
      ])
      .catch(() => undefined);
    const wanted: PendingRegistration["target"] =
      offered.projectId === null
        ? { kind: "environment", environmentId: current.identity.id }
        : { kind: "project", projectId: offered.projectId };
    const begun = await credentials.begin({
      kind: "pendingExchange",
      identity: current.identity,
      ...key,
      target: wanted,
      inviteId: offered.inviteId,
      requestId,
      claimId: null,
      requestedPermissions: [...DEFAULT_DEVICE_PERMISSIONS],
    });
    if (begun !== "stored" && begun !== "unchanged") {
      publish({
        session: synthetic({
          phase: "failed",
          failure: {
            stage: "credentials",
            reason: begun === "conflict" ? "corruptRecord" : "storageUnavailable",
          },
        }),
      });
      return;
    }
    invite = null;
    await evaluate();
  }

  function cancel() {
    const pairing = state.get().pairing;
    if (pairing === null) return;
    if (pairing.stage === "approve") {
      ++turn;
      const session = pairingSession;
      pairingSession = null;
      session?.close();
      publish({
        session: synthetic({ phase: "closed" }),
        pairing: { stage: "approve", waiting: false, pending },
      });
      return;
    }
    invite = null;
    publish({ pairing: { stage: pairing.stage, invite: null } });
  }

  async function restart() {
    const pairing = state.get().pairing;
    const current = target;
    if (closed || pairing === null) return;
    if (pairing.stage !== "approve") {
      invite = null;
      ++turn;
      publish({
        session: synthetic(
          pairing.stage === "identify"
            ? { phase: "unpaired", reason: "pairingRequired" }
            : { phase: "unpaired", reason: "notRegistered" },
        ),
        pairing: { stage: pairing.stage, invite: null },
      });
      return;
    }
    if (pairing.waiting || current === null) return;
    const mine = ++turn;
    const session = pairingSession;
    pairingSession = null;
    session?.close();
    const credentials = createBrowserCredentials({ origin, environmentId: current.identity.id });
    const found = await credentials.discover(current.identity.id);
    if (mine !== turn || closed) return;
    const held =
      found.kind === "available" || found.kind === "keyMissing" || found.kind === "keyUnusable"
        ? found.registration
        : null;
    if (held?.kind === "pendingExchange") {
      const removed = await credentials.abandon(held);
      if (mine !== turn || closed) return;
      if (removed === "commitFailed") {
        publish({
          session: synthetic({
            phase: "failed",
            failure: { stage: "credentials", reason: "storageUnavailable" },
          }),
        });
        return;
      }
    }
    pending = null;
    await evaluate();
  }

  function offer(link: string): boolean {
    const offered = remote === null ? readInvite(link) : null;
    if (offered === null) return false;
    invite = offered;
    const pairing = state.get().pairing;
    const settled =
      state.get().session.phase === "failed"
        ? { session: synthetic({ phase: "unpaired", reason: "notRegistered" }) }
        : {};
    if (pairing?.stage === "identify")
      publish({ ...settled, pairing: { stage: "identify", invite: offered } });
    else if (
      pairing?.stage === "request" &&
      target !== null &&
      sameEnvironmentIdentity(target.identity, offered.identity)
    )
      publish({ ...settled, pairing: { stage: "request", invite: offered } });
    return true;
  }

  function pushedGit(): boolean {
    const snapshot = conn?.session.snapshot();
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
          if (!watches.has(watcher)) return;
          if (receipt.kind !== "accepted" || receipt.result.kind !== "gitStatus") {
            watcher.refused = replica;
            watcher.problem(receipt);
            return;
          }
          if (arm) watcher.armed = replica;
          const snapshot = receipt.result.snapshot;
          watcher.sequence = "sequence" in snapshot ? snapshot.sequence : null;
          const seen = canonicalJson(snapshot);
          if (seen === watcher.last) return;
          watcher.last = seen;
          watcher.listener(snapshot);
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
    refresh();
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
      scope: new Cell<WorkScope>({ phase: "opening", permissions: [], problem: null }),
      inputs: new Cell(noInputs),
      anchor: null,
      exhausted: false,
      held: false,
      timer: undefined,
      sending: Promise.resolve(),
    }));
    if (entry.kind !== "thread") throw Error("Thread scope collision");
    void refreshInputs(entry).catch(() => undefined);
    return entry;
  }

  function once(run: () => void): () => void {
    let done = false;
    return () => {
      if (done) return;
      done = true;
      run();
    };
  }

  function serialize<T>(entry: ThreadEntry, work: () => Promise<T>): Promise<T> {
    const result = entry.sending.then(work);
    entry.sending = result.catch(() => undefined);
    return result;
  }

  function guarded<T>(promise: Promise<T>): Promise<T> {
    return promise.catch((error: unknown) => {
      throw error instanceof Error && error.name === "WorkLinkError"
        ? error
        : failure("interrupted");
    });
  }

  const onOnline = () => {
    if (reconnectTimer !== undefined) void evaluate();
  };
  if (typeof globalThis.addEventListener === "function")
    globalThis.addEventListener("online", onOnline);

  queueMicrotask(() => void evaluate());

  return {
    state,
    rpc: (method, payload) => {
      const replica = sendable();
      return replica
        ? guarded(replica.rpc(method, payload))
        : Promise.reject(failure(registration ? "offline" : "unpaired"));
    },
    openList: (projectId) => {
      const key = canonicalJson({ kind: "list", projectId });
      const entry = acquire(key, () => ({
        kind: "list",
        key,
        projectId,
        refs: 1,
        installation: null,
        problem: null,
        scope: new Cell<WorkScope>({ phase: "opening", permissions: [], problem: null }),
        reading: new Cell<ListReading | null>(null),
        earlier: new Cell<readonly EarlierSettledPage[]>([]),
        next: null,
        readFrom: null,
        readKey: "",
      }));
      if (entry.kind !== "list") throw Error("List scope collision");
      const list: ListEntry = entry;
      return {
        reading: list.reading,
        scope: list.scope,
        earlier: list.earlier,
        readEarlier: async () => {
          const replica = sendable();
          const head = list.installation?.state.installed;
          if (!replica || !head || list.installation?.state.status !== "current")
            throw failure("offline");
          const page = await guarded(replica.earlier(head, list.next));
          list.next = page.next;
          list.earlier.set([...list.earlier.get(), page]);
          return page.next !== null;
        },
        close: once(() => release(list)),
      };
    },
    openThread: (threadId) => {
      const entry = threadEntry(threadId);
      return {
        cache: cacheCell,
        scope: entry.scope,
        inputs: entry.inputs,
        older: async () => {
          if (entry.exhausted) return false;
          const replica = sendable();
          const head = entry.installation?.state.installed;
          if (!replica || !head) throw failure("offline");
          const page = await guarded(
            replica.history(
              head,
              entry.anchor,
              (row) => !("threadId" in row.value) || row.value.threadId === threadId,
            ),
          );
          entry.anchor = page.olderAnchor;
          entry.exhausted = page.olderAnchor === null;
          return !entry.exhausted;
        },
        markRead: async () => {
          const replica = sendable();
          const installation = entry.installation;
          const cursor = installation?.state.installed;
          if (!replica || !installation || !cursor || installation.state.status !== "current")
            throw failure("offline");
          return guarded(
            replica.rpc("thread.markRead", {
              threadId,
              subscriptionId: installation.state.request.payload.subscriptionId,
              cursor,
            }),
          );
        },
        close: once(() => release(entry)),
      };
    },
    readActivity: (threadId, itemId) => {
      const cached = () => cache.activities?.[JSON.stringify([threadId, itemId])];
      const replica = sendable();
      if (!replica) {
        const known = cached();
        return known ? Promise.resolve(known) : Promise.reject(failure("offline"));
      }
      return new Promise<ToolActivityView>((resolve, reject) => {
        let done = false;
        let closeStream: (() => Promise<void>) | null = null;
        const settle = (view: ToolActivityView | undefined, reason: WorkFailure) => {
          if (done) return;
          done = true;
          if (view) resolve(view);
          else reject(failure(reason));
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
    },
    sendInput: async (threadId, content) => {
      const scope = scopeFor(threadId);
      if (!scope) throw failure("unpaired");
      const entry = threadEntry(threadId);
      let queued = false;
      try {
        await serialize(entry, async () => {
          const draft = await browserInputs.saveDraft(scope, content.text, {
            attachments: content.attachments,
            references: content.references,
          });
          await browserInputs.queueInput(scope, draft.revision);
        });
        queued = true;
      } finally {
        if (queued && !entry.held) entry.held = true;
        else release(entry);
      }
      await refreshInputs(entry);
      wake(entry);
    },
    recoverInput: async (threadId, revision) => {
      const scope = scopeFor(threadId);
      if (!scope) throw failure("unpaired");
      const entry = threadEntry(threadId);
      try {
        return await serialize(entry, async () => {
          const inspected = await browserInputs.inspect(scope);
          const current = inspected.drafts.current;
          const content =
            current?.revision === revision
              ? current.content
              : (await browserInputs.recoverReturned(scope, revision)).content;
          await browserInputs.saveDraft(scope, "");
          await refreshInputs(entry);
          return content;
        });
      } finally {
        release(entry);
      }
    },
    editQueued: async (edit) => {
      const replica = sendable();
      if (!replica || !conn) throw failure("offline");
      const snapshot = conn.session.snapshot();
      if (
        snapshot.phase !== "sendable" ||
        !snapshot.authorization.features.includes("queueEditing")
      )
        throw failure("unsupported");
      const { receipt } = await guarded(
        replica.submitQueueEdit(edit, v.parse(CommandIdSchema, crypto.randomUUID())),
      );
      return receipt;
    },
    submitSecret: async (secretTarget, secret) => {
      const replica = sendable();
      const sign = conn?.signSecret;
      if (!replica || !sign) throw failure("offline");
      const choice: PrivateSecretRequest["payload"]["choice"] =
        secret === null ? { kind: "declined" } : { kind: "value", value: secret };
      return guarded(replica.submitSecret(() => sign({ target: secretTarget, choice })));
    },
    uploadAttachment: (upload) => {
      const replica = sendable();
      return replica
        ? guarded(replica.uploadAttachment(upload))
        : Promise.reject(failure("offline"));
    },
    watchGit: (watch, listener, problem) => {
      const watcher: GitWatcher = {
        watch,
        listener,
        problem,
        last: null,
        sequence: null,
        busy: false,
        armed: null,
        stale: false,
        refused: null,
      };
      watches.add(watcher);
      void pollGit();
      return () => {
        if (!watches.delete(watcher)) return;
        unwatchGit(watcher);
        if (watches.size === 0) {
          clearTimeout(gitTimer);
          gitTimer = undefined;
        }
      };
    },
    notices: (listener) => {
      noticeListeners.add(listener);
      return () => {
        noticeListeners.delete(listener);
      };
    },
    live: (listener) => {
      liveListeners.add(listener);
      return () => {
        liveListeners.delete(listener);
      };
    },
    pairing: { offer, proceed, cancel, restart },
    forget,
    held: () => ({
      feeds: entries.size,
      notices: noticeListeners.size,
      frames: liveListeners.size,
      watches: watches.size,
    }),
    retry: () => {
      attempts = 0;
      void evaluate();
    },
    close: () => {
      if (closed) return;
      closed = true;
      ++turn;
      stop();
      clearTimeout(gitTimer);
      for (const entry of entries.values()) if (entry.kind === "thread") clearTimeout(entry.timer);
      entries.clear();
      watches.clear();
      noticeListeners.clear();
      liveListeners.clear();
      if (typeof globalThis.removeEventListener === "function")
        globalThis.removeEventListener("online", onOnline);
      void persist();
      publish({ session: synthetic({ phase: "closed" }), reconnecting: false });
    },
  };
}

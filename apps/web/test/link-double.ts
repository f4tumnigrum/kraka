import {
  type ListReading,
  type PendingInput,
  type SessionSnapshot,
  type ThreadCache,
  ThreadInstallation,
  type ToolActivityView,
  emptyThreadCache,
  installedList,
} from "@kraka/client-runtime";
import {
  AttentionFactsSchema,
  type CommandReceipt,
  CommandReceiptSchema,
  type ControlMessage,
  type EarlierSettledPage,
  type GitStatus,
  type InputContent,
  type PermissionItem,
  type ProjectId,
  type RequestResult,
  RouteIdSchema,
  type RoundLiveFrame,
  type SecretTarget,
  type SyncCursor,
  SyncCursorSchema,
  type ThreadId,
  type UploadedAttachment,
  canonicalJson,
  listShapeVersion,
} from "@kraka/protocol";
import * as v from "valibot";
import { fixtureSession } from "../../../tools/fixtures/shared/flow-session";
import { type Schedule, Store } from "../src/lib/store";
import type { Readable } from "../src/platform/contract";
import type {
  ActivityItem,
  AttachmentUpload,
  EnvironmentLink,
  GitWatch,
  InputQueue,
  LinkMethod,
  LinkPairing,
  LinkPayload,
  LinkState,
  ListFeed,
  PairingStep,
  QueueEdit,
  ScopeState,
  ThreadFeed,
} from "../src/platform/live/link";

type Rejection = Extract<CommandReceipt, { kind: "rejected" }>["failure"];
type Script = (payload: unknown) => { result: unknown } | { failure: unknown } | "programError";
export type Scripted = LinkMethod | "todo.submitSecret";
export type ScriptPayload<M extends Scripted> = M extends LinkMethod
  ? LinkPayload<M>
  : { readonly target: SecretTarget; readonly secret: string | null };

export interface RpcCall {
  readonly method: Scripted;
  readonly payload: unknown;
  readonly receipt: CommandReceipt;
}

const now = (flush: () => void): void => {
  flush();
};

const environmentId = "studio";

class CountedStore<T> implements Readable<T> {
  listening = 0;
  private readonly inner: Store<T>;
  constructor(value: T, schedule: Schedule) {
    this.inner = new Store(value, schedule);
  }
  readonly get = (): T => this.inner.get();
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listening += 1;
    const stop = this.inner.subscribe(listener);
    let done = false;
    return () => {
      if (done) return;
      done = true;
      this.listening -= 1;
      stop();
    };
  };
  set(value: T): void {
    this.inner.set(value);
  }
}

const session = fixtureSession("browser", "epoch-double");

export const allPermissions: readonly PermissionItem[] = [
  "thread.view",
  "thread.send",
  "thread.reply",
  "term.view",
  "term.input",
  "workspace.change",
  "settings.change",
  "access.give",
  "owner.decide",
];

export function sendable(
  options: { readonly minor?: number; readonly features?: readonly string[] } = {},
): SessionSnapshot {
  const protocolVersion = { major: 1, minor: options.minor ?? 10 };
  const features = options.features ?? session.authorized.features;
  return {
    generation: 1,
    phase: "sendable",
    routeId: v.parse(RouteIdSchema, "route-double"),
    connectionId: session.hello.connectionId,
    identity: session.hello.identity,
    authorization: {
      ...session.authorized,
      protocolVersion,
      features: [...features] as typeof session.authorized.features,
    },
    configuration: session.configuration,
  };
}

function cursor(scope: SyncCursor["scope"], through: number): SyncCursor {
  return v.parse(SyncCursorSchema, {
    environmentId,
    databaseGeneration: "db",
    visibilityGeneration: "owner",
    scope,
    shapeVersion: scope.kind === "list" ? listShapeVersion(0) : 1,
    through: String(through),
  });
}

function atPass(change: unknown, through: SyncCursor): unknown {
  if (typeof change !== "object" || change === null || !("kind" in change)) return change;
  if (change.kind !== "attention.facts" || !("facts" in change)) return change;
  return { ...change, facts: { ...(change.facts as object), through: through.through } };
}

class Installer {
  readonly cache: Store<ThreadCache>;
  head: SyncCursor | null = null;
  private passes = 0;
  private readonly installation: ThreadInstallation;
  private readonly scope: SyncCursor["scope"];

  constructor(
    scope: SyncCursor["scope"],
    cache: Store<ThreadCache>,
    permissions: readonly string[],
  ) {
    this.scope = scope;
    this.cache = cache;
    const request =
      scope.kind === "thread"
        ? session.request("subscription.openThread", {
            threadId: scope.threadId,
            streamId: 1,
            subscriptionId: "double",
            after: null,
            knownWindow: [],
            recheckTodos: [],
          })
        : session.request("subscription.openList", {
            projectId: scope.projectId,
            streamId: 1,
            subscriptionId: "double",
            after: null,
            windowShapeVersion: listShapeVersion(0),
            knownThreads: [],
            recheckTodos: [],
          });
    if (request.method !== "subscription.openThread" && request.method !== "subscription.openList")
      throw Error("Expected a subscription request");
    this.installation = new ThreadInstallation(request, {
      store: {
        transact: async (edit) => {
          const { next, result } = edit(cache.get());
          cache.set(next);
          return result;
        },
      },
      ack: () => undefined,
    });
    this.frame({
      kind: "accepted",
      commandId: request.commandId,
      result: {
        kind: "subscriptionOpened",
        subscriptionId: "double",
        streamId: 1,
        ...(permissions.length > 0 ? { permissions } : {}),
      },
    });
  }

  get permissions(): readonly PermissionItem[] {
    return this.installation.state.permissions;
  }

  private frame(message: unknown, streamId = 0): void {
    this.installation.frame({ epoch: session.hello.connectionId, streamId, message });
  }

  async install(changes: readonly unknown[]): Promise<SyncCursor> {
    this.passes += 1;
    const passId = `pass-${this.passes}`;
    const through = cursor(this.scope, this.passes * 10);
    this.frame({
      kind: "subscription.begin",
      subscriptionId: "double",
      passId,
      base: this.head,
      through,
      mode: this.head === null ? "replace" : "merge",
    });
    this.frame(
      {
        kind: "subscription.page",
        subscriptionId: "double",
        passId,
        through,
        pageNumber: 0,
        pageCount: 1,
        changes: changes.map((change) => atPass(change, through)),
      },
      1,
    );
    this.frame({
      kind: "subscription.seal",
      subscriptionId: "double",
      passId,
      cursor: through,
      pages: 1,
    });
    await this.installation.settled;
    if (this.installation.state.status !== "current")
      throw Error("The double could not install these changes");
    this.head = through;
    return through;
  }
}

export class ListDouble {
  readonly cache = new Store<ThreadCache>(emptyThreadCache(), now);
  readonly reading = new Store<ListReading | null>(null, now);
  readonly scope = new Store<ScopeState>({ phase: "opening", permissions: [], problem: null }, now);
  readonly earlier = new Store<readonly EarlierSettledPage[]>([], now);
  readonly pages: EarlierSettledPage[] = [];
  opened = 0;
  closed = 0;
  private readonly installer: Installer;

  constructor(readonly projectId: ProjectId | null) {
    this.installer = new Installer({ kind: "list", projectId }, this.cache, []);
  }

  async install(changes: readonly unknown[]): Promise<ListReading> {
    const head = await this.installer.install(changes);
    const reading = installedList(this.cache.get(), { status: "current", installed: head });
    if (reading === null) throw Error("The list installation is incomplete");
    this.reading.set(reading);
    this.scope.set({ phase: "current", permissions: this.installer.permissions, problem: null });
    return reading;
  }

  feed(): ListFeed {
    this.opened += 1;
    return {
      reading: this.reading,
      scope: this.scope,
      earlier: this.earlier,
      readEarlier: async () => {
        const next = this.pages.shift();
        if (next !== undefined) this.earlier.set([...this.earlier.get(), next]);
        return this.pages.length > 0;
      },
      close: () => {
        this.closed += 1;
      },
    };
  }
}

export class ThreadDouble {
  readonly cache = new Store<ThreadCache>(emptyThreadCache(), now);
  readonly scope = new Store<ScopeState>({ phase: "opening", permissions: [], problem: null }, now);
  readonly inputs = new Store<InputQueue>({ pending: [], returned: [] }, now);
  olderPages = 0;
  reads = 0;
  opened = 0;
  closed = 0;
  private readonly installer: Installer;
  private serial = 0;

  constructor(readonly threadId: ThreadId) {
    this.installer = new Installer({ kind: "thread", threadId }, this.cache, allPermissions);
  }

  async install(changes: readonly unknown[]): Promise<ThreadCache> {
    await this.installer.install(changes);
    this.scope.set({ phase: "current", permissions: this.installer.permissions, problem: null });
    return this.cache.get();
  }

  queue(content: InputContent): PendingInput {
    this.serial += 1;
    const hex = this.serial.toString(16).padStart(12, "0");
    const item = {
      localKey: `00000000-0000-4000-8000-${hex}`,
      commandId: `00000000-0000-4000-9000-${hex}`,
      content,
      order: this.serial,
      progress: { kind: "queued" },
    } as PendingInput;
    this.inputs.set({ ...this.inputs.get(), pending: [...this.inputs.get().pending, item] });
    return item;
  }

  feed(): ThreadFeed {
    this.opened += 1;
    return {
      cache: this.cache,
      scope: this.scope,
      inputs: this.inputs,
      older: async () => {
        this.olderPages = Math.max(0, this.olderPages - 1);
        return this.olderPages > 0;
      },
      markRead: async () => {
        this.reads += 1;
        return v.parse(CommandReceiptSchema, {
          kind: "accepted",
          commandId: `double-read-${this.reads}`,
          result: { kind: "actionAccepted" },
        });
      },
      close: () => {
        this.closed += 1;
      },
    };
  }
}

export class LinkDouble implements EnvironmentLink {
  readonly state = new CountedStore<LinkState>(
    {
      session: { generation: 0, phase: "opening" },
      environment: null,
      local: false,
      permissions: [],
      project: null,
      reconnecting: false,
      pairing: null,
      start: null,
    },
    now,
  );
  readonly pairingStep = new Store<PairingStep | null>(null, now);
  readonly offers: string[] = [];
  proceeded = 0;
  cancelled = 0;
  restarted = 0;
  readonly pairing: LinkPairing = {
    step: this.pairingStep,
    offer: (link) => {
      this.offers.push(link);
      return link.includes("inviteId=");
    },
    proceed: async () => {
      this.proceeded += 1;
    },
    cancel: () => {
      this.cancelled += 1;
    },
    restart: async () => {
      this.restarted += 1;
    },
  };
  readonly calls: RpcCall[] = [];
  readonly sent: { readonly threadId: ThreadId; readonly content: InputContent }[] = [];
  readonly secrets: { readonly target: SecretTarget; readonly secret: string | null }[] = [];
  readonly uploads: AttachmentUpload[] = [];
  readonly activities = new Map<string, ToolActivityView>();
  retries = 0;
  closed = false;
  fallback: Rejection | null = null;
  uploaded: ((upload: AttachmentUpload) => UploadedAttachment) | null = null;
  private readonly scripts = new Map<Scripted, Script[]>();
  private readonly lists = new Map<string, ListDouble>();
  private readonly threads = new Map<string, ThreadDouble>();
  private readonly gitWatchers = new Set<{
    readonly watch: GitWatch;
    readonly listener: (status: GitStatus) => void;
    readonly problem: (receipt: CommandReceipt) => void;
  }>();
  private readonly noticeListeners = new Set<(message: ControlMessage) => void>();
  private readonly liveListeners = new Set<(frame: RoundLiveFrame) => void>();
  private commands = 0;

  connect(
    options: {
      readonly minor?: number;
      readonly features?: readonly string[];
      readonly permissions?: readonly PermissionItem[];
      readonly local?: boolean;
      readonly project?: ProjectId | null;
    } = {},
  ): void {
    this.state.set({
      session: sendable(options),
      environment: { id: session.hello.identity.id },
      local: options.local ?? true,
      permissions: options.permissions ?? allPermissions,
      project: options.project ?? null,
      reconnecting: false,
      pairing: null,
    });
  }

  disconnect(): void {
    this.state.set({ ...this.state.get(), session: { generation: 2, phase: "closed" } });
  }

  setSession(snapshot: SessionSnapshot): void {
    this.state.set({ ...this.state.get(), session: snapshot });
  }

  setState(patch: Partial<LinkState>): void {
    this.state.set({ ...this.state.get(), ...patch });
  }

  answer<M extends Scripted>(
    method: M,
    result: RequestResult | ((payload: ScriptPayload<M>) => RequestResult),
  ): void {
    this.script(method, (payload) => ({
      result: typeof result === "function" ? result(payload as ScriptPayload<M>) : result,
    }));
  }

  reject<M extends Scripted>(
    method: M,
    failure: Rejection | ((payload: ScriptPayload<M>) => Rejection),
  ): void {
    this.script(method, (payload) => ({
      failure: typeof failure === "function" ? failure(payload as ScriptPayload<M>) : failure,
    }));
  }

  fault(method: Scripted): void {
    this.script(method, () => "programError");
  }

  callsOf<M extends Scripted>(method: M): ScriptPayload<M>[] {
    return this.calls.filter((call) => call.method === method).map((call) => call.payload as never);
  }

  list(projectId: ProjectId | null): ListDouble {
    const key = String(projectId);
    const known = this.lists.get(key) ?? new ListDouble(projectId);
    this.lists.set(key, known);
    return known;
  }

  thread(threadId: ThreadId): ThreadDouble {
    const known = this.threads.get(threadId) ?? new ThreadDouble(threadId);
    this.threads.set(threadId, known);
    return known;
  }

  activity(threadId: ThreadId, itemId: ActivityItem, view: ToolActivityView): void {
    this.activities.set(canonicalJson([threadId, itemId]), view);
  }

  git(status: GitStatus): void {
    for (const watcher of [...this.gitWatchers])
      if (canonicalJson(watcher.watch.target) === canonicalJson(status.target))
        watcher.listener(status);
  }

  gitRefused(target: GitWatch["target"], failure: Rejection): void {
    for (const watcher of [...this.gitWatchers])
      if (canonicalJson(watcher.watch.target) === canonicalJson(target))
        watcher.problem(
          v.parse(CommandReceiptSchema, { kind: "rejected", commandId: "double-git", failure }),
        );
  }

  notice(message: ControlMessage): void {
    for (const listener of [...this.noticeListeners]) listener(message);
  }

  liveFrame(frame: RoundLiveFrame): void {
    for (const listener of [...this.liveListeners]) listener(frame);
  }

  get watchers(): number {
    return this.gitWatchers.size;
  }

  get held(): {
    readonly notices: number;
    readonly frames: number;
    readonly watches: number;
    readonly state: number;
    readonly feeds: number;
  } {
    let feeds = 0;
    for (const thread of this.threads.values()) feeds += thread.opened - thread.closed;
    for (const list of this.lists.values()) feeds += list.opened - list.closed;
    return {
      notices: this.noticeListeners.size,
      frames: this.liveListeners.size,
      watches: this.gitWatchers.size,
      state: this.state.listening,
      feeds,
    };
  }

  private script(method: Scripted, reply: Script): void {
    this.scripts.set(method, [...(this.scripts.get(method) ?? []), reply]);
  }

  private reply(method: Scripted, payload: unknown): Promise<CommandReceipt> {
    if (this.state.get().session.phase !== "sendable")
      return Promise.reject(Error(`${method} sent while the double is not sendable`));
    const queue = this.scripts.get(method) ?? [];
    const fallback = this.fallback;
    const script =
      (queue.length > 1 ? queue.shift() : queue[0]) ??
      (fallback === null ? undefined : () => ({ failure: fallback }));
    if (script === undefined) return Promise.reject(Error(`No scripted answer for ${method}`));
    this.commands += 1;
    const commandId = `double-command-${this.commands}`;
    const outcome = script(payload);
    const receipt = v.parse(
      CommandReceiptSchema,
      outcome === "programError"
        ? { kind: "programError", commandId, code: "internalError" }
        : "result" in outcome
          ? { kind: "accepted", commandId, result: outcome.result }
          : { kind: "rejected", commandId, failure: outcome.failure },
    );
    if (method !== "todo.submitSecret") this.calls.push({ method, payload, receipt });
    return Promise.resolve(receipt);
  }

  readonly rpc = <M extends LinkMethod>(
    method: M,
    payload: LinkPayload<M>,
  ): Promise<CommandReceipt> => this.reply(method, payload);

  readonly openList = (projectId: ProjectId | null): ListFeed => this.list(projectId).feed();

  readonly openThread = (threadId: ThreadId): ThreadFeed => {
    const feed = this.thread(threadId).feed();
    return {
      ...feed,
      markRead: () => {
        const failure = this.fallback;
        return failure === null
          ? feed.markRead()
          : Promise.resolve(
              v.parse(CommandReceiptSchema, {
                kind: "rejected",
                commandId: "double-read-refused",
                failure,
              }),
            );
      },
    };
  };

  readonly readActivity = (threadId: ThreadId, itemId: ActivityItem): Promise<ToolActivityView> => {
    if (this.fallback !== null) return Promise.reject(Error("The double refuses every read"));
    const view = this.activities.get(canonicalJson([threadId, itemId]));
    return view === undefined
      ? Promise.reject(Error(`No scripted activity for ${itemId}`))
      : Promise.resolve(view);
  };

  readonly sendInput = async (threadId: ThreadId, content: InputContent): Promise<void> => {
    if (this.fallback !== null) throw Error("The double refuses every send");
    this.sent.push({ threadId, content });
    this.thread(threadId).queue(content);
  };

  readonly recoverInput = async (threadId: ThreadId, revision: string): Promise<InputContent> => {
    const thread = this.thread(threadId);
    const queue = thread.inputs.get();
    const found = queue.returned.find((draft) => draft.revision === revision);
    if (found === undefined) throw Error("Returned draft changed");
    thread.inputs.set({ ...queue, returned: queue.returned.filter((draft) => draft !== found) });
    return found.content;
  };

  readonly editQueued = (edit: QueueEdit): Promise<CommandReceipt> =>
    this.reply("input.editQueued", edit);

  readonly submitSecret = (
    target: SecretTarget,
    secret: string | null,
  ): Promise<CommandReceipt> => {
    this.secrets.push({ target, secret });
    return this.reply("todo.submitSecret", { target, secret });
  };

  readonly uploadAttachment = async (upload: AttachmentUpload): Promise<UploadedAttachment> => {
    this.uploads.push(upload);
    if (this.uploaded === null) throw Error("No scripted upload");
    return this.uploaded(upload);
  };

  readonly watchGit = (
    watch: GitWatch,
    listener: (status: GitStatus) => void,
    problem: (receipt: CommandReceipt) => void,
  ): (() => void) => {
    const watcher = { watch, listener, problem };
    this.gitWatchers.add(watcher);
    return () => {
      this.gitWatchers.delete(watcher);
    };
  };

  readonly notices = (listener: (message: ControlMessage) => void): (() => void) => {
    this.noticeListeners.add(listener);
    return () => {
      this.noticeListeners.delete(listener);
    };
  };

  readonly live = (listener: (frame: RoundLiveFrame) => void): (() => void) => {
    this.liveListeners.add(listener);
    return () => {
      this.liveListeners.delete(listener);
    };
  };

  readonly retry = (): void => {
    this.retries += 1;
  };

  readonly close = (): void => {
    this.closed = true;
  };
}

export function listThread(
  threadId: string,
  title: string,
  options: { readonly projectId?: string; readonly at?: number } = {},
): readonly unknown[] {
  const at = options.at ?? 1_000;
  return [
    { kind: "window.enter", key: { objectType: "thread", id: threadId } },
    {
      kind: "thread.summary",
      summary: {
        threadId,
        projectId: options.projectId ?? "project",
        parentThreadId: null,
        version: "1",
        title,
        createdAt: at,
        lastActivityAt: at,
        lifecycle: {
          archivedAt: null,
          state: {
            kind: "active",
            pinnedAt: null,
            pinPosition: null,
            manualPosition: null,
            snoozedUntil: null,
          },
        },
        openTodos: 0,
        activeRounds: 0,
      },
    },
    {
      kind: "attention.facts",
      facts: v.parse(AttentionFactsSchema, {
        ownerId: session.authorized.principal.id,
        environmentId,
        databaseGeneration: "db",
        through: "1",
        root: { threadId, readThrough: null, grouping: "ordinary", requests: [], rounds: [] },
        descendants: [],
      }),
    },
  ];
}

export function listCounts(active: number): unknown {
  return {
    kind: "list.counts",
    counts: { active, settled: 0, archived: 0, pinned: 0, snoozed: 0 },
  };
}

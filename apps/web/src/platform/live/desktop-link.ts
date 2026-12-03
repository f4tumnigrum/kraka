import {
  emptyThreadCache,
  installedList,
  type ListReading,
  type PendingInput,
  type SessionSnapshot,
  type ThreadCache,
  type ToolActivityView,
} from "@kraka/client-runtime";
import { type MessageKey, Refusal, type WorkBridge } from "@kraka/interface-core";
import {
  CommandReceiptSchema,
  DESKTOP_WORK_LIMITS,
  DesktopWorkPushSchema,
  DesktopWorkReplySchema,
  InputContentSchema,
  UploadedAttachmentSchema,
  type CommandReceipt,
  type ControlMessage,
  type DesktopWorkFailure,
  type DesktopWorkPush,
  type DesktopWorkRequest,
  type EarlierSettledPage,
  type GitStatus,
  type RoundLiveFrame,
  type SyncCursor,
} from "@kraka/protocol";
import * as v from "valibot";
import { Store } from "../../lib/store";
import type {
  EnvironmentLink,
  InputQueue,
  LinkMethod,
  LinkPayload,
  LinkStart,
  LinkState,
  ListFeed,
  PairingStep,
  ScopeState,
  ThreadFeed,
} from "./link";

type FeedPush = Extract<DesktopWorkPush, { kind: "feed.scope" | "feed.earlier" | "feed.inputs" }>;
type Change = Extract<DesktopWorkPush, { kind: "cache.delta" }>["changes"][number];
type Status = Extract<DesktopWorkPush, { kind: "feed.scope" }>["status"];
type StartPush = Extract<DesktopWorkPush, { kind: "state" }>["start"];

type ListRecord = {
  readonly kind: "list";
  readonly reading: Store<ListReading | null>;
  readonly scope: Store<ScopeState>;
  readonly earlier: Store<readonly EarlierSettledPage[]>;
  installed: SyncCursor | null;
  status: Status;
};

type ThreadRecord = {
  readonly kind: "thread";
  readonly scope: Store<ScopeState>;
  readonly inputs: Store<InputQueue>;
};

type FeedRecord = ListRecord | ThreadRecord;

type Watcher = {
  readonly listener: (status: GitStatus) => void;
  readonly problem: (receipt: CommandReceipt) => void;
};

const failures: Readonly<Record<DesktopWorkFailure, MessageKey>> = {
  offline: "local.client.offline",
  unpaired: "local.client.needs_pairing",
  unsupported: "err.proto.unavailable",
  expired: "err.generic.expired",
  interrupted: "local.client.connection_lost",
  refused: "err.generic.final",
  limit: "err.generic.retryable",
};

const opening: ScopeState = { phase: "opening", permissions: [], problem: null };
const refusedScope: ScopeState = { phase: "refused", permissions: [], problem: null };
const noInputs: InputQueue = { pending: [], returned: [] };
const orphanLimit = 64;
const FeedSchema = v.strictObject({ feed: v.string() });
const WatchSchema = v.strictObject({ watch: v.string() });
const UploadSchema = v.strictObject({ upload: v.string() });

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function patchCache(base: ThreadCache, changes: readonly Change[]): ThreadCache {
  const copied = new Set<object>();
  const root: Record<string, unknown> = { ...base };
  copied.add(root);
  for (const change of changes) {
    let node = root;
    for (const key of change.path.slice(0, -1)) {
      const child = Object.hasOwn(node, key) ? node[key] : undefined;
      let next: Record<string, unknown>;
      if (record(child) && copied.has(child)) next = child;
      else {
        next = record(child) ? { ...child } : {};
        copied.add(next);
        node[key] = next;
      }
      node = next;
    }
    const last = change.path.at(-1);
    if (last === undefined) continue;
    if (change.op === "set") node[last] = change.value;
    else delete node[last];
  }
  return root as unknown as ThreadCache;
}

function startOf(start: StartPush): LinkStart | null {
  if (start === null) return null;
  return start.phase === "starting"
    ? { phase: "starting", detail: null }
    : { phase: "failed", detail: start.detail === "" ? null : start.detail };
}

function once(run: () => void): () => void {
  let done = false;
  return () => {
    if (done) return;
    done = true;
    run();
  };
}

export function desktopLink(work: WorkBridge): EnvironmentLink {
  const state = new Store<LinkState>({
    session: { generation: 0, phase: "opening" },
    environment: null,
    local: true,
    permissions: [],
    project: null,
    reconnecting: false,
    pairing: null,
    start: null,
  });
  const cache = new Store<ThreadCache>(emptyThreadCache());
  const feeds = new Map<string, FeedRecord>();
  const orphans = new Map<string, FeedPush[]>();
  const watchers = new Map<string, Watcher>();
  const noticeListeners = new Set<(message: ControlMessage) => void>();
  const liveListeners = new Set<(frame: RoundLiveFrame) => void>();
  let revision = -1;
  let closed = false;

  const refusal = (failure: DesktopWorkFailure) => new Refusal(failures[failure]);

  async function ask(request: DesktopWorkRequest, bytes?: Uint8Array): Promise<unknown> {
    if (closed) throw refusal("offline");
    let raw: unknown;
    try {
      raw = await (bytes === undefined ? work.request(request) : work.request(request, bytes));
    } catch {
      throw refusal("interrupted");
    }
    const reply = v.safeParse(DesktopWorkReplySchema, raw);
    if (!reply.success) throw refusal("interrupted");
    if (reply.output.kind === "failed") throw refusal(reply.output.failure);
    return reply.output.value;
  }

  async function answer<T extends v.GenericSchema>(
    schema: T,
    request: DesktopWorkRequest,
  ): Promise<v.InferOutput<T>> {
    const parsed = v.safeParse(schema, await ask(request));
    if (!parsed.success) throw refusal("interrupted");
    return parsed.output;
  }

  function readList(list: ListRecord) {
    list.reading.set(
      list.installed
        ? installedList(cache.get(), { installed: list.installed, status: list.status })
        : null,
    );
  }

  function readLists() {
    for (const feed of feeds.values()) if (feed.kind === "list") readList(feed);
  }

  function applyFeed(feed: FeedRecord, push: FeedPush) {
    switch (push.kind) {
      case "feed.scope":
        feed.scope.set(push.scope);
        if (feed.kind === "list") {
          feed.installed = push.installed;
          feed.status = push.status;
          readList(feed);
        }
        return;
      case "feed.earlier":
        if (feed.kind === "list") feed.earlier.set(push.pages);
        return;
      case "feed.inputs":
        if (feed.kind === "thread")
          feed.inputs.set({ pending: push.pending as PendingInput[], returned: push.returned });
        return;
    }
  }

  function orphan(push: FeedPush) {
    const kept = (orphans.get(push.feed) ?? []).filter((each) => each.kind !== push.kind);
    orphans.delete(push.feed);
    orphans.set(push.feed, [...kept, push]);
    for (const key of orphans.keys()) {
      if (orphans.size <= orphanLimit) break;
      orphans.delete(key);
    }
  }

  function adopt(handle: string, feed: FeedRecord) {
    feeds.set(handle, feed);
    for (const push of orphans.get(handle) ?? []) applyFeed(feed, push);
    orphans.delete(handle);
  }

  function resync() {
    revision = -1;
    void ask({ kind: "attach" }).catch(() => undefined);
  }

  function receive(push: DesktopWorkPush) {
    switch (push.kind) {
      case "state":
        state.set({
          session: push.session as SessionSnapshot,
          environment: push.environment,
          local: push.local,
          permissions: push.permissions,
          project: push.project,
          reconnecting: push.reconnecting,
          pairing: null,
          start: startOf(push.start),
        });
        return;
      case "cache.reset":
        revision = push.revision;
        cache.set(push.cache as ThreadCache);
        readLists();
        return;
      case "cache.delta":
        if (revision < 0) return;
        if (push.revision !== revision + 1) return resync();
        revision = push.revision;
        cache.set(patchCache(cache.get(), push.changes));
        readLists();
        return;
      case "feed.scope":
      case "feed.earlier":
      case "feed.inputs": {
        const feed = feeds.get(push.feed);
        if (feed) applyFeed(feed, push);
        else orphan(push);
        return;
      }
      case "notice":
        for (const listener of [...noticeListeners]) listener(push.message);
        return;
      case "live":
        for (const listener of [...liveListeners]) listener(push.frame);
        return;
      case "git.status":
        watchers.get(push.watch)?.listener(push.status);
        return;
      case "git.problem":
        watchers.get(push.watch)?.problem(push.receipt);
        return;
    }
  }

  const stopPush = work.onPush((raw) => {
    if (closed) return;
    const parsed = v.safeParse(DesktopWorkPushSchema, raw);
    if (parsed.success) receive(parsed.output);
  });
  void ask({ kind: "attach" }).catch(() => undefined);

  function openFeed(request: DesktopWorkRequest, feed: FeedRecord) {
    let handle: string | null = null;
    let gone = false;
    const opened = answer(FeedSchema, request).then(
      ({ feed: issued }) => {
        if (gone || closed) {
          void ask({ kind: "feed.close", feed: issued }).catch(() => undefined);
          return null;
        }
        handle = issued;
        adopt(issued, feed);
        return issued;
      },
      (error: unknown) => {
        feed.scope.set(refusedScope);
        throw error;
      },
    );
    opened.catch(() => undefined);
    return {
      handle: async (): Promise<string> => {
        const issued = await opened;
        if (issued === null) throw refusal("offline");
        return issued;
      },
      close: once(() => {
        gone = true;
        if (handle === null) return;
        feeds.delete(handle);
        void ask({ kind: "feed.close", feed: handle }).catch(() => undefined);
      }),
    };
  }

  async function upload(
    attachment: Parameters<EnvironmentLink["uploadAttachment"]>[0],
  ): ReturnType<EnvironmentLink["uploadAttachment"]> {
    const { bytes } = attachment;
    if (bytes.byteLength > DESKTOP_WORK_LIMITS.uploadBytes) throw refusal("limit");
    const { upload: handle } = await answer(UploadSchema, {
      kind: "upload.begin",
      attachmentId: attachment.attachmentId,
      target: attachment.target,
      mediaType: attachment.mediaType,
      byteLength: bytes.byteLength,
    });
    try {
      for (let offset = 0; offset < bytes.byteLength; offset += DESKTOP_WORK_LIMITS.chunkBytes) {
        const chunk = bytes.slice(offset, offset + DESKTOP_WORK_LIMITS.chunkBytes);
        await ask({ kind: "upload.chunk", upload: handle, byteLength: chunk.byteLength }, chunk);
      }
    } catch (error) {
      void ask({ kind: "upload.cancel", upload: handle }).catch(() => undefined);
      throw error;
    }
    return answer(UploadedAttachmentSchema, { kind: "upload.finish", upload: handle });
  }

  return {
    state,
    pairing: {
      step: new Store<PairingStep | null>(null),
      offer: () => false,
      proceed: async () => undefined,
      cancel: () => undefined,
      restart: async () => undefined,
    },
    rpc: <M extends LinkMethod>(method: M, payload: LinkPayload<M>) =>
      answer(CommandReceiptSchema, { kind: "rpc", method, payload }),
    openList: (projectId): ListFeed => {
      const feed: ListRecord = {
        kind: "list",
        reading: new Store<ListReading | null>(null),
        scope: new Store(opening),
        earlier: new Store<readonly EarlierSettledPage[]>([]),
        installed: null,
        status: "cached",
      };
      const opened = openFeed({ kind: "list.open", projectId }, feed);
      return {
        reading: feed.reading,
        scope: feed.scope,
        earlier: feed.earlier,
        readEarlier: async () =>
          answer(v.boolean(), { kind: "list.earlier", feed: await opened.handle() }),
        close: opened.close,
      };
    },
    openThread: (threadId): ThreadFeed => {
      const feed: ThreadRecord = {
        kind: "thread",
        scope: new Store(opening),
        inputs: new Store(noInputs),
      };
      const opened = openFeed({ kind: "thread.open", threadId }, feed);
      return {
        cache,
        scope: feed.scope,
        inputs: feed.inputs,
        older: async () =>
          answer(v.boolean(), { kind: "thread.older", feed: await opened.handle() }),
        markRead: async () =>
          answer(CommandReceiptSchema, { kind: "thread.markRead", feed: await opened.handle() }),
        close: opened.close,
      };
    },
    readActivity: async (threadId, itemId) => {
      const view = await ask({ kind: "activity.read", threadId, itemId });
      if (!record(view)) throw refusal("interrupted");
      return view as unknown as ToolActivityView;
    },
    sendInput: async (threadId, content) => {
      await ask({ kind: "input.send", threadId, content });
    },
    recoverInput: (threadId, revision) =>
      answer(InputContentSchema, { kind: "input.recover", threadId, revision }),
    editQueued: (edit) => answer(CommandReceiptSchema, { kind: "queue.edit", edit }),
    submitSecret: (target, secret) =>
      answer(CommandReceiptSchema, { kind: "secret.submit", target, secret }),
    uploadAttachment: upload,
    watchGit: (watch, listener, problem) => {
      let handle: string | null = null;
      let gone = false;
      void answer(WatchSchema, { kind: "git.watch", watch }).then(
        ({ watch: issued }) => {
          if (gone || closed) {
            void ask({ kind: "git.unwatch", watch: issued }).catch(() => undefined);
            return;
          }
          handle = issued;
          watchers.set(issued, { listener, problem });
        },
        () => undefined,
      );
      return once(() => {
        gone = true;
        if (handle === null) return;
        watchers.delete(handle);
        void ask({ kind: "git.unwatch", watch: handle }).catch(() => undefined);
      });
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
    retry: () => {
      void ask({ kind: "retry" }).catch(() => undefined);
    },
    close: () => {
      if (closed) return;
      void ask({ kind: "detach" }).catch(() => undefined);
      closed = true;
      stopPush();
      feeds.clear();
      orphans.clear();
      watchers.clear();
      noticeListeners.clear();
      liveListeners.clear();
    },
  };
}

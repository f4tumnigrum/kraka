import * as v from "valibot";
import {
  CHILD_CONTROL_MINOR,
  LINK_FACTS_MINOR,
  USAGE_CONTEXT_MINOR,
  listShapeVersion,
  objectChangeForProtocol,
  sendsObjectChange,
  summaryForShape,
  binarySource,
  CommandIdSchema,
  type AuthorizationTarget,
  listWireChange,
  ContentTransferIdSchema,
  SyncPassIdSchema,
  SubscriptionIdSchema,
  TRANSPORT_LIMITS,
  wireBytes,
  sameHead,
  type CommandReceipt,
  type FlowPeer,
  type HistoryPage,
  type PrincipalId,
  type TodoRequest,
  type ProjectId,
  type PermissionItem,
  type SignedRequest,
  type SubscriptionId,
  type SubscriptionPage,
  type ThreadId,
  type PullFrame,
  type ToolActivityDetailFrame,
  type TimelineItemId,
} from "@kraka/protocol";
import {
  childChanges,
  contextChanges,
  delegatedLineage,
  delegatedOrigin,
  readActivity,
  readThread,
  readManaged,
  managedView,
  sessionChanges,
  planThreadPass,
  planListPass,
  currentAttentionFacts,
  earlierSettledPage,
  type ListOpen,
  type EnvironmentStore,
  type AuthorizedScope,
  type StoredToolActivityVersion,
  type ToolActivityActor,
  type ThreadOpen,
} from "@kraka/environment";
import type { LiveContent } from "./live-content";
import { SubscriptionWriter } from "./subscription-writer";

type Plan = Extract<ReturnType<typeof planThreadPass>, { kind: "pass" }>;
type Sub = {
  open: ThreadOpen | ListOpen;
  writer: SubscriptionWriter;
  off: () => void;
  dirty: boolean;
  installed: import("@kraka/protocol").SyncCursor | null;
  flight: { plan: Plan; id: SubscriptionPage["passId"]; count: number } | null;
};
type ActivitySub = {
  threadId: ThreadId;
  sourceThreadId: ThreadId;
  itemId: TimelineItemId;
  subscriptionId: SubscriptionId;
  streamId: number;
  visibility: string;
  off: () => void;
};
type Access = {
  principal: PrincipalId;
  canList: (id: ProjectId | null) => boolean;
  canAnswer: (todo: TodoRequest) => boolean;
  visibility: () => string;
  permissions?: (thread: ThreadId) => PermissionItem[];
  canRead: (thread: ThreadId) => boolean;
  timelineItems: boolean;
  directoryDiff?: boolean;
  protocolMinor: number;
};
export class ThreadSubscriptions {
  private subs = new Map<SubscriptionId, Sub>();
  private activities = new Map<SubscriptionId, ActivitySub>();
  private histories = new Map<number, HistoryPage>();
  constructor(
    private peer: FlowPeer,
    private wake: () => void,
    private store: EnvironmentStore,
    private access: Access,
    private inspectPage?: (page: SubscriptionPage) => SubscriptionPage,
    private live?: LiveContent,
  ) {}
  has(id: SubscriptionId) {
    return this.subs.has(id) || this.activities.has(id);
  }
  private scope(threadId: ThreadId): AuthorizedScope {
    const permissions = new Map<ThreadId, boolean>();
    return {
      threadId,
      environmentId: this.store.writer.environmentId,
      canRead: (id) => {
        const old = permissions.get(id);
        if (old !== undefined) return old;
        const granted = this.access.canRead(id);
        permissions.set(id, granted);
        return granted;
      },
      timelineItems: this.access.timelineItems,
      directoryDiff: this.access.directoryDiff ?? false,
      protocolMinor: this.access.protocolMinor,
    };
  }
  private allowed(open: Sub["open"]) {
    return "threadId" in open
      ? this.access.canRead(open.threadId)
      : this.access.canList(open.projectId);
  }
  private list(projectId: ProjectId | null) {
    return this.store.sync.readList(
      { kind: "list", projectId },
      this.access.visibility(),
      this.access.principal,
      this.access.canRead,
      this.access.canAnswer,
      listShapeVersion(this.access.protocolMinor),
    );
  }
  attentionFacts(threadId: ThreadId) {
    const thread = readThread(this.store.db, threadId);
    if (!thread || !this.access.canRead(threadId)) return null;
    return currentAttentionFacts(this.list(thread.projectId), this.access.principal, threadId);
  }
  recheckAccess() {
    const visibility = this.access.visibility();
    for (const s of this.subs.values()) {
      if (!this.allowed(s.open)) {
        this.peer.send.withdraw(s.writer.id);
        this.end(s, "authorizationRevoked");
        continue;
      }
      const head = s.flight?.plan.through ?? s.open.after;
      if (head && head.visibilityGeneration !== visibility) {
        this.peer.send.withdraw(s.writer.id);
        this.peer.control({
          kind: "subscription.reset",
          subscriptionId: s.open.subscriptionId,
          reason: "authorizationChanged",
        });
        this.end(s, "clientClosed");
      }
    }
    for (const [id, page] of this.histories)
      if (
        page.verifiedAt.visibilityGeneration !== visibility ||
        !this.access.canRead(page.threadId)
      ) {
        this.peer.send.withdraw(id);
        this.peer.send.end(id, "authorizationRevoked");
        this.histories.delete(id);
      }
    for (const activity of this.activities.values())
      if (
        !this.access.canRead(activity.threadId) ||
        !this.access.canRead(activity.sourceThreadId) ||
        activity.visibility !== visibility
      )
        this.endActivity(activity, "authorizationRevoked");
  }
  private activityActor(): ToolActivityActor {
    return {
      environmentId: this.store.writer.environmentId,
      visibility: this.access.visibility(),
      timelineItems: this.access.timelineItems,
      protocolMinor: this.access.protocolMinor,
      allows: (threadId) => this.access.canRead(threadId),
    };
  }
  private endActivity(activity: ActivitySub, reason: "clientClosed" | "authorizationRevoked") {
    this.peer.send.withdraw(activity.streamId);
    this.peer.send.end(activity.streamId, reason);
    this.wake();
  }
  private openActivity(
    request: Extract<SignedRequest, { method: "tool.readActivity" }>,
  ): CommandReceipt {
    const { subscriptionId, streamId, threadId, itemId } = request.payload;
    const commandId = request.commandId;
    const denied = (kind: "invalidState" | "notFound"): CommandReceipt => ({
      kind: "rejected",
      commandId,
      failure: { kind },
    });
    let terminal = false;
    let sub: ActivitySub | null = null;
    let pull: PullFrame = () => null;
    const id = this.peer.send.open(
      subscriptionId,
      (offset, room) => pull(offset, room),
      () => {
        if (terminal) this.peer.send.finishAfterConsumption(streamId);
      },
      () => {
        sub?.off();
        if (sub) this.activities.delete(subscriptionId);
      },
    );
    const reject = (receipt: CommandReceipt) => {
      this.peer.send.finish(id);
      return receipt;
    };
    if (id !== streamId || this.activities.has(subscriptionId) || this.subs.has(subscriptionId))
      return reject(denied("invalidState"));
    const actor = this.activityActor();
    const read = readActivity({ actor, journal: this.store.sync, ...request.payload });
    if (read.kind === "notFound") return reject(denied("notFound"));
    if (read.kind === "unsupported")
      return reject({ kind: "accepted", commandId, result: { kind: "activityUnsupported" } });
    if (read.kind === "expired")
      return reject({
        kind: "accepted",
        commandId,
        result: { kind: "activityVersionExpired", replacement: read.replacement },
      });
    const source = read.current.threadId;
    sub = {
      threadId,
      sourceThreadId: source,
      itemId,
      subscriptionId,
      streamId,
      visibility: actor.visibility,
      off: () => {},
    };
    this.activities.set(subscriptionId, sub);
    let stored: StoredToolActivityVersion | null = read.version;
    let last = read.version.item.version,
      dirty = false;
    let header: ToolActivityDetailFrame | null = null,
      chunk: PullFrame | null = null;
    let recheck = false;
    const off = this.store.sync.subscribe(() => {
      recheck = true;
      dirty = true;
      this.wake();
    });
    sub.off = off;
    pull = (offset, capacity) => {
      if (recheck) {
        recheck = false;
        if (
          !this.access.canRead(threadId) ||
          (source !== threadId &&
            readActivity({
              actor: this.activityActor(),
              journal: this.store.sync,
              ...request.payload,
              expectedVersion: null,
            }).kind !== "ready")
        ) {
          if (sub) this.endActivity(sub, "authorizationRevoked");
          return null;
        }
      }
      if (terminal) return null;
      if (!stored) {
        if (!dirty) return null;
        const version = this.store.sync.activityTransfer(
          source,
          itemId,
          String(BigInt(last) + 1n),
          this.access.protocolMinor,
        );
        if (!version) {
          dirty = false;
          return null;
        }
        stored = version;
        last = version.item.version;
      }
      if (!header) {
        const message: ToolActivityDetailFrame = {
          kind: "tool.activity.detail",
          subscriptionId,
          reference: stored.reference,
          transferId: v.parse(ContentTransferIdSchema, crypto.randomUUID()),
        };
        const frame = {
          lane: "data" as const,
          epoch: this.peer.epoch,
          streamId,
          offsetBytes: offset,
          message,
        };
        if (wireBytes(JSON.stringify(frame), this.peer.port.utf8) > capacity) return null;
        header = message;
        return frame;
      }
      if (!chunk) {
        const { reference, item, read } = stored;
        chunk = binarySource({
          epoch: this.peer.epoch,
          streamId,
          transferId: header.transferId,
          length: reference.byteLength,
          utf8: this.peer.port.utf8,
          read: (start, n) => {
            if (start + n === reference.byteLength) {
              stored = null;
              chunk = null;
              header = null;
              terminal = item.phase === "ended";
              dirty = true;
            }
            return read(start, n);
          },
        });
      }
      return chunk(offset, capacity);
    };
    this.wake();
    return {
      kind: "accepted",
      commandId,
      result: { kind: "activityReadStarted", subscriptionId, streamId },
    };
  }
  private end(s: Sub, reason: "clientClosed" | "authorizationRevoked" | "backlogExceeded") {
    s.off();
    this.subs.delete(s.open.subscriptionId);
    this.peer.send.end(s.writer.id, reason);
    this.wake();
  }
  private advance(s: Sub) {
    if (!this.allowed(s.open)) {
      this.end(s, "authorizationRevoked");
      return;
    }
    if (s.flight || !s.dirty) return;
    s.dirty = false;
    const open = s.open;
    if (
      "windowShapeVersion" in open &&
      open.windowShapeVersion !== listShapeVersion(this.access.protocolMinor)
    ) {
      this.peer.control({
        kind: "subscription.reset",
        subscriptionId: open.subscriptionId,
        reason: "shapeChanged",
      });
      this.end(s, "clientClosed");
      return;
    }
    const plan =
      "threadId" in open
        ? this.threadPlan(open)
        : planListPass({
            actor: this.access.principal,
            scope: { kind: "list", projectId: open.projectId },
            knownThreads: open.knownThreads,
            base: open.after,
            readView: this.list(open.projectId),
            recheckTodos: open.recheckTodos,
          });
    if (plan.kind === "reset") {
      this.peer.control({
        kind: "subscription.reset",
        subscriptionId: s.open.subscriptionId,
        reason: plan.reason,
      });
      this.end(s, "clientClosed");
      return;
    }
    if (plan.kind !== "pass") {
      this.end(s, "authorizationRevoked");
      return;
    }
    const id = v.parse(SyncPassIdSchema, crypto.randomUUID());
    const parts: SubscriptionPage["changes"][] = [];
    let part: SubscriptionPage["changes"] = [],
      bytes = 0;
    for (const planned of plan.changes) {
      if (!sendsObjectChange(planned, this.access.protocolMinor)) continue;
      const change = objectChangeForProtocol(planned, this.access.protocolMinor);
      const n = Buffer.byteLength(
        JSON.stringify(
          plan.through.scope.kind === "list" && plan.through.shapeVersion >= 2
            ? listWireChange(change)
            : change,
        ),
      );
      if (part.length && bytes + n > 16384) {
        parts.push(part);
        part = [];
        bytes = 0;
      }
      part.push(change);
      bytes += n;
    }
    if (part.length) parts.push(part);
    if (parts.length > 65536) {
      this.end(s, "backlogExceeded");
      return;
    }
    const subscriptionId = s.open.subscriptionId;
    const begin = {
      kind: "subscription.begin" as const,
      subscriptionId,
      passId: id,
      base: plan.base,
      through: plan.through,
      mode: plan.mode,
    };
    s.flight = { plan, id, count: parts.length };
    if (
      !s.writer.offer({
        begin,
        pages: parts.map((changes, pageNumber) => {
          const page: SubscriptionPage = {
            kind: "subscription.page",
            subscriptionId,
            passId: id,
            through: plan.through,
            pageNumber,
            pageCount: parts.length,
            changes,
          };
          return this.inspectPage?.(page) ?? page;
        }),
      })
    )
      this.end(s, "backlogExceeded");
  }
  private threadPlan(open: ThreadOpen) {
    const scope = this.scope(open.threadId);
    const plan = planThreadPass({
      ...open,
      authorizedScope: scope,
      readView: this.store.sync.read(scope, this.access.visibility()),
    });
    if (plan.kind === "pass") {
      const after = open.after?.through ?? "0";
      const rows = this.store.db
        .query<{ id: string }, [string, string, string]>(
          "SELECT id FROM rollback_operations WHERE thread=? AND CAST(changed AS INTEGER)>CAST(? AS INTEGER) AND CAST(changed AS INTEGER)<=CAST(? AS INTEGER) ORDER BY CAST(changed AS INTEGER)",
        )
        .all(open.threadId, after, plan.through.through);
      for (const row of rows) {
        const op = this.store.services.rollbacks.read(v.parse(CommandIdSchema, row.id));
        if (!op || ("directoryId" in op.progress.target && !scope.directoryDiff)) continue;
        const actor = {
          id: this.access.principal,
          allows: (_p: PermissionItem, t: AuthorizationTarget) =>
            t.kind === "project"
              ? this.access.canList(t.projectId)
              : t.kind === "thread" && scope.canRead(t.threadId),
        };
        plan.changes.push({
          kind: "checkpoint.rollbackProgress",
          progress: this.store.services.rollbacks.project(actor, op),
        });
      }
      for (const operation of this.store.services.publications.changedFor(
        open.threadId,
        after,
        plan.through.through,
        this.access.principal,
      ))
        plan.changes.push({ kind: "forge.progress", operation });
      const worktreeId = readThread(this.store.db, open.threadId)?.worktreeId;
      const newer =
        worktreeId &&
        (!open.after ||
          this.store.db
            .query<{ changed: string }, [string, string, string]>(
              "SELECT changed FROM worktree_changes WHERE worktree=? AND CAST(changed AS INTEGER)>CAST(? AS INTEGER) AND CAST(changed AS INTEGER)<=CAST(? AS INTEGER)",
            )
            .get(worktreeId, after, plan.through.through));
      const managed = worktreeId && newer ? readManaged(this.store.db, worktreeId) : null;
      if (managed) plan.changes.push({ kind: "worktree.state", view: managedView(managed) });
      if (this.access.protocolMinor >= CHILD_CONTROL_MINOR) {
        for (const [index, change] of plan.changes.entries())
          if (change.kind === "object.replace" && change.object.objectType === "thread")
            plan.changes[index] = {
              kind: change.kind,
              object: {
                objectType: "thread",
                value: delegatedOrigin(this.store, change.object.value),
              },
            };
        plan.changes.push(
          ...childChanges({
            store: this.store,
            threadId: open.threadId,
            after: open.after?.through ?? null,
            canRead: scope.canRead,
            canAnswer: this.access.canAnswer,
          }),
        );
      }
      if (this.access.protocolMinor >= USAGE_CONTEXT_MINOR)
        plan.changes.push(
          ...contextChanges(
            this.store,
            open.threadId,
            open.after?.through ?? null,
            plan.through.through,
          ),
        );
      if (this.access.protocolMinor >= LINK_FACTS_MINOR)
        plan.changes.push(
          ...sessionChanges(
            this.store,
            open.threadId,
            open.after?.through ?? null,
            plan.through.through,
          ),
        );
    }
    return plan;
  }
  handle(req: SignedRequest): CommandReceipt | null {
    const commandId = req.commandId;
    const accepted = (
      result: Extract<CommandReceipt, { kind: "accepted" }>["result"],
    ): CommandReceipt => ({ kind: "accepted", commandId, result });
    const rejected = (kind: "invalidState" | "notFound" | "cursorExpired"): CommandReceipt => ({
      kind: "rejected",
      commandId,
      failure: { kind },
    });
    switch (req.method) {
      case "thread.markRead": {
        const { subscriptionId, threadId, cursor } = req.payload;
        const sub = this.subs.get(subscriptionId);
        if (
          !sub ||
          !("threadId" in sub.open) ||
          sub.open.threadId !== threadId ||
          !this.access.canRead(threadId)
        )
          return rejected("notFound");
        if (
          !sub.installed ||
          !sameHead(sub.installed, cursor) ||
          cursor.visibilityGeneration !== this.access.visibility()
        )
          return rejected("invalidState");
        this.store.sync.markRead(this.access.principal, threadId, cursor.through);
        return accepted({ kind: "actionAccepted" });
      }
      case "thread.readEarlierSettled": {
        const { target, after } = req.payload;
        if (target.kind === "environment" && target.environmentId !== req.environmentId)
          return rejected("invalidState");
        const project = target.kind === "project" ? target.projectId : null;
        if (!this.access.canList(project)) return rejected("notFound");
        const page = earlierSettledPage(this.list(project), after);
        return page ? accepted({ kind: "earlierSettled", page }) : rejected("cursorExpired");
      }
      case "thread.readPage": {
        const { query, continuation } = req.payload;
        const projectId = query.kind === "related" ? null : query.projectId;
        if (
          (query.kind === "related" && !this.access.canRead(query.threadId)) ||
          (query.kind !== "related" && !this.access.canList(projectId))
        )
          return rejected("notFound");
        const result = this.store.sync.readThreadPage({
          actor: this.access.principal,
          query,
          continuation,
          visibility: this.access.visibility(),
          canRead: this.access.canRead,
          canAnswer: this.access.canAnswer,
        });
        switch (result.kind) {
          case "notFound":
            return rejected("notFound");
          case "cursorExpired":
            return rejected("cursorExpired");
          case "page": {
            const shape = listShapeVersion(this.access.protocolMinor);
            const origins = this.access.protocolMinor >= CHILD_CONTROL_MINOR;
            const rows = result.page.rows.map((row) => ({
              ...row,
              lineage:
                origins && row.lineage
                  ? delegatedLineage(this.store, row.summary.threadId, row.lineage)
                  : row.lineage,
              summary: summaryForShape(row.summary, shape),
            }));
            return accepted({ kind: "threadPage", page: { ...result.page, rows } });
          }
        }
        return rejected("invalidState");
      }
      case "subscription.openList":
      case "subscription.openThread": {
        const open = req.payload;
        if (
          open.after?.environmentId !== undefined &&
          open.after.environmentId !== req.environmentId
        )
          return rejected("invalidState");
        if (this.has(open.subscriptionId) || !this.allowed(open)) return rejected("notFound");
        const writer = new SubscriptionWriter(this.peer, open.subscriptionId, this.wake);
        if (writer.id !== open.streamId) {
          writer.end("clientClosed");
          return rejected("invalidState");
        }
        const s: Sub = { open, writer, off: () => {}, dirty: true, installed: null, flight: null };
        this.subs.set(open.subscriptionId, s);
        const unfollow = this.store.sync.subscribe(() => {
          s.dirty = true;
          if (!s.flight)
            queueMicrotask(
              this.peer.contained(() => {
                if (this.subs.get(open.subscriptionId) === s) this.advance(s);
              }),
            );
        });
        const unhear =
          "threadId" in open
            ? this.live?.subscribe(
                open.threadId,
                this.peer.contained((delta: Parameters<typeof writer.offerLive>[0]) =>
                  writer.offerLive(delta),
                ),
              )
            : undefined;
        const unmeter =
          "threadId" in open && this.access.protocolMinor >= USAGE_CONTEXT_MINOR
            ? this.store.services.accountUsage.onUsage(
                this.peer.contained((threadId: ThreadId, version: number) => {
                  if (
                    threadId !== open.threadId ||
                    this.subs.get(open.subscriptionId) !== s ||
                    !this.access.canRead(threadId)
                  )
                    return;
                  this.peer.notify(
                    { kind: "thread.usageChanged", threadId, version },
                    `thread.usageChanged:${threadId}`,
                  );
                  this.wake();
                }),
              )
            : undefined;
        s.off = () => {
          unfollow();
          unhear?.();
          unmeter?.();
        };
        queueMicrotask(
          this.peer.contained(() => {
            if (this.subs.get(open.subscriptionId) === s) this.advance(s);
          }),
        );
        return accepted({
          kind: "subscriptionOpened",
          ...("threadId" in open && this.access.permissions
            ? { permissions: this.access.permissions(open.threadId) }
            : {}),
          subscriptionId: open.subscriptionId,
          streamId: writer.id,
        });
      }
      case "subscription.close":
      case "subscription.gap":
      case "subscription.pageSaved":
      case "subscription.installed": {
        const detail = this.activities.get(req.payload.subscriptionId);
        if (detail && req.method === "subscription.close") {
          this.endActivity(detail, "clientClosed");
          return accepted({ kind: "actionAccepted" });
        }
        const sub = this.subs.get(req.payload.subscriptionId);
        if (!sub) return rejected("notFound");
        if (!this.allowed(sub.open)) {
          this.end(sub, "authorizationRevoked");
          return rejected("notFound");
        }
        if (req.method === "subscription.gap" || req.method === "subscription.close") {
          this.end(sub, "clientClosed");
          return accepted({ kind: "actionAccepted" });
        }
        const flight = sub.flight;
        if (!flight || flight.id !== req.payload.passId) return rejected("invalidState");
        if (req.method === "subscription.installed") {
          if (!sameHead(req.payload.cursor, flight.plan.through)) return rejected("invalidState");
          sub.installed = flight.plan.through;
          sub.open =
            "knownThreads" in sub.open
              ? {
                  ...sub.open,
                  after: flight.plan.through,
                  recheckTodos: [],
                  knownThreads: flight.plan.members.flatMap(({ key, version }) =>
                    key.objectType === "thread" ? [{ threadId: key.id, version }] : [],
                  ),
                }
              : {
                  ...sub.open,
                  after: flight.plan.through,
                  knownWindow: flight.plan.members,
                  recheckTodos: [],
                };
          sub.flight = null;
          if (sub.dirty)
            queueMicrotask(() => {
              if (this.subs.get(sub.open.subscriptionId) === sub) this.advance(sub);
            });
        } else if (req.payload.pageNumber >= flight.count) return rejected("invalidState");
        return accepted({ kind: "actionAccepted" });
      }
      case "thread.readHistory": {
        const { threadId, anchor, streamId } = req.payload;
        const scope = this.scope(threadId),
          visibility = this.access.visibility();
        const page = this.store.sync.history(scope, visibility, this.access.principal, anchor);
        if (!page) return rejected("notFound");
        const data = this.peer.port.utf8.encode(JSON.stringify(page));
        const transferId = v.parse(ContentTransferIdSchema, crypto.randomUUID());
        let declared = false,
          finished = false;
        const chunk = binarySource({
          epoch: this.peer.epoch,
          streamId,
          transferId,
          length: data.length,
          utf8: this.peer.port.utf8,
          read: (off, n) => data.subarray(off, off + n),
        });
        const id = this.peer.send.open(
          v.parse(SubscriptionIdSchema, page.anchor),
          (offset, capacity) => {
            if (finished) return null;
            if (
              visibility !== this.access.visibility() ||
              !scope.canRead(threadId) ||
              page.rows.some((row) => "threadId" in row.value && !scope.canRead(row.value.threadId))
            ) {
              this.peer.send.end(streamId, "authorizationRevoked");
              return null;
            }
            const frame = {
              lane: "data" as const,
              epoch: this.peer.epoch,
              streamId,
              offsetBytes: offset,
              message: page,
            };
            const n = wireBytes(JSON.stringify(frame), this.peer.port.utf8);
            if (n <= TRANSPORT_LIMITS.maxDataChunkBytes) {
              if (n > capacity) return null;
              finished = true;
              return frame;
            }
            if (!declared) {
              declared = true;
              this.peer.control({
                kind: "transport.content",
                transferId,
                streamId,
                byteLength: data.length,
                encoding: "utf8Json",
              });
              this.wake();
              return null;
            }
            return chunk(offset, capacity);
          },
        );
        if (id !== streamId) {
          this.peer.send.end(id, "clientClosed");
          return rejected("invalidState");
        }
        this.histories.set(id, page);
        this.wake();
        return accepted({ kind: "historyReadStarted", streamId });
      }
      case "tool.readActivity":
        return this.openActivity(req);
      case "history.pageSaved": {
        for (const [id, page] of this.histories)
          if (
            page.anchor === req.payload.anchor &&
            page.threadId === req.payload.threadId &&
            req.payload.pageNumber === 0
          ) {
            this.histories.delete(id);
            this.peer.send.finish(id);
            return accepted({ kind: "actionAccepted" });
          }
        return rejected("notFound");
      }
      default:
        return null;
    }
  }
  close() {
    for (const s of this.subs.values()) s.off();
    this.subs.clear();
    for (const activity of this.activities.values()) activity.off();
    this.activities.clear();
    this.histories.clear();
  }
}

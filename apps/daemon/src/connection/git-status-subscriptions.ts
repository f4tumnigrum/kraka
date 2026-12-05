import {
  GIT_STATUS_WATCH_LIMIT,
  gitStatusForProtocol,
  LINK_FACTS_MINOR,
  workspaceAuthorizationTarget,
  type CommandId,
  type GitStatusChanged,
  type CommandReceipt,
  type FlowPeer,
  type SignedRequest,
  type SubscriptionId,
  type WorkspaceTargetSchema,
} from "@kraka/protocol";
import {
  type GitStatusCache,
  resolveWorkspaceTarget,
  readAuthorizedGitStatus,
  type EnvironmentStore,
} from "@kraka/environment";
import type * as v from "valibot";
import { GitStatusStream } from "./git-status-stream";

type WorkspaceTarget = v.InferOutput<typeof WorkspaceTargetSchema>;
type StatusSubscription = {
  target: WorkspaceTarget;
  granularity: "branch" | "detailed";
  stream: GitStatusStream;
  releaseCache: () => void;
  lastSequence: number;
  minor: number;
};
type StatusWatch = {
  target: WorkspaceTarget;
  granularity: "branch" | "detailed";
  releaseCache: () => void;
  lastSequence: number;
};

export class GitStatusSubscriptions {
  private readonly subscriptions = new Map<SubscriptionId, StatusSubscription>();
  private readonly watches = new Map<string, StatusWatch>();
  private readonly unlisten: () => void;
  private readonly timer: ReturnType<typeof setInterval>;
  private closed = false;

  constructor(
    private readonly peer: FlowPeer,
    private readonly wake: () => void,
    private readonly store: EnvironmentStore,
    private readonly environmentId: string,
    private readonly canRead: (target: WorkspaceTarget) => boolean,
    private readonly cache: GitStatusCache,
    private readonly threadSubscriptionExists: (id: SubscriptionId) => boolean,
  ) {
    this.unlisten = this.cache.onCheckoutChange(
      peer.contained((path: string) => {
        for (const [id, subscription] of this.subscriptions)
          if (resolveWorkspaceTarget(this.store, subscription.target)?.directory === path)
            this.refreshOne(id);
        for (const [key, watch] of this.watches)
          if (resolveWorkspaceTarget(this.store, watch.target)?.directory === path)
            this.refreshWatch(key, watch);
      }),
    );
    this.timer = setInterval(
      peer.contained(() => this.refresh()),
      250,
    );
    this.timer.unref();
  }

  has(id: SubscriptionId) {
    return this.subscriptions.has(id);
  }

  handle(req: SignedRequest): CommandReceipt | null {
    if (req.method === "git.readStatus") {
      const { commandId } = req,
        { target, granularity, watch } = req.payload,
        minor = req.protocolVersion.minor;
      if (watch !== undefined && minor < LINK_FACTS_MINOR)
        return { kind: "rejected", commandId, failure: { kind: "unsupported" } };
      if (!this.canRead(target)) return this.denied(commandId, target);
      const key = JSON.stringify([
        target.kind === "project" ? target.projectId : target.threadId,
        target.kind,
        target.directoryId,
        target.generation,
        granularity,
      ]);
      if (watch === true && !this.watches.has(key) && this.watches.size >= GIT_STATUS_WATCH_LIMIT)
        return this.rejected(commandId, "invalidState");
      const snapshot = readAuthorizedGitStatus({
        store: this.store,
        cache: this.cache,
        environmentId: this.environmentId,
        target,
        granularity,
      });
      if (watch === false) this.unwatch(key);
      if (watch === true) {
        const existing = this.watches.get(key);
        if (existing) existing.lastSequence = snapshot.sequence;
        else
          this.watches.set(key, {
            target,
            granularity,
            lastSequence: snapshot.sequence,
            releaseCache: this.cache.watch(
              { environmentId: this.environmentId, target, granularity },
              resolveWorkspaceTarget(this.store, target)?.directory ?? null,
            ),
          });
      }
      return {
        kind: "accepted",
        commandId,
        result: { kind: "gitStatus", snapshot: gitStatusForProtocol(snapshot, minor) },
      };
    }
    if (req.method === "git.subscribeStatus") {
      const { commandId } = req,
        { target, granularity, subscriptionId, streamId } = req.payload;
      if (!this.canRead(target)) return this.denied(commandId, target);
      if (this.subscriptions.has(subscriptionId) || this.threadSubscriptionExists(subscriptionId))
        return this.rejected(commandId, "invalidState");
      const stream = new GitStatusStream(this.peer, subscriptionId, this.wake, () => {
        this.subscriptions.get(subscriptionId)?.releaseCache();
        this.subscriptions.delete(subscriptionId);
      });
      if (stream.id !== streamId) {
        stream.end("clientClosed");
        return this.rejected(commandId, "invalidState");
      }
      const releaseCache = this.cache.watch(
        {
          environmentId: this.environmentId,
          target,
          granularity,
        },
        resolveWorkspaceTarget(this.store, target)?.directory ?? null,
      );
      this.subscriptions.set(subscriptionId, {
        target,
        granularity,
        stream,
        releaseCache,
        lastSequence: 0,
        minor: req.protocolVersion.minor,
      });
      queueMicrotask(this.peer.contained(() => this.refreshOne(subscriptionId)));
      return {
        kind: "accepted",
        commandId,
        result: { kind: "subscriptionOpened", subscriptionId, streamId },
      };
    }
    if (req.method === "subscription.close" || req.method === "subscription.gap") {
      const subscription = this.subscriptions.get(req.payload.subscriptionId);
      if (!subscription) return null;
      if (!this.canRead(subscription.target)) {
        this.end(subscription, "authorizationRevoked");
        return this.rejected(req.commandId, "notFound");
      }
      this.end(subscription, "clientClosed");
      return {
        kind: "accepted",
        commandId: req.commandId,
        result: { kind: "actionAccepted" },
      };
    }
    return null;
  }

  recheckAccess() {
    for (const subscription of this.subscriptions.values())
      if (!this.canRead(subscription.target)) this.end(subscription, "authorizationRevoked");
    for (const [key, watch] of this.watches) if (!this.canRead(watch.target)) this.unwatch(key);
  }

  beginDirectoryMutation(directory: string) {
    this.cache.beginDirectoryMutation(directory);
  }
  finishDirectoryMutation(directory: string, changed: boolean) {
    this.cache.finishDirectoryMutation(directory, changed);
  }

  close() {
    this.unlisten();
    clearInterval(this.timer);
    if (this.closed) return;
    this.closed = true;
    for (const subscription of this.subscriptions.values()) this.end(subscription, "clientClosed");
    for (const key of [...this.watches.keys()]) this.unwatch(key);
  }

  private refresh() {
    for (const id of this.subscriptions.keys()) this.refreshOne(id);
    for (const [key, watch] of this.watches) this.refreshWatch(key, watch);
  }

  private unwatch(key: string) {
    this.watches.get(key)?.releaseCache();
    this.watches.delete(key);
  }

  private refreshWatch(key: string, watch: StatusWatch) {
    if (this.watches.get(key) !== watch) return;
    if (!this.canRead(watch.target)) {
      this.unwatch(key);
      return;
    }
    const { sequence } = readAuthorizedGitStatus({
      store: this.store,
      cache: this.cache,
      environmentId: this.environmentId,
      target: watch.target,
      granularity: watch.granularity,
    });
    if (sequence === watch.lastSequence) return;
    watch.lastSequence = sequence;
    const notice: GitStatusChanged = {
      kind: "git.statusChanged",
      target: watch.target,
      granularity: watch.granularity,
      sequence,
    };
    this.peer.notify(notice, key);
    this.wake();
  }

  private refreshOne(id: SubscriptionId) {
    const subscription = this.subscriptions.get(id);
    if (!subscription) return;
    if (!this.canRead(subscription.target)) {
      this.end(subscription, "authorizationRevoked");
      return;
    }
    const snapshot = readAuthorizedGitStatus({
      store: this.store,
      cache: this.cache,
      environmentId: this.environmentId,
      target: subscription.target,
      granularity: subscription.granularity,
    });
    if (snapshot.sequence === subscription.lastSequence) return;
    subscription.lastSequence = snapshot.sequence;
    subscription.stream.publish(gitStatusForProtocol(snapshot, subscription.minor));
  }

  private end(subscription: StatusSubscription, reason: "authorizationRevoked" | "clientClosed") {
    this.peer.send.withdraw(subscription.stream.id);
    subscription.stream.end(reason);
  }

  private denied(commandId: CommandId, target: WorkspaceTarget): CommandReceipt {
    return {
      kind: "rejected",
      commandId,
      failure: {
        kind: "missingPermission",
        permission: "thread.view",
        target: workspaceAuthorizationTarget(target),
      },
    };
  }

  private rejected(commandId: CommandId, kind: "invalidState" | "notFound"): CommandReceipt {
    return { kind: "rejected", commandId, failure: { kind } };
  }
}

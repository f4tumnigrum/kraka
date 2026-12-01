import * as v from "valibot";
import {
  BrowserProfileIdSchema,
  EnvironmentIdSchema,
  PortServiceSchema,
  PREVIEW_LIMITS,
  PreviewViewportSchema,
  type CommandReceipt,
  type FlowPeer,
  type PermissionItem,
  type PreviewAddress,
  type PreviewTabSnapshot,
  type RequestResult,
  REQUEST_METHODS,
  type SignedRequest,
  type SubscriptionId,
  type ThreadId,
  withinPrincipalCeiling,
  matchesPreviewAddress,
} from "@kraka/protocol";
import {
  navigatePreview,
  beginPreview,
  beginDevicePreview,
  recordCommand,
  permitsDevelopmentServiceUrl,
  type DevelopmentPreviews,
  type EnvironmentStore,
  type ExecutorToolGrant,
  readThread,
  type LocalActor,
} from "@kraka/environment";
import type { DevelopmentPortDiscovery } from "../preview/port-discovery";
import type { PreviewHostManager } from "../preview/preview-host";
import { PreviewViewer, sendPreviewNotice } from "../preview/preview-viewer";
import type { Handler, RequestContext } from "./context";
import { executorPreviewAction } from "./preview-actions";

type PreviewMethod =
  | "port.observe"
  | "preview.list"
  | "preview.open"
  | "preview.navigate"
  | "preview.resize"
  | "preview.takeControl"
  | "preview.releaseControl"
  | "preview.watch"
  | "preview.ackFrame";
type ViewerEntry = { viewer: PreviewViewer; detach(): void; commandId: string };
type PortEntry = { close(): void };
type ControlEntry = {
  address: PreviewAddress;
  deviceId: RequestContext["deviceId"];
  connectionId: RequestContext["session"]["connectionId"];
  previews: DevelopmentPreviews;
  store: EnvironmentStore;
};
const viewers = new WeakMap<FlowPeer, Map<SubscriptionId, ViewerEntry>>();
const ports = new WeakMap<FlowPeer, Map<ThreadId, PortEntry>>();
const controls = new WeakMap<FlowPeer, Map<string, ControlEntry>>();
type DeviceTabEntry = { address: PreviewAddress; previews: DevelopmentPreviews; revoke(): void };
const deviceTabs = new WeakMap<FlowPeer, Map<string, DeviceTabEntry>>();
const controlRestores = new WeakMap<EnvironmentStore, Set<Promise<void>>>();

function scheduleRestore(entry: ControlEntry) {
  let pending = controlRestores.get(entry.store);
  if (!pending) {
    pending = new Set();
    controlRestores.set(entry.store, pending);
  }
  const restoration = restoreControl(entry).finally(() => pending?.delete(restoration));
  pending.add(restoration);
}

export async function drainPreviewControlRestores(store: EnvironmentStore) {
  await Promise.all([...(controlRestores.get(store) ?? [])]);
}

export function recheckPreviews(peer: FlowPeer, allows: RequestContext["allows"]) {
  const owned = controls.get(peer);
  for (const [id, entry] of owned ?? [])
    if (
      !allows(entry.address.threadId, "thread.view") ||
      !allows(entry.address.threadId, "workspace.change")
    ) {
      scheduleRestore(entry);
      owned?.delete(id);
    }
  // Watching needs only thread.view, so a read-only viewer survives every recheck.
  for (const { viewer } of viewers.get(peer)?.values() ?? [])
    if (!allows(viewer.open.address.threadId, "thread.view")) viewer.end("authorizationRevoked");
  const loaded = deviceTabs.get(peer);
  for (const [id, entry] of loaded ?? [])
    if (
      !allows(entry.address.threadId, "thread.view") ||
      !allows(entry.address.threadId, "workspace.change")
    ) {
      loaded?.delete(id);
      closeDeviceTab(entry);
    }
}

export function closePreviewRequests(peer: FlowPeer) {
  for (const entry of controls.get(peer)?.values() ?? []) scheduleRestore(entry);
  controls.delete(peer);
  for (const entry of viewers.get(peer)?.values() ?? []) entry.viewer.end("clientClosed");
  viewers.delete(peer);
  for (const entry of ports.get(peer)?.values() ?? []) entry.close();
  ports.delete(peer);
  for (const entry of deviceTabs.get(peer)?.values() ?? []) closeDeviceTab(entry);
  deviceTabs.delete(peer);
}

/** The page lives in the device's browser, so its tab ends with the connection that opened it. */
function closeDeviceTab(entry: DeviceTabEntry) {
  entry.revoke();
  void entry.previews.close(entry.address);
}

/** The subscription this connection holds on a tab, whose stream can carry a picture to it. */
export function previewViewerFor(peer: FlowPeer, address: PreviewAddress) {
  for (const entry of viewers.get(peer)?.values() ?? [])
    if (matchesPreviewAddress(entry.viewer.open.address, address)) return entry.viewer;
  return null;
}

export const preview: Handler<PreviewMethod> = (request, context) => {
  const { commandId } = request;
  const threadId =
    request.method === "port.observe" ||
    request.method === "preview.list" ||
    request.method === "preview.open"
      ? request.payload.threadId
      : request.payload.address.threadId;
  const required: PermissionItem[] =
    request.method === "preview.open" ||
    request.method === "preview.navigate" ||
    request.method === "preview.resize" ||
    request.method === "preview.takeControl" ||
    request.method === "preview.releaseControl"
      ? ["thread.view", "workspace.change"]
      : ["thread.view"];
  const missing = required.find((permission) => !context.allows(threadId, permission));
  if (missing)
    return {
      kind: "rejected",
      commandId,
      failure: {
        kind: "missingPermission",
        target: { kind: "thread", threadId },
        permission: missing,
      },
    };
  const previews = context.store.services.developmentPreviews;
  const discovery = context.portDiscovery;
  const publish = (receipt: CommandReceipt) => {
    if (!context.active()) return;
    if (required.some((permission) => !context.allows(threadId, permission))) {
      context.peer.control({
        kind: "rejected",
        commandId,
        failure: {
          kind: "missingPermission",
          target: { kind: "thread", threadId },
          permission: required.find((permission) => !context.allows(threadId, permission))!,
        },
      });
    } else
      context.disclose(receipt, () =>
        required.every((permission) => context.allows(threadId, permission)),
      );
    context.wake();
  };

  switch (request.method) {
    case "port.observe": {
      let subscriptions = ports.get(context.peer);
      if (!subscriptions) {
        subscriptions = new Map();
        ports.set(context.peer, subscriptions);
      }
      const existing = subscriptions.get(threadId);
      if (existing) {
        void discovery
          .observe(threadId, context.principal)
          .then((result) =>
            publish({ kind: "accepted", commandId, result: { kind: "portObservations", result } }),
          );
        return;
      }
      void discovery
        .subscribe(context.peer, threadId, context.principal, (result) => {
          if (context.active() && context.allows(threadId, "thread.view")) {
            sendPreviewNotice(context.peer, { kind: "port.observations", threadId, result });
            context.wake();
          }
        })
        .then((subscription) => {
          subscriptions?.set(threadId, subscription);
        })
        .then(() => discovery.observe(threadId, context.principal))
        .then((result) =>
          publish({ kind: "accepted", commandId, result: { kind: "portObservations", result } }),
        )
        .catch(() =>
          publish({
            kind: "accepted",
            commandId,
            result: {
              kind: "portObservations",
              result: { kind: "unavailable", reason: "unsupported" },
            },
          }),
        );
      return;
    }
    case "preview.list":
      publish({
        kind: "accepted",
        commandId,
        result: { kind: "previewList", tabs: previews.list(threadId) },
      });
      return;
    case "preview.open": {
      if (request.payload.host.kind === "deviceBrowser") {
        void openOnDevice(request, context)
          .then(publish)
          .catch(() => publish({ kind: "rejected", commandId, failure: { kind: "unsupported" } }));
        return;
      }
      const manager = context.previewHosts;
      if (!manager || !manager.supports(request.payload.host)) {
        publish({ kind: "rejected", commandId, failure: { kind: "unsupported" } });
        return;
      }
      const profile =
        request.payload.profile ??
        defaultProfile(context.store.writer.environmentId, request.payload.host);
      if (!manager.runtime(request.payload.host, profile.profileId)) {
        publish({ kind: "rejected", commandId, failure: { kind: "unsupported" } });
        return;
      }
      const hostGeneration = previews.hostGeneration(request.payload.host, profile.profileId);
      if (!hostGeneration) {
        publish({ kind: "rejected", commandId, failure: { kind: "unsupported" } });
        return;
      }
      void (async () => {
        const service = request.payload.service
          ? v.parse(PortServiceSchema, request.payload.service)
          : null;
        if (service) {
          const current = await discovery.currentService(
            threadId,
            service.serviceId,
            service.port,
            context.principal,
          );
          if (!current || !previews.serviceIsCurrent(service, current))
            return {
              kind: "rejected" as const,
              commandId,
              failure: { kind: "invalidState" as const },
            };
        }
        let loading: Extract<ReturnType<typeof beginPreview>, { kind: "opened" }> | undefined;
        const receipt = recordCommand(
          { transaction: context.store, actor: context.principal, commandId },
          REQUEST_METHODS.openPreview,
          request.payload,
          { kind: "thread", threadId },
          () => {
            const result = beginPreview({
              previews,
              actor: context.principal,
              thread: threadId,
              service,
              url: request.payload.requestedUrl,
              host: request.payload.host,
              profile,
              activeAttempt: context.principal.executor
                ? {
                    instanceId: context.principal.executor.executorInstanceId,
                    attemptId: context.principal.executor.attemptId,
                  }
                : null,
              hostGeneration,
            });
            if (result.kind !== "opened")
              return {
                kind: "rejected" as const,
                commandId,
                failure: {
                  kind:
                    result.reason === "expired" ? ("expired" as const) : ("unsupported" as const),
                },
              };
            loading = result;
            return { kind: "previewOpened" as const, snapshot: result.snapshot };
          },
          ["workspace.change"],
        );
        if (loading) {
          const recheckService = service
            ? () =>
                discovery.currentService(
                  threadId,
                  service.serviceId,
                  service.port,
                  context.principal,
                )
            : async () => null;
          void loading.load(recheckService);
        }
        return receipt;
      })()
        .then(publish)
        .catch(() => publish({ kind: "rejected", commandId, failure: { kind: "unsupported" } }));
      return;
    }
    case "preview.navigate": {
      const payload = request.payload;
      const snapshot = previews.read(payload.address);
      if (
        !snapshot ||
        !owns(snapshot, context) ||
        snapshot.control.epoch !== payload.controlEpoch
      ) {
        publish({ kind: "rejected", commandId, failure: { kind: "invalidState" } });
        return;
      }
      const service = previews.serviceFor(payload.address);
      void (async () => {
        if (service) {
          const current = await discovery.currentService(
            threadId,
            service.serviceId,
            service.port,
            context.principal,
          );
          if (
            !current ||
            !previews.serviceIsCurrent(service, current) ||
            !permitsDevelopmentServiceUrl(service, payload.requestedUrl)
          ) {
            publish({ kind: "rejected", commandId, failure: { kind: "invalidState" } });
            return;
          }
        }
        const receipt = recordCommand(
          { transaction: context.store, actor: context.principal, commandId },
          REQUEST_METHODS.navigatePreview,
          payload,
          { kind: "thread", threadId },
          () => {
            const recheckService = service
              ? () =>
                  discovery.currentService(
                    threadId,
                    service.serviceId,
                    service.port,
                    context.principal,
                  )
              : async () => null;
            void navigatePreview({
              previews,
              address: payload.address,
              controlEpoch: payload.controlEpoch,
              requestedUrl: payload.requestedUrl,
              timeoutMs: payload.timeoutMs ?? PREVIEW_LIMITS.navigationTimeoutMs,
              recheckService,
              navigationId: payload.navigationId,
            });
            return { kind: "actionAccepted" as const };
          },
        );
        publish(receipt);
      })().catch(() => publish({ kind: "rejected", commandId, failure: { kind: "unsupported" } }));
      return;
    }
    case "preview.resize": {
      const snapshot = previews.read(request.payload.address);
      if (
        !snapshot ||
        !owns(snapshot, context) ||
        snapshot.control.epoch !== request.payload.controlEpoch
      ) {
        publish({ kind: "rejected", commandId, failure: { kind: "invalidState" } });
        return;
      }
      const host = previews.host(snapshot.address.host, snapshot.address.hostGeneration);
      if (!host) {
        publish({ kind: "rejected", commandId, failure: { kind: "unsupported" } });
        return;
      }
      let applyResize: (() => void) | undefined;
      const receipt = recordCommand(
        { transaction: context.store, actor: context.principal, commandId },
        REQUEST_METHODS.resizePreview,
        request.payload,
        { kind: "thread", threadId },
        () => {
          applyResize = () => {
            void host
              .resize({
                address: snapshot.address,
                viewport: v.parse(PreviewViewportSchema, {
                  width: request.payload.width,
                  height: request.payload.height,
                }),
              })
              .then((viewport) => {
                const current = previews.read(snapshot.address);
                if (
                  !current ||
                  current.control.epoch !== request.payload.controlEpoch ||
                  !owns(current, context)
                )
                  return;
                previews.change(snapshot.address, (current) => ({
                  ...current,
                  viewport: v.parse(PreviewViewportSchema, viewport),
                  stateVersion: previews.nextVersion(current.stateVersion),
                }));
              })
              .catch(() => {
                const current = previews.read(snapshot.address);
                if (current)
                  previews.change(snapshot.address, (tab) => ({
                    ...tab,
                    availability: "hostDisconnected",
                    stateVersion: previews.nextVersion(tab.stateVersion),
                  }));
              });
          };
          return { kind: "actionAccepted" as const };
        },
      );
      if (receipt.kind === "accepted") applyResize?.();
      publish(receipt);
      return;
    }
    case "preview.takeControl": {
      let applyTakeControl: (() => void) | undefined;
      const receipt = recordCommand(
        { transaction: context.store, actor: context.principal, commandId },
        REQUEST_METHODS.takePreviewControl,
        request.payload,
        { kind: "thread", threadId },
        () => {
          const current = previews.read(request.payload.address);
          if (
            !current ||
            current.control.epoch !== request.payload.controlEpoch ||
            current.control.owner.kind === "human"
          )
            return { kind: "rejected", commandId, failure: { kind: "invalidState" } };
          applyTakeControl = () => {
            const result = previews.takeControl(
              request.payload.address,
              request.payload.controlEpoch,
              context.deviceId,
              context.session.connectionId,
            );
            if (result.kind !== "changed") return;
            let owned = controls.get(context.peer);
            if (!owned) {
              owned = new Map();
              controls.set(context.peer, owned);
            }
            owned.set(request.payload.address.tabId, {
              address: request.payload.address,
              deviceId: context.deviceId,
              connectionId: context.session.connectionId,
              previews,
              store: context.store,
            });
          };
          return { kind: "actionAccepted" };
        },
      );
      if (receipt.kind === "accepted") applyTakeControl?.();
      publish(receipt);
      return;
    }
    case "preview.releaseControl": {
      const snapshot = previews.read(request.payload.address);
      if (
        !snapshot ||
        snapshot.control.owner.kind !== "human" ||
        snapshot.control.owner.deviceId !== context.deviceId ||
        snapshot.control.owner.connectionId !== context.session.connectionId ||
        snapshot.control.epoch !== request.payload.controlEpoch
      ) {
        publish({ kind: "rejected", commandId, failure: { kind: "invalidState" } });
        return;
      }
      const original =
        snapshot.control.owner.kind === "human" ? previews.originalOwner(snapshot.address) : null;
      void Promise.resolve(original).then(async (owner) => {
        if (owner?.kind === "executor") {
          const binding = await context.store.services.executorTools.current(
            snapshot.address.threadId,
          );
          if (
            !binding ||
            binding.instanceId !== owner.instanceId ||
            binding.attemptId !== owner.attemptId
          )
            owner = { kind: "unclaimed" };
        }
        let applyRelease: (() => void) | undefined;
        const receipt = recordCommand(
          { transaction: context.store, actor: context.principal, commandId },
          REQUEST_METHODS.releasePreviewControl,
          request.payload,
          { kind: "thread", threadId },
          () => {
            if (previews.read(snapshot.address)?.control.epoch !== snapshot.control.epoch)
              return { kind: "rejected", commandId, failure: { kind: "invalidState" } };
            applyRelease = () => {
              previews.releaseControl(
                snapshot.address,
                snapshot.control.epoch,
                owner ?? { kind: "unclaimed" },
              );
              controls.get(context.peer)?.delete(snapshot.address.tabId);
            };
            return { kind: "actionAccepted" };
          },
        );
        if (receipt.kind === "accepted") applyRelease?.();
        publish(receipt);
      });
      return;
    }
    case "preview.watch": {
      const { address, subscriptionId, streamId } = request.payload;
      const snapshot = previews.read(address);
      if (
        !snapshot ||
        !context.peer.send.canOpen(streamId) ||
        context.subs.has(subscriptionId) ||
        context.gitStatus.has(subscriptionId)
      ) {
        publish({ kind: "rejected", commandId, failure: { kind: "invalidState" } });
        return;
      }
      const host = previews.host(address.host, address.hostGeneration, snapshot.profile.profileId);
      if (!host) {
        publish({ kind: "rejected", commandId, failure: { kind: "unsupported" } });
        return;
      }
      let entries = viewers.get(context.peer);
      if (!entries) {
        entries = new Map();
        viewers.set(context.peer, entries);
      }
      const existing = entries.get(subscriptionId);
      if (existing) {
        if (
          existing.commandId === commandId &&
          Bun.deepEquals(existing.viewer.open, request.payload)
        ) {
          publish({
            kind: "accepted",
            commandId,
            result: { kind: "subscriptionOpened", subscriptionId, streamId },
          });
          return;
        }
        publish({
          kind: "rejected",
          commandId,
          failure: { kind: existing.commandId === commandId ? "idConflict" : "invalidState" },
        });
        return;
      }
      const detachState = previews.onChange((event) => {
        if (event.kind === "state" && event.snapshot.address.tabId === address.tabId)
          viewer.update(event.snapshot);
        if (event.kind === "closed" && event.address.tabId === address.tabId)
          viewer.end("clientClosed");
      });
      const viewer = new PreviewViewer(
        request.payload,
        snapshot,
        host,
        context.peer,
        context.wake,
        () => {
          detachState();
          entries?.delete(subscriptionId);
        },
      );
      entries.set(subscriptionId, { viewer, detach: detachState, commandId });
      context.peer.control({
        kind: "accepted",
        commandId,
        result: { kind: "subscriptionOpened", subscriptionId, streamId },
      });
      sendPreviewNotice(context.peer, { kind: "preview.state", snapshot });
      void viewer.start(detachState).catch(() => viewer.end("authorizationRevoked"));
      return;
    }
    case "preview.ackFrame": {
      return recordCommand(
        { transaction: context.store, actor: context.principal, commandId },
        REQUEST_METHODS.ackPreviewFrame,
        request.payload,
        { kind: "thread", threadId },
        () => {
          const entry = viewers.get(context.peer)?.get(request.payload.subscriptionId);
          if (
            !entry ||
            !Bun.deepEquals(entry.viewer.open.address, request.payload.address) ||
            !entry.viewer.ack(request.payload.through)
          )
            return { kind: "rejected", commandId, failure: { kind: "invalidState" } };
          return { kind: "actionAccepted" };
        },
      );
    }
  }
};

/**
 * The asking device loads the service through its own private HTTPS origin.
 * Any tab the environment already loads stays as it is, whatever happens here.
 */
async function openOnDevice(
  request: Extract<SignedRequest, { method: "preview.open" }>,
  context: RequestContext,
): Promise<CommandReceipt> {
  const { commandId, payload } = request;
  const threadId = payload.threadId;
  const previews = context.store.services.developmentPreviews;
  const fail = (kind: "unsupported" | "invalidState"): CommandReceipt => ({
    kind: "rejected",
    commandId,
    failure: { kind },
  });
  if (
    payload.host.kind !== "deviceBrowser" ||
    context.principal.executor ||
    payload.host.deviceId !== context.deviceId ||
    !payload.service
  )
    return fail("unsupported");
  const deviceId = payload.host.deviceId;
  const service = v.parse(PortServiceSchema, payload.service);
  const currentService = () =>
    context.portDiscovery.currentService(
      threadId,
      service.serviceId,
      service.port,
      context.principal,
    );
  const current = await currentService();
  if (!current || !previews.serviceIsCurrent(service, current)) return fail("invalidState");
  const unavailable = (reason: "isolation" | "routing" | "tlsRejected"): CommandReceipt => ({
    kind: "accepted",
    commandId,
    result: { kind: "previewUnavailable", reason },
  });
  const routes = context.previewHosts.privateRoutes;
  if (!routes) return unavailable("routing");
  let tab: Extract<ReturnType<typeof beginDevicePreview>, { kind: "opened" }> | undefined;
  let early: Parameters<NonNullable<typeof tab>["settle"]>[0] | undefined;
  const route = await routes.open({
    service,
    deviceId,
    requestedUrl: payload.requestedUrl,
    authorize: () =>
      context.active() &&
      context.allows(threadId, "thread.view") &&
      context.allows(threadId, "workspace.change"),
    currentService,
    onDocument(result) {
      if (tab) tab.settle(result);
      else early = result;
    },
  });
  if (route.kind !== "opened") return unavailable(route.reason);
  const receipt = recordCommand(
    { transaction: context.store, actor: context.principal, commandId },
    REQUEST_METHODS.openPreview,
    payload,
    { kind: "thread", threadId },
    () => {
      const opened = beginDevicePreview({
        previews,
        actor: context.principal,
        thread: threadId,
        service,
        url: payload.requestedUrl,
        deviceId,
      });
      if (opened.kind !== "opened") return fail("invalidState");
      tab = opened;
      return {
        kind: "previewOpened" as const,
        snapshot: opened.snapshot,
        entryUrl: route.entry.entryUrl,
      };
    },
    ["workspace.change"],
  );
  if (!tab || !context.active()) {
    // A replayed command or a refusal leaves the earlier answer standing and this ticket unused.
    route.entry.revoke();
    if (tab) void previews.close(tab.snapshot.address);
    return receipt;
  }
  if (early) tab.settle(early);
  let loaded = deviceTabs.get(context.peer);
  if (!loaded) {
    loaded = new Map();
    deviceTabs.set(context.peer, loaded);
  }
  loaded.set(tab.snapshot.address.tabId, {
    address: tab.snapshot.address,
    previews,
    revoke: route.entry.revoke,
  });
  return receipt;
}

export async function executorPreviewTool(
  store: EnvironmentStore,
  hosts: PreviewHostManager,
  discovery: DevelopmentPortDiscovery,
  grant: ExecutorToolGrant,
  request: SignedRequest,
  allows: (thread: ThreadId, permission: PermissionItem) => boolean,
): Promise<
  CommandReceipt | { receipt: CommandReceipt; afterCommit?: () => void; onFailure?: () => void }
> {
  const commandId = request.commandId;
  const fail = (kind: "notFound" | "expired" | "invalidState" | "unsupported"): CommandReceipt => ({
    kind: "rejected",
    commandId,
    failure: { kind },
  });
  if (
    request.method === "preview.read" ||
    request.method === "preview.act" ||
    request.method === "preview.wait"
  )
    return executorPreviewAction(store, grant, request, allows);
  if (!isPreviewToolRequest(request)) return fail("unsupported");
  const threadId =
    "threadId" in request.payload ? request.payload.threadId : request.payload.address.threadId;
  const actor: LocalActor = {
    id: grant.principal.id,
    executor: grant.principal,
    environmentId: grant.environmentId,
    allows: (permission, target) =>
      target.kind === "thread" &&
      target.threadId === threadId &&
      withinPrincipalCeiling(grant.principal, target, permission) &&
      allows(target.threadId, permission),
  };
  const accepted = (result: RequestResult): CommandReceipt => ({
    kind: "accepted",
    commandId,
    result,
  });
  const previews = store.services.developmentPreviews;
  switch (request.method) {
    case "port.observe":
      try {
        return accepted({
          kind: "portObservations",
          result: await discovery.observe(threadId, actor),
        });
      } catch {
        return accepted({
          kind: "portObservations",
          result: { kind: "unavailable", reason: "unsupported" },
        });
      }
    case "preview.list":
      return accepted({ kind: "previewList", tabs: previews.list(threadId) });
    case "preview.open": {
      const checkout = grant.checkout;
      const thread = readThread(store.db, threadId);
      if (
        checkout?.kind !== "available" ||
        !thread ||
        !Bun.deepEquals(thread.directory, checkout.binding) ||
        store.directory(thread) !== checkout.path
      )
        return fail("invalidState");
      if (!hosts.supports(request.payload.host)) return fail("unsupported");
      const profile = request.payload.profile ?? {
        environmentId: grant.environmentId,
        host: request.payload.host,
        profileId: v.parse(BrowserProfileIdSchema, "default"),
      };
      if (!hosts.runtime(request.payload.host, profile.profileId)) return fail("unsupported");
      const hostGeneration = previews.hostGeneration(request.payload.host, profile.profileId);
      if (!hostGeneration) return fail("unsupported");
      const service = request.payload.service
        ? v.parse(PortServiceSchema, request.payload.service)
        : null;
      const current = service
        ? await discovery.currentService(threadId, service.serviceId, service.port, actor)
        : null;
      if (service && (!current || !previews.serviceIsCurrent(service, current)))
        return fail("invalidState");
      const result = beginPreview({
        previews,
        actor,
        thread: threadId,
        service,
        url: request.payload.requestedUrl,
        host: request.payload.host,
        profile,
        activeAttempt: {
          instanceId: grant.principal.executorInstanceId,
          attemptId: grant.principal.attemptId,
        },
        hostGeneration,
      });
      if (result?.kind !== "opened")
        return fail(
          result?.reason === "expired"
            ? "expired"
            : result?.reason === "unsupported"
              ? "unsupported"
              : "invalidState",
        );
      return {
        receipt: accepted({ kind: "previewOpened", snapshot: result.snapshot }),
        afterCommit: () => {
          const recheckService = service
            ? () => discovery.currentService(threadId, service.serviceId, service.port, actor)
            : async () => null;
          void result.load(recheckService);
        },
        onFailure: () => {
          void previews.close(result.snapshot.address);
        },
      };
    }
    case "preview.navigate": {
      const snapshot = previews.read(request.payload.address);
      if (!snapshot || !executorOwns(snapshot, grant)) return fail("invalidState");
      const service = previews.serviceFor(request.payload.address);
      const result = await navigatePreview({
        previews,
        address: request.payload.address,
        controlEpoch: request.payload.controlEpoch,
        requestedUrl: request.payload.requestedUrl,
        timeoutMs: request.payload.timeoutMs ?? PREVIEW_LIMITS.navigationTimeoutMs,
        navigationId: request.payload.navigationId,
        recheckService: service
          ? () => discovery.currentService(threadId, service.serviceId, service.port, actor)
          : async () => null,
      });
      return result.kind === "success" || result.kind === "loadFailed"
        ? accepted({ kind: "actionAccepted" })
        : fail(
            result.kind === "rejected" && result.reason === "invalidState"
              ? "invalidState"
              : "unsupported",
          );
    }
    case "preview.resize": {
      const snapshot = previews.read(request.payload.address);
      if (
        !snapshot ||
        !executorOwns(snapshot, grant) ||
        snapshot.control.epoch !== request.payload.controlEpoch
      )
        return fail("invalidState");
      const runtime = previews.host(
        snapshot.address.host,
        snapshot.address.hostGeneration,
        snapshot.profile.profileId,
      );
      if (!runtime) return fail("unsupported");
      const viewport = await runtime.resize({
        address: snapshot.address,
        viewport: v.parse(PreviewViewportSchema, {
          width: request.payload.width,
          height: request.payload.height,
        }),
      });
      const current = previews.read(snapshot.address);
      if (
        !current ||
        current.control.epoch !== request.payload.controlEpoch ||
        !executorOwns(current, grant)
      )
        return fail("invalidState");
      const updated = previews.change(snapshot.address, (current) => ({
        ...current,
        viewport,
        stateVersion: previews.nextVersion(current.stateVersion),
      }));
      return updated ? accepted({ kind: "actionAccepted" }) : fail("invalidState");
    }
    default:
      return fail("unsupported");
  }
}

function isPreviewToolRequest(
  request: SignedRequest,
): request is Extract<SignedRequest, { method: PreviewMethod }> {
  return request.method === "port.observe" || request.method.startsWith("preview.");
}

function executorOwns(snapshot: PreviewTabSnapshot, grant: ExecutorToolGrant) {
  return (
    snapshot.control.owner.kind === "executor" &&
    snapshot.control.owner.instanceId === grant.principal.executorInstanceId &&
    snapshot.control.owner.attemptId === grant.principal.attemptId
  );
}

async function restoreControl(entry: ControlEntry) {
  const { previews, store } = entry;
  const snapshot = previews.read(entry.address);
  if (
    !snapshot ||
    snapshot.control.owner.kind !== "human" ||
    snapshot.control.owner.deviceId !== entry.deviceId ||
    snapshot.control.owner.connectionId !== entry.connectionId
  )
    return;
  let original = previews.originalOwner(entry.address);
  if (original?.kind === "executor") {
    const binding = await store.services.executorTools.current(entry.address.threadId);
    if (
      !binding ||
      binding.instanceId !== original.instanceId ||
      binding.attemptId !== original.attemptId
    )
      original = { kind: "unclaimed" };
  }
  previews.releaseControl(
    snapshot.address,
    snapshot.control.epoch,
    original ?? { kind: "unclaimed" },
  );
}

function owns(snapshot: PreviewTabSnapshot, context: RequestContext) {
  const owner = snapshot.control.owner;
  if (context.principal.executor)
    return (
      owner.kind === "executor" &&
      owner.instanceId === context.principal.executor.executorInstanceId &&
      owner.attemptId === context.principal.executor.attemptId
    );
  return (
    owner.kind === "human" &&
    owner.deviceId === context.deviceId &&
    owner.connectionId === context.session.connectionId
  );
}

function defaultProfile(environmentId: string, host: PreviewTabSnapshot["profile"]["host"]) {
  return {
    environmentId: v.parse(EnvironmentIdSchema, environmentId),
    host,
    profileId: v.parse(BrowserProfileIdSchema, "default"),
  };
}

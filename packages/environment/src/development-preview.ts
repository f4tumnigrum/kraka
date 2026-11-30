import * as v from "valibot";
import {
  BrowserProfileIdSchema,
  PREVIEW_LIMITS,
  HostInstanceIdSchema,
  PortNumberSchema,
  PortObservationSchema,
  PortServiceIdSchema,
  PreviewAddressSchema,
  PreviewControlEpochSchema,
  PreviewNavigationIdSchema,
  PreviewStateVersionSchema,
  PreviewTabSnapshotSchema,
  PreviewViewportSchema,
  matchesPortService,
  type PortObservation,
  type PortOwnership,
  type PortService,
  type PreviewAddress,
  type PreviewHost,
  type PreviewTabSnapshot,
  type PreviewViewport,
  type ProcessIdentity,
  type ThreadId,
} from "@kraka/protocol";
import type { LocalActor } from "./command-receipts";

export type RegisteredDevelopmentService = {
  projectId: string & v.Brand<"ProjectId">;
  threadId: ThreadId;
  serviceId: v.InferOutput<typeof PortServiceIdSchema>;
  process: ProcessIdentity;
  registration:
    | { kind: "terminal"; terminal: import("@kraka/protocol").TerminalAddress }
    | { kind: "executor"; instanceId: string & v.Brand<"ExecutorInstanceId"> }
    | { kind: "developmentProcess" };
};

export type OsListeningSocket = {
  port: number;
  address: { kind: "ipv4" | "ipv6"; address: string } | null;
  process: ProcessIdentity | null;
};

/** Join only current-thread process registrations to a single OS sample. */
export function observeServices({
  actor,
  thread,
  registrations,
  osListeners,
  sampledAt,
  environmentId,
  environmentGeneration,
}: {
  actor: LocalActor;
  thread: ThreadId;
  registrations: readonly RegisteredDevelopmentService[];
  osListeners: readonly OsListeningSocket[];
  sampledAt: number;
  environmentId: string & v.Brand<"EnvironmentId">;
  environmentGeneration: string & v.Brand<"EnvironmentGeneration">;
}): PortObservation[] {
  if (
    actor.environmentId !== environmentId ||
    !actor.allows("thread.view", { kind: "thread", threadId: thread })
  )
    return [];
  const current = registrations.filter((entry) => entry.threadId === thread);
  return osListeners.map((listener) => {
    const process = listener.process;
    const registration = process
      ? current.find(
          (entry) =>
            entry.process.pid === process.pid && entry.process.startedAt === process.startedAt,
        )
      : undefined;
    const ownership: PortOwnership = registration
      ? {
          kind: "verified",
          projectId: registration.projectId,
          threadId: registration.threadId,
          serviceId: registration.serviceId,
          process: registration.process,
          registration: registration.registration,
        }
      : {
          kind: "unverified",
          reason: process ? "registrationMissing" : "processUnavailable",
        };
    const service: PortService | null = registration
      ? {
          environmentId,
          environmentGeneration,
          serviceId: registration.serviceId,
          port: v.parse(PortNumberSchema, listener.port),
          process: registration.process,
          listeningAddress: listener.address,
        }
      : null;
    return v.parse(PortObservationSchema, {
      environmentId,
      environmentGeneration,
      port: listener.port,
      listeningAddress: listener.address,
      observedAt: sampledAt,
      kind: "listening",
      ownership,
      service,
      web: "unverified",
    });
  });
}

export type PreviewActiveAttempt = {
  instanceId: string & v.Brand<"ExecutorInstanceId">;
  attemptId: string & v.Brand<"AttemptId">;
} | null;

export type PreviewLoadResult =
  | { kind: "success"; accessUrl: string; sampledAt: number; title: string }
  | {
      kind: "loadFailed";
      reason: "timeout" | "network" | "tlsRejected" | "hostUnavailable" | "unsupported";
      sampledAt: number;
    };

export interface PreviewLoadingHost {
  open(input: {
    address: PreviewAddress;
    profile: PreviewTabSnapshot["profile"];
  }): Promise<{ viewport: PreviewViewport }>;
  navigate(input: {
    address: PreviewAddress;
    navigationId: string & v.Brand<"PreviewNavigationId">;
    requestedUrl: string;
    timeoutMs: number;
    allowedOrigin: string | null;
  }): Promise<PreviewLoadResult>;
  resize(input: { address: PreviewAddress; viewport: PreviewViewport }): Promise<PreviewViewport>;
  capture(input: { address: PreviewAddress }): Promise<{ bytes: Uint8Array; sampledAt: number }>;
  close(address: PreviewAddress): Promise<void>;
}

export type PreviewEvent =
  | { kind: "state"; snapshot: PreviewTabSnapshot }
  | { kind: "closed"; address: PreviewAddress };

/** One in-memory registry belongs to a writer generation. */
export class DevelopmentPreviews {
  private readonly tabs = new Map<ThreadId, Map<string, PreviewTabSnapshot>>();
  private readonly hosts = new Map<string, PreviewLoadingHost>();
  private readonly hostGenerations = new Map<string, string & v.Brand<"HostInstanceId">>();
  private readonly services = new Map<string, PortService | null>();
  private readonly profiles = new Map<string, string>();
  private readonly originalOwners = new Map<string, PreviewTabSnapshot["control"]["owner"]>();
  private readonly listeners = new Set<(event: PreviewEvent) => void>();

  constructor(
    readonly environmentId: string & v.Brand<"EnvironmentId">,
    readonly environmentGeneration: string & v.Brand<"EnvironmentGeneration">,
  ) {}

  onChange(listener: (event: PreviewEvent) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  registerHost(
    host: PreviewHost,
    generation: string & v.Brand<"HostInstanceId">,
    runtime: PreviewLoadingHost,
    profileId = "default",
  ) {
    const key = this.hostKey(host, generation, profileId);
    this.hosts.set(key, runtime);
    this.hostGenerations.set(this.profileKey(host, profileId), generation);
  }

  removeHost(
    host: PreviewHost,
    generation: string & v.Brand<"HostInstanceId">,
    profileId = "default",
  ) {
    this.hosts.delete(this.hostKey(host, generation, profileId));
    if (this.hostGenerations.get(this.profileKey(host, profileId)) === generation)
      this.hostGenerations.delete(this.profileKey(host, profileId));
    for (const group of this.tabs.values())
      for (const snapshot of group.values())
        if (snapshot.address.hostGeneration === generation) {
          const next = v.parse(PreviewTabSnapshotSchema, {
            ...snapshot,
            availability: "hostDisconnected",
            stateVersion: this.nextVersion(snapshot.stateVersion),
          });
          group.set(snapshot.address.tabId, next);
          this.publish({ kind: "state", snapshot: next });
        }
  }

  host(host: PreviewHost, generation: string & v.Brand<"HostInstanceId">, profileId?: string) {
    return this.hosts.get(this.hostKey(host, generation, profileId));
  }

  hostGeneration(host: PreviewHost, profileId = "default") {
    return this.hostGenerations.get(this.profileKey(host, profileId)) ?? null;
  }

  create(input: {
    threadId: ThreadId;
    host: PreviewHost;
    hostGeneration: string & v.Brand<"HostInstanceId">;
    profile: PreviewTabSnapshot["profile"];
    owner: PreviewTabSnapshot["control"]["owner"];
    title: string;
    service: PortService | null;
    viewport?: PreviewViewport;
  }) {
    const address = v.parse(PreviewAddressSchema, {
      environmentId: this.environmentId,
      environmentGeneration: this.environmentGeneration,
      threadId: input.threadId,
      host: input.host,
      hostGeneration: input.hostGeneration,
      tabId: crypto.randomUUID(),
    });
    const snapshot = v.parse(PreviewTabSnapshotSchema, {
      address,
      stateVersion: "1",
      title: input.title,
      profile: input.profile,
      availability: "available",
      visibility: "visible",
      ...(input.viewport ? { viewport: input.viewport } : {}),
      navigation: { kind: "idle" },
      control: { epoch: "1", owner: input.owner },
    });
    let group = this.tabs.get(input.threadId);
    if (!group) {
      group = new Map();
      this.tabs.set(input.threadId, group);
    }
    group.set(address.tabId, snapshot);
    this.services.set(address.tabId, input.service);
    this.profiles.set(address.tabId, input.profile.profileId);
    this.publish({ kind: "state", snapshot });
    return snapshot;
  }

  read(address: PreviewAddress) {
    const snapshot = this.tabs.get(address.threadId)?.get(address.tabId);
    return snapshot && Bun.deepEquals(snapshot.address, address) ? snapshot : null;
  }

  list(threadId: ThreadId) {
    return [...(this.tabs.get(threadId)?.values() ?? [])];
  }

  change(address: PreviewAddress, update: (current: PreviewTabSnapshot) => PreviewTabSnapshot) {
    const current = this.read(address);
    if (!current) return null;
    const next = v.parse(PreviewTabSnapshotSchema, update(current));
    this.tabs.get(address.threadId)?.set(address.tabId, next);
    this.publish({ kind: "state", snapshot: next });
    return next;
  }

  async close(address: PreviewAddress) {
    const current = this.read(address);
    if (!current) return false;
    const profileId = this.profileFor(address);
    const host = profileId
      ? this.host(current.address.host, current.address.hostGeneration, profileId)
      : null;
    if (host) await host.close(address);
    this.tabs.get(address.threadId)?.delete(address.tabId);
    this.services.delete(address.tabId);
    this.profiles.delete(address.tabId);
    this.originalOwners.delete(address.tabId);
    this.publish({ kind: "closed", address });
    return true;
  }

  changeControl(
    address: PreviewAddress,
    controlEpoch: PreviewTabSnapshot["control"]["epoch"],
    owner: PreviewTabSnapshot["control"]["owner"],
  ) {
    const current = this.read(address);
    if (!current || current.control.epoch !== controlEpoch) return null;
    const next = v.parse(PreviewTabSnapshotSchema, {
      ...current,
      control: { epoch: this.nextEpoch(current.control.epoch), owner },
      stateVersion: this.nextVersion(current.stateVersion),
    });
    this.tabs.get(address.threadId)?.set(address.tabId, next);
    this.publish({ kind: "state", snapshot: next });
    return next;
  }

  takeControl(
    address: PreviewAddress,
    controlEpoch: PreviewTabSnapshot["control"]["epoch"],
    deviceId: string & v.Brand<"DeviceId">,
    connectionId: string & v.Brand<"ConnectionId">,
  ) {
    const current = this.read(address);
    if (!current || current.control.epoch !== controlEpoch) return { kind: "stale" as const };
    if (current.control.owner.kind === "human") return { kind: "owned" as const };
    if (!this.originalOwners.has(address.tabId))
      this.originalOwners.set(address.tabId, current.control.owner);
    const snapshot = this.changeControl(address, controlEpoch, {
      kind: "human",
      deviceId,
      connectionId,
    });
    return snapshot ? { kind: "changed" as const, snapshot } : { kind: "stale" as const };
  }

  releaseControl(
    address: PreviewAddress,
    controlEpoch: PreviewTabSnapshot["control"]["epoch"],
    restoredOwner: PreviewTabSnapshot["control"]["owner"],
  ) {
    const current = this.read(address);
    if (!current || current.control.epoch !== controlEpoch) return null;
    const original = this.originalOwners.get(address.tabId);
    const owner =
      original && Bun.deepEquals(original, restoredOwner)
        ? original
        : { kind: "unclaimed" as const };
    this.originalOwners.delete(address.tabId);
    return this.changeControl(address, controlEpoch, owner);
  }

  serviceIsCurrent(expected: PortService, current: PortService | null) {
    return current !== null && matchesPortService(expected, current);
  }

  serviceFor(address: PreviewAddress) {
    return this.read(address) ? (this.services.get(address.tabId) ?? null) : null;
  }

  profileFor(address: PreviewAddress) {
    return this.read(address) ? (this.profiles.get(address.tabId) ?? null) : null;
  }

  originalOwner(address: PreviewAddress) {
    return this.read(address) ? (this.originalOwners.get(address.tabId) ?? null) : null;
  }

  nextVersion(current: PreviewTabSnapshot["stateVersion"]) {
    return v.parse(PreviewStateVersionSchema, String(BigInt(current) + 1n));
  }

  nextEpoch(current: PreviewTabSnapshot["control"]["epoch"]) {
    return v.parse(PreviewControlEpochSchema, String(BigInt(current) + 1n));
  }

  nextNavigation() {
    return v.parse(PreviewNavigationIdSchema, crypto.randomUUID());
  }

  nextHostGeneration() {
    return v.parse(HostInstanceIdSchema, crypto.randomUUID());
  }

  private hostKey(host: PreviewHost, generation: string, profileId = "default") {
    return JSON.stringify({ host, generation, profileId });
  }

  private profileKey(host: PreviewHost, profileId: string) {
    return JSON.stringify({ host, profileId });
  }

  private publish(event: PreviewEvent) {
    for (const listener of this.listeners) listener(event);
  }
}

export function beginPreview({
  previews,
  actor,
  thread,
  service,
  url,
  host,
  profile,
  activeAttempt,
  hostGeneration,
}: {
  previews: DevelopmentPreviews;
  actor: LocalActor;
  thread: ThreadId;
  service: PortService | null;
  url: string;
  host: PreviewHost;
  profile: PreviewTabSnapshot["profile"];
  activeAttempt: PreviewActiveAttempt;
  hostGeneration: string & v.Brand<"HostInstanceId">;
}) {
  const currentHost = previews.host(host, hostGeneration, profile.profileId);
  if (!currentHost) return { kind: "unavailable" as const, reason: "unsupported" as const };
  if (
    !actor.allows("thread.view", { kind: "thread", threadId: thread }) ||
    !actor.allows("workspace.change", { kind: "thread", threadId: thread })
  )
    return { kind: "unavailable" as const, reason: "missingPermission" as const };
  if (profile.environmentId !== previews.environmentId || !Bun.deepEquals(profile.host, host))
    return { kind: "unavailable" as const, reason: "unsupported" as const };
  if (actor.executor) {
    if (
      actor.executor.threadId !== thread ||
      activeAttempt?.attemptId !== actor.executor.attemptId ||
      activeAttempt.instanceId !== actor.executor.executorInstanceId
    )
      return { kind: "unavailable" as const, reason: "expired" as const };
  }
  const requested = new URL(url);
  if (!/^https?:$/.test(requested.protocol) || requested.username || requested.password)
    return { kind: "unavailable" as const, reason: "unsupported" as const };
  if (service && !permitsDevelopmentServiceUrl(service, requested.href))
    return { kind: "unavailable" as const, reason: "serviceChanged" as const };
  const tab = previews.create({
    threadId: thread,
    host,
    hostGeneration,
    profile,
    title: requested.href,
    service,
    owner: actor.executor
      ? {
          kind: "executor",
          instanceId: actor.executor.executorInstanceId,
          attemptId: actor.executor.attemptId,
        }
      : { kind: "unclaimed" },
  });
  return {
    kind: "opened" as const,
    snapshot: tab,
    async load(recheckService: () => Promise<PortService | null>) {
      try {
        const ready = await currentHost.open({ address: tab.address, profile });
        previews.change(tab.address, (snapshot) => ({
          ...snapshot,
          viewport: v.parse(PreviewViewportSchema, ready.viewport),
          stateVersion: previews.nextVersion(snapshot.stateVersion),
        }));
        return await navigatePreview({
          previews,
          address: tab.address,
          controlEpoch: tab.control.epoch,
          requestedUrl: requested.href,
          timeoutMs: PREVIEW_LIMITS.navigationTimeoutMs,
          recheckService,
        });
      } catch (e) {
        // TEMP-DIAG
        const file = process.env.KRAKA_PREVIEW_DIAG;
        if (file)
          require("node:fs").appendFileSync(file, `${new Date().toISOString()} load failed ${e}\n`);
        return previews.change(tab.address, (snapshot) => ({
          ...snapshot,
          availability: "hostDisconnected",
          stateVersion: previews.nextVersion(snapshot.stateVersion),
        }));
      }
    },
  };
}

/** A device loads this tab in its own browser, so no environment host can drive or capture it. */
export function beginDevicePreview({
  previews,
  actor,
  thread,
  service,
  url,
  deviceId,
}: {
  previews: DevelopmentPreviews;
  actor: LocalActor;
  thread: ThreadId;
  service: PortService;
  url: string;
  deviceId: string & v.Brand<"DeviceId">;
}) {
  if (
    actor.executor ||
    !actor.allows("thread.view", { kind: "thread", threadId: thread }) ||
    !actor.allows("workspace.change", { kind: "thread", threadId: thread })
  )
    return { kind: "unavailable" as const, reason: "missingPermission" as const };
  if (
    service.environmentId !== previews.environmentId ||
    service.environmentGeneration !== previews.environmentGeneration ||
    !permitsDevelopmentServiceUrl(service, url)
  )
    return { kind: "unavailable" as const, reason: "serviceChanged" as const };
  const host: PreviewHost = { kind: "deviceBrowser", deviceId };
  const requested = new URL(url);
  const created = previews.create({
    threadId: thread,
    host,
    hostGeneration: previews.nextHostGeneration(),
    profile: {
      environmentId: previews.environmentId,
      host,
      profileId: v.parse(BrowserProfileIdSchema, "default"),
    },
    title: requested.href,
    service,
    owner: { kind: "unclaimed" },
  });
  const navigationId = previews.nextNavigation();
  const snapshot = previews.change(created.address, (current) => ({
    ...current,
    navigation: {
      kind: "loading",
      navigationId,
      requestedUrl: requested.href,
      startedAt: Date.now(),
    },
    stateVersion: previews.nextVersion(current.stateVersion),
  }));
  if (!snapshot) return { kind: "unavailable" as const, reason: "serviceChanged" as const };
  return {
    kind: "opened" as const,
    snapshot,
    /** Only this open's navigation can settle. A later one keeps its own result. */
    settle(
      result:
        | { kind: "success"; accessUrl: string; title: string | null; sampledAt: number }
        | { kind: "loadFailed"; reason: "network" | "timeout"; sampledAt: number },
    ) {
      return previews.change(created.address, (current) => {
        if (
          current.navigation.kind !== "loading" ||
          current.navigation.navigationId !== navigationId
        )
          return current;
        const settled = { navigationId, requestedUrl: requested.href, sampledAt: result.sampledAt };
        return {
          ...current,
          title: result.kind === "success" ? (result.title ?? requested.href) : current.title,
          navigation:
            result.kind === "success"
              ? { kind: "success", ...settled, accessUrl: result.accessUrl }
              : { kind: "loadFailed", ...settled, reason: result.reason },
          stateVersion: previews.nextVersion(current.stateVersion),
        };
      });
    },
  };
}

function matchesServiceAddress(service: PortService, hostname: string) {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const listening = service.listeningAddress;
  if (!listening) return false;
  const wildcard = listening.address === "0.0.0.0" || listening.address === "::";
  const local = host === "localhost" || host.startsWith("127.") || host === "::1";
  if (local) return wildcard || listening.address.startsWith("127.") || listening.address === "::1";
  const ipv4 = v.safeParse(v.pipe(v.string(), v.ipv4()), host);
  const ipv6 = v.safeParse(v.pipe(v.string(), v.ipv6()), host);
  if (!ipv4.success && !ipv6.success) return false;
  if (wildcard) return false;
  return listening.address.toLowerCase() === host;
}

export function permitsDevelopmentServiceUrl(service: PortService, rawUrl: string) {
  try {
    const url = new URL(rawUrl);
    const port = url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80;
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      !url.username &&
      !url.password &&
      port === service.port &&
      matchesServiceAddress(service, url.hostname)
    );
  } catch {
    return false;
  }
}

export async function openPreview(
  input: Parameters<typeof beginPreview>[0] & {
    recheckService: () => Promise<PortService | null>;
  },
) {
  const started = beginPreview(input);
  if (started.kind !== "opened") return started;
  const service = input.service;
  if (service) {
    const current = await input.recheckService();
    if (!input.previews.serviceIsCurrent(service, current)) {
      await input.previews.close(started.snapshot.address);
      return { kind: "unavailable" as const, reason: "serviceChanged" as const };
    }
  }
  const result = await started.load(input.recheckService);
  const snapshot = input.previews.read(started.snapshot.address);
  return snapshot ? { kind: "opened" as const, snapshot } : result;
}

export async function navigatePreview({
  previews,
  address,
  controlEpoch,
  requestedUrl,
  timeoutMs,
  recheckService,
  navigationId: requestedNavigation,
}: {
  previews: DevelopmentPreviews;
  address: PreviewAddress;
  controlEpoch: string & v.Brand<"PreviewControlEpoch">;
  requestedUrl: string;
  timeoutMs: number;
  recheckService: () => Promise<PortService | null>;
  /** The caller's ID for this navigation. Its result is published under the same ID. */
  navigationId?: string & v.Brand<"PreviewNavigationId">;
}) {
  const snapshot = previews.read(address);
  if (!snapshot || snapshot.control.epoch !== controlEpoch)
    return { kind: "rejected" as const, reason: "invalidState" as const };
  const requested = new URL(requestedUrl);
  if (!/^https?:$/.test(requested.protocol) || requested.username || requested.password)
    return { kind: "rejected" as const, reason: "unsupported" as const };
  const expectedService = previews.serviceFor(address);
  if (expectedService && !permitsDevelopmentServiceUrl(expectedService, requested.href))
    return { kind: "rejected" as const, reason: "serviceChanged" as const };
  const navigationId = requestedNavigation ?? previews.nextNavigation();
  const profileId = previews.profileFor(address);
  const host = profileId ? previews.host(address.host, address.hostGeneration, profileId) : null;
  if (!host) return { kind: "rejected" as const, reason: "unsupported" as const };
  const loading = previews.change(address, (current) => ({
    ...current,
    title: requested.href,
    navigation: {
      kind: "loading",
      navigationId,
      requestedUrl: requested.href,
      startedAt: Date.now(),
    },
    stateVersion: previews.nextVersion(current.stateVersion),
  }));
  if (!loading) return { kind: "rejected" as const, reason: "invalidState" as const };
  let currentService: PortService | null = null;
  try {
    currentService = await recheckService();
  } catch {
    currentService = null;
  }
  if (expectedService && !previews.serviceIsCurrent(expectedService, currentService)) {
    previews.change(address, (current) => ({
      ...current,
      navigation: {
        kind: "loadFailed",
        navigationId,
        requestedUrl: requested.href,
        sampledAt: Date.now(),
        reason: "hostUnavailable",
      },
      stateVersion: previews.nextVersion(current.stateVersion),
    }));
    return { kind: "rejected" as const, reason: "serviceChanged" as const };
  }
  const allowedOrigin = requested.origin;
  let result: PreviewLoadResult;
  try {
    result = await host.navigate({
      address,
      navigationId,
      requestedUrl: requested.href,
      timeoutMs,
      allowedOrigin,
    });
  } catch {
    result = { kind: "loadFailed", reason: "hostUnavailable", sampledAt: Date.now() };
  }
  const now = previews.read(address);
  if (!now || now.navigation.kind !== "loading" || now.navigation.navigationId !== navigationId)
    return { kind: "superseded" as const };
  const navigation =
    result.kind === "success"
      ? {
          kind: "success" as const,
          navigationId,
          requestedUrl: requested.href,
          accessUrl: result.accessUrl,
          sampledAt: result.sampledAt,
        }
      : {
          kind: "loadFailed" as const,
          navigationId,
          requestedUrl: requested.href,
          sampledAt: result.sampledAt,
          reason: result.reason,
        };
  const updated = previews.change(address, (current) => ({
    ...current,
    title: result.kind === "success" ? result.title : requested.href,
    navigation,
    stateVersion: previews.nextVersion(current.stateVersion),
  }));
  return updated ? { kind: result.kind, snapshot: updated } : { kind: "superseded" as const };
}

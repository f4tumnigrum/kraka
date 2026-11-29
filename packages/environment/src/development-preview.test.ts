import { expect, test } from "bun:test";
import * as v from "valibot";
import {
  DevelopmentUrlSchema,
  BrowserProfileIdSchema,
  DeviceIdSchema,
  PortServiceSchema,
  EnvironmentGenerationSchema,
  EnvironmentIdSchema,
  HostInstanceIdSchema,
  PreviewControlEpochSchema,
  PreviewHostSchema,
  PreviewNavigationIdSchema,
  PortServiceIdSchema,
  PreviewStateVersionSchema,
  PrincipalIdSchema,
  ThreadIdSchema,
} from "@kraka/protocol";
import {
  DevelopmentPreviews,
  beginDevicePreview,
  navigatePreview,
  observeServices,
  type PreviewLoadingHost,
  type PreviewLoadResult,
} from "./development-preview";

const environmentId = v.parse(EnvironmentIdSchema, "environment");
const environmentGeneration = v.parse(
  EnvironmentGenerationSchema,
  "d244f6ea-aff7-4b14-9129-59858bf19c1a",
);
const threadId = v.parse(ThreadIdSchema, "thread");
const host = v.parse(PreviewHostSchema, { kind: "environmentBrowser" });
const hostGeneration = v.parse(HostInstanceIdSchema, "browser-process");
const profile = {
  environmentId,
  host,
  profileId: v.parse(BrowserProfileIdSchema, "default"),
};

function makePreviews(navigate: PreviewLoadingHost["navigate"]) {
  const previews = new DevelopmentPreviews(environmentId, environmentGeneration);
  const runtime: PreviewLoadingHost = {
    async open() {
      return { viewport: { width: 1024, height: 768 } };
    },
    navigate,
    async resize({ viewport }) {
      return viewport;
    },
    async capture() {
      return { bytes: new Uint8Array([1]), sampledAt: 1 };
    },
    async close() {},
  };
  previews.registerHost(host, hostGeneration, runtime);
  const snapshot = previews.create({
    threadId,
    host,
    hostGeneration,
    profile,
    owner: { kind: "unclaimed" },
    title: "http://127.0.0.1:3000",
    service: null,
    viewport: { width: 1024, height: 768 },
  });
  return { previews, snapshot };
}

test("a late navigation result cannot overwrite a newer navigation", async () => {
  const pending: { navigationId: string; finish: (result: PreviewLoadResult) => void }[] = [];
  const bothStarted = Promise.withResolvers<void>();
  const { previews, snapshot } = makePreviews(({ navigationId }) => {
    const result = Promise.withResolvers<PreviewLoadResult>();
    pending.push({ navigationId, finish: result.resolve });
    if (pending.length === 2) bothStarted.resolve();
    return result.promise;
  });
  const navigate = (path: string) =>
    navigatePreview({
      previews,
      address: snapshot.address,
      controlEpoch: v.parse(PreviewControlEpochSchema, "1"),
      requestedUrl: v.parse(DevelopmentUrlSchema, `http://127.0.0.1:3000${path}`),
      timeoutMs: 10_000,
      recheckService: async () => null,
    });

  const first = navigate("/first");
  const second = navigate("/second");
  await bothStarted.promise;
  expect(pending).toHaveLength(2);
  pending[0]!.finish({
    kind: "success",
    accessUrl: "http://127.0.0.1:3000/first",
    sampledAt: 2,
    title: "first",
  });
  expect(await first).toMatchObject({ kind: "superseded" });
  expect(previews.read(snapshot.address)?.navigation).toMatchObject({
    kind: "loading",
    requestedUrl: "http://127.0.0.1:3000/second",
  });
  pending[1]!.finish({
    kind: "success",
    accessUrl: "http://127.0.0.1:3000/second",
    sampledAt: 3,
    title: "second",
  });
  expect(await second).toMatchObject({ kind: "success", snapshot: { title: "second" } });
}, 30000);

test("a discovered service cannot authorize a different host with the same port", async () => {
  let navigations = 0;
  const service = {
    environmentId,
    environmentGeneration,
    serviceId: v.parse(PortServiceIdSchema, "terminal/1/42/3000"),
    port: 3000,
    process: { pid: 42, startedAt: 99 },
    listeningAddress: { kind: "ipv4" as const, address: "127.0.0.1" },
  };
  const previews = new DevelopmentPreviews(environmentId, environmentGeneration);
  const runtime: PreviewLoadingHost = {
    async open() {
      return { viewport: { width: 1024, height: 768 } };
    },
    async navigate() {
      navigations++;
      return { kind: "loadFailed", reason: "network", sampledAt: 1 };
    },
    async resize({ viewport }) {
      return viewport;
    },
    async capture() {
      return { bytes: new Uint8Array([1]), sampledAt: 1 };
    },
    async close() {},
  };
  previews.registerHost(host, hostGeneration, runtime);
  const snapshot = previews.create({
    threadId,
    host,
    hostGeneration,
    profile,
    owner: { kind: "unclaimed" },
    title: "http://127.0.0.1:3000",
    service,
    viewport: { width: 1024, height: 768 },
  });
  const result = await navigatePreview({
    previews,
    address: snapshot.address,
    controlEpoch: v.parse(PreviewControlEpochSchema, "1"),
    requestedUrl: "http://attacker.test:3000/",
    timeoutMs: 1_000,
    recheckService: async () => service,
  });
  expect(result).toMatchObject({ kind: "rejected", reason: "serviceChanged" });
  expect(navigations).toBe(0);
}, 30000);

test("a read-only viewer leaves the owner and viewport unchanged", () => {
  const { previews, snapshot } = makePreviews(async () => ({
    kind: "loadFailed",
    reason: "network",
    sampledAt: 1,
  }));
  const before = previews.read(snapshot.address);
  const watched = previews.read(snapshot.address);
  expect(watched).toEqual(before);
  expect(watched?.control).toMatchObject({ epoch: "1", owner: { kind: "unclaimed" } });
  expect(watched?.viewport).toEqual({ width: 1024, height: 768 });
}, 30000);

test("host restart invalidates its tabs and advances their state version", () => {
  const { previews, snapshot } = makePreviews(async () => ({
    kind: "loadFailed",
    reason: "network",
    sampledAt: 1,
  }));
  previews.removeHost(host, hostGeneration);
  expect(previews.read(snapshot.address)).toMatchObject({
    availability: "hostDisconnected",
    stateVersion: v.parse(PreviewStateVersionSchema, "2"),
  });
  expect(previews.hostGeneration(host)).toBeNull();
}, 30000);

test("listener discovery keeps unavailable process ownership scoped to the requested thread", () => {
  const observed = observeServices({
    actor: {
      id: v.parse(PrincipalIdSchema, "viewer"),
      environmentId,
      allows: (permission, target) =>
        permission === "thread.view" && target.kind === "thread" && target.threadId === threadId,
    },
    thread: threadId,
    registrations: [],
    osListeners: [{ port: 3000, address: null, process: { pid: 42, startedAt: 99 } }],
    sampledAt: 100,
    environmentId,
    environmentGeneration,
  });
  expect(observed).toHaveLength(1);
  expect(observed[0]).toMatchObject({
    port: 3000,
    listeningAddress: null,
    ownership: { kind: "unverified", reason: "registrationMissing" },
    service: null,
    web: "unverified",
  });
}, 30000);

test("a device-loaded tab starts unclaimed and settles only its own navigation", () => {
  const { previews, snapshot: environmentTab } = makePreviews(async () => ({
    kind: "success",
    accessUrl: "http://127.0.0.1:3000/",
    sampledAt: 1,
    title: "environment",
  }));
  const deviceId = v.parse(DeviceIdSchema, "phone");
  const service = v.parse(PortServiceSchema, {
    environmentId,
    environmentGeneration,
    serviceId: "service",
    port: 3000,
    process: { pid: 7201, startedAt: 1795737599000 },
    listeningAddress: { kind: "ipv4", address: "127.0.0.1" },
  });
  const input = { previews, thread: threadId, service, url: "http://localhost:3000/a", deviceId };
  const actor = (permissions: string[]) => ({
    id: v.parse(PrincipalIdSchema, "device"),
    environmentId,
    allows: (permission: string) => permissions.includes(permission),
  });
  expect(beginDevicePreview({ ...input, actor: actor(["thread.view"]) })).toEqual({
    kind: "unavailable",
    reason: "missingPermission",
  });
  const owner = actor(["thread.view", "workspace.change"]);
  expect(
    beginDevicePreview({ ...input, actor: owner, url: "http://127.0.0.1:3001/other-port" }),
  ).toEqual({ kind: "unavailable", reason: "serviceChanged" });
  expect(previews.list(threadId)).toEqual([environmentTab]);
  const opened = beginDevicePreview({ ...input, actor: owner });
  if (opened.kind !== "opened") throw Error("Expected a device-loaded tab");
  expect(opened.snapshot).toMatchObject({
    address: { host: { kind: "deviceBrowser", deviceId } },
    profile: { host: { kind: "deviceBrowser", deviceId }, profileId: "default" },
    control: { epoch: "1", owner: { kind: "unclaimed" } },
    navigation: { kind: "loading", requestedUrl: "http://localhost:3000/a" },
    stateVersion: "2",
  });
  expect(opened.snapshot.address.hostGeneration).not.toBe(environmentTab.address.hostGeneration);
  const loaded = opened.settle({
    kind: "success",
    accessUrl: "https://p-0123.kraka.test:8444/a",
    title: null,
    sampledAt: 5,
  });
  expect(loaded).toMatchObject({
    stateVersion: "3",
    title: "http://localhost:3000/a",
    navigation: { kind: "success", accessUrl: "https://p-0123.kraka.test:8444/a", sampledAt: 5 },
  });
  expect(opened.settle({ kind: "loadFailed", reason: "timeout", sampledAt: 9 })).toEqual(loaded);
  expect(previews.read(environmentTab.address)).toEqual(environmentTab);
}, 30000);

test("a failed navigation reports the ID its caller chose", async () => {
  const { previews, snapshot } = makePreviews(async () => ({
    kind: "loadFailed",
    reason: "network",
    sampledAt: 7,
  }));
  const navigationId = v.parse(PreviewNavigationIdSchema, "nav-71");
  const result = await navigatePreview({
    previews,
    address: snapshot.address,
    controlEpoch: snapshot.control.epoch,
    requestedUrl: "http://127.0.0.1:3000/raw",
    timeoutMs: 10_000,
    recheckService: async () => null,
    navigationId,
  });
  expect(result).toMatchObject({
    kind: "loadFailed",
    snapshot: {
      navigation: { kind: "loadFailed", navigationId, reason: "network", sampledAt: 7 },
    },
  });
}, 30000);

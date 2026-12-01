import { expect, test } from "bun:test";
import * as v from "valibot";
import { DESKTOP_IPC } from "./desktop-ipc";
import {
  DesktopPortMappingSchema,
  PortAuthorizationTicketSchema,
  PortObservationSchema,
  PortServiceSchema,
  PortUrlProbeResultSchema,
  matchesPortService,
} from "./ports";
import {
  BrowserProfileSchema,
  BrowserProfilesSchema,
  PREVIEW_LIMITS,
  PreviewActSchema,
  PreviewActionResultSchema,
  PreviewAddressSchema,
  PreviewElementReferenceSchema,
  PreviewObservationSchema,
  PreviewReadSchema,
  PreviewTabSnapshotSchema,
  PreviewWaitSchema,
  isCurrentPreviewElement,
  previewActionElements,
} from "./preview";
import { hasMethodPermissions } from "./requests/define";
import { EXECUTOR_TOOL_METHODS, REQUEST_METHODS } from "./requests/request-methods";
import { CommandReceiptSchema } from "./requests/request-results";

const generation = "d244f6ea-aff7-4b14-9129-59858bf19c1a";
const address = {
  environmentId: "environment",
  environmentGeneration: generation,
  threadId: "thread",
  host: { kind: "environmentBrowser" },
  hostGeneration: "browser-process",
  tabId: "c0596ed5-4886-43cb-8733-54cc228fd0c4",
};
const profile = {
  environmentId: "environment",
  host: { kind: "environmentBrowser" },
  profileId: "default",
  name: "Default",
  storage: { kind: "persistent", partition: "environment-default" },
};
const service = {
  environmentId: "environment",
  environmentGeneration: generation,
  serviceId: "development-service",
  port: 3000,
  process: { pid: 7201, startedAt: 100 },
};

test("a listener remains web-unverified until an explicit configured URL responds", () => {
  const observed = {
    environmentId: "environment",
    environmentGeneration: generation,
    port: 3000,
    listeningAddress: { kind: "ipv4", address: "127.0.0.1" },
    observedAt: 101,
    kind: "listening",
    ownership: { kind: "unverified", reason: "registrationMissing" },
    service: null,
    web: "unverified",
  };
  expect(v.safeParse(PortObservationSchema, observed).success).toBe(true);
  expect(v.safeParse(PortObservationSchema, { ...observed, web: "reachable" }).success).toBe(false);
  expect(
    v.safeParse(PortUrlProbeResultSchema, {
      environmentId: "environment",
      projectId: "project",
      configuredUrl: "http://localhost:3000/health",
      checkedAt: 102,
      result: { kind: "responded", status: 503 },
    }).success,
  ).toBe(true);
  expect(
    v.safeParse(PortObservationSchema, {
      ...observed,
      ownership: {
        kind: "verified",
        projectId: "project",
        threadId: "thread",
        serviceId: "service",
        process: { pid: 7201 },
        registration: { kind: "developmentProcess" },
      },
    }).success,
  ).toBe(false);
});

test("reusing the same PID or port cannot preserve a replaced service identity", () => {
  const expected = v.parse(PortServiceSchema, service);
  expect(matchesPortService(expected, v.parse(PortServiceSchema, service))).toBe(true);
  for (const replacement of [
    { ...service, environmentId: "other-environment" },
    { ...service, environmentGeneration: "d244f6ea-aff7-4b14-9129-59858bf19c1b" },
    { ...service, process: { pid: 7201, startedAt: 200 } },
    { ...service, serviceId: "replacement-service" },
  ])
    expect(matchesPortService(expected, v.parse(PortServiceSchema, replacement))).toBe(false);
});

test("desktop forwarding accepts a service-bound ticket and returns its actual loopback port", () => {
  const ticket = {
    id: "ticket",
    token: "A".repeat(43),
    deviceId: "desktop",
    connectionId: "connection",
    service,
    issuedAt: 100,
    expiresAt: 60_100,
  };
  expect(v.safeParse(DESKTOP_IPC.forwardDevelopmentPort.input, { ticket }).success).toBe(true);
  expect(
    v.safeParse(PortAuthorizationTicketSchema, {
      ...ticket,
      service: { ...service, host: "other-host" },
    }).success,
  ).toBe(false);
  const { connectionId, ...unbound } = ticket;
  expect(connectionId).toBe("connection");
  expect(v.safeParse(PortAuthorizationTicketSchema, unbound).success).toBe(false);
  const mapping = {
    id: "mapping",
    deviceId: "desktop",
    desktopInstanceId: "desktop-process",
    service,
    localHost: "127.0.0.1",
    localPort: 49152,
    createdAt: 102,
    state: { kind: "active" },
  };
  expect(
    v.parse(DESKTOP_IPC.forwardDevelopmentPort.result, { kind: "forwarded", mapping }),
  ).toMatchObject({ mapping: { localPort: 49152 } });
  expect(v.safeParse(DesktopPortMappingSchema, { ...mapping, localHost: "0.0.0.0" }).success).toBe(
    false,
  );
  expect(
    v.safeParse(DESKTOP_IPC.stopDevelopmentPortMapping.input, {
      environmentId: "environment",
      mappingId: "mapping",
    }).success,
  ).toBe(true);
});

test("preview state keeps loading, visibility, availability and control independent", () => {
  const snapshot = {
    address,
    stateVersion: "1",
    title: "http://localhost:3000",
    profile,
    availability: "available",
    visibility: "hidden",
    navigation: {
      kind: "loadFailed",
      navigationId: "navigation",
      requestedUrl: "http://localhost:3000",
      sampledAt: 100,
      reason: "network",
    },
    control: {
      epoch: "3",
      owner: { kind: "human", deviceId: "phone", connectionId: "connection" },
    },
  };
  const { name, storage, ...identity } = profile;
  expect(name).toBe("Default");
  expect(storage.kind).toBe("persistent");
  const decoded = v.parse(PreviewTabSnapshotSchema, { ...snapshot, profile: identity });
  expect(decoded.navigation.kind).toBe("loadFailed");
  expect(decoded.availability).toBe("available");
  expect(v.safeParse(PreviewAddressSchema, { ...address, tabId: "old-tab" }).success).toBe(false);
});

test("element dispatch rejects replaced hosts, documents, snapshots and control epochs", () => {
  const reference = v.parse(PreviewElementReferenceSchema, {
    address,
    navigationId: "navigation",
    snapshotId: "snapshot",
    controlEpoch: "1",
    elementId: "button",
  });
  expect(isCurrentPreviewElement(reference, reference)).toBe(true);
  for (const changed of [
    {
      ...reference,
      address: v.parse(PreviewAddressSchema, { ...address, environmentId: "other" }),
    },
    {
      ...reference,
      address: v.parse(PreviewAddressSchema, {
        ...address,
        environmentGeneration: "d244f6ea-aff7-4b14-9129-59858bf19c1b",
      }),
    },
    {
      ...reference,
      address: v.parse(PreviewAddressSchema, { ...address, hostGeneration: "new-process" }),
    },
    {
      ...reference,
      address: v.parse(PreviewAddressSchema, {
        ...address,
        host: { kind: "desktopBrowser", deviceId: "desktop" },
      }),
    },
    v.parse(PreviewElementReferenceSchema, { ...reference, navigationId: "next-navigation" }),
    v.parse(PreviewElementReferenceSchema, { ...reference, snapshotId: "next-snapshot" }),
    v.parse(PreviewElementReferenceSchema, { ...reference, controlEpoch: "3" }),
  ])
    expect(isCurrentPreviewElement(reference, changed)).toBe(false);
});

test("conditional waits require at least one condition and leave the ten-second default unsigned", () => {
  const wait = {
    commandId: "wait",
    address,
    navigationId: "navigation",
    conditions: [
      { kind: "text", text: "Ready" },
      { kind: "url", url: "http://localhost:3000/ready" },
    ],
  };
  // The receiver applies the default. A parsed request stays byte for byte what its sender signed.
  expect(v.parse(PreviewWaitSchema, wait)).toEqual(wait as never);
  expect(PREVIEW_LIMITS.conditionWaitTimeoutMs).toBe(10_000);
  expect(v.safeParse(PreviewWaitSchema, { ...wait, conditions: [] }).success).toBe(false);
  expect(v.parse(PreviewWaitSchema, { ...wait, timeoutMs: 10_001 }).timeoutMs).toBe(10_001);
  expect(v.safeParse(PreviewWaitSchema, { ...wait, timeoutMs: 0 }).success).toBe(false);
});

test("profile records bind environment and loading host and keep incognito ephemeral", () => {
  expect(v.safeParse(BrowserProfileSchema, profile).success).toBe(true);
  expect(
    v.safeParse(BrowserProfileSchema, {
      ...profile,
      storage: { kind: "ephemeral", incognito: true },
    }).success,
  ).toBe(true);
  expect(
    v.safeParse(BrowserProfileSchema, {
      ...profile,
      storage: { ...profile.storage, incognito: true },
    }).success,
  ).toBe(false);
  expect(
    v.safeParse(BrowserProfileSchema, { ...profile, host: { kind: "desktopBrowser" } }).success,
  ).toBe(false);
  expect(v.safeParse(BrowserProfileSchema, { ...profile, name: "x".repeat(49) }).success).toBe(
    false,
  );
  expect(v.safeParse(BrowserProfileSchema, { ...profile, cookies: [] }).success).toBe(false);
  expect(
    v.safeParse(
      BrowserProfilesSchema,
      Array.from({ length: 25 }, () => profile),
    ).success,
  ).toBe(false);
});

const reference = {
  address,
  navigationId: "navigation",
  snapshotId: "snapshot",
  controlEpoch: "4",
  elementId: "e1",
};

test("an observation carries references, UTC sample times and a screenshot by content reference", () => {
  const observation = {
    address,
    navigationId: "navigation",
    controlEpoch: "4",
    sampledAt: 1_700_000_000_000,
    dialog: null,
    text: { value: "Ready", truncated: false, sampledAt: 1_700_000_000_001 },
    controls: {
      snapshotId: "snapshot",
      truncated: false,
      sampledAt: 1_700_000_000_002,
      elements: [
        {
          reference,
          tag: "button",
          role: null,
          name: "Counter",
          text: "Count 0",
          value: null,
          enabled: true,
          visible: true,
        },
      ],
    },
    diagnostics: [{ type: "console", text: "ready", sampledAt: 1_700_000_000_003 }],
    screenshot: {
      content: "transfer",
      mediaType: "image/png",
      width: 800,
      height: 600,
      byteLength: 4_096,
      capturedAt: 1_700_000_000_004,
    },
    unavailable: [],
  };
  expect(v.safeParse(PreviewObservationSchema, observation).success).toBe(true);
  // A picture is a reference to content, never bytes inside the observation.
  expect(
    v.safeParse(PreviewObservationSchema, {
      ...observation,
      screenshot: { ...observation.screenshot, bytes: "AAAA" },
    }).success,
  ).toBe(false);
  expect(
    v.safeParse(PreviewObservationSchema, {
      ...observation,
      diagnostics: [{ type: "console", text: "ready" }],
    }).success,
  ).toBe(false);
  expect(
    v.safeParse(PreviewReadSchema, { address, navigationId: "navigation", parts: [] }).success,
  ).toBe(false);
  expect(
    v.safeParse(PreviewReadSchema, { address, navigationId: "navigation", parts: ["video"] })
      .success,
  ).toBe(false);
});

test("every action is a discriminated write bound to an address, navigation and control epoch", () => {
  const act = (action: unknown) =>
    v.safeParse(PreviewActSchema, {
      address,
      navigationId: "navigation",
      controlEpoch: "4",
      action,
    });
  const actions = [
    { kind: "click", element: reference },
    { kind: "type", element: reference, text: "Ada" },
    { kind: "select", element: reference, values: ["blue"] },
    { kind: "drag", from: reference, to: { ...reference, elementId: "e2" } },
    { kind: "dialog", dialogId: "dialog", response: "accept", promptText: "Ada" },
    { kind: "evaluate", expression: "document.title" },
  ];
  for (const action of actions) expect(act(action).success).toBe(true);
  expect(act({ kind: "click" }).success).toBe(false);
  expect(act({ kind: "select", element: reference, values: [] }).success).toBe(false);
  expect(act({ kind: "dialog", dialogId: "dialog", response: "ignore" }).success).toBe(false);
  expect(act({ kind: "evaluate", expression: "" }).success).toBe(false);
  expect(act({ kind: "scroll", element: reference }).success).toBe(false);
  const drag = v.parse(PreviewActSchema, {
    address,
    navigationId: "navigation",
    controlEpoch: "4",
    action: actions[3],
  }).action;
  expect(previewActionElements(drag).map((element) => element.elementId)).toEqual(["e1", "e2"]);
  expect(
    v.safeParse(PreviewActionResultSchema, {
      effect: "evaluationFailed",
      action: "evaluate",
      sampledAt: 1,
      error: { name: "TypeError", message: "no" },
    }).success,
  ).toBe(true);
  expect(
    v.safeParse(PreviewActionResultSchema, { effect: "unknown", action: "click", sampledAt: 1 })
      .success,
  ).toBe(true);
  expect(PREVIEW_LIMITS.unknownActionRetries).toBe(0);
});

test("samples and waits need thread.view, and a write needs workspace.change as well", () => {
  const view = new Set(["thread.view"] as const);
  const change = new Set(["thread.view", "workspace.change"] as const);
  expect(hasMethodPermissions(REQUEST_METHODS.readPreview, view)).toBe(true);
  expect(hasMethodPermissions(REQUEST_METHODS.waitForPreview, view)).toBe(true);
  expect(hasMethodPermissions(REQUEST_METHODS.actOnPreview, view)).toBe(false);
  expect(hasMethodPermissions(REQUEST_METHODS.actOnPreview, change)).toBe(true);
  expect(hasMethodPermissions(REQUEST_METHODS.takePreviewControl, view)).toBe(false);
  expect(EXECUTOR_TOOL_METHODS["preview.read"]).toBe(REQUEST_METHODS.readPreview);
  expect(EXECUTOR_TOOL_METHODS["preview.act"]).toBe(REQUEST_METHODS.actOnPreview);
  expect(EXECUTOR_TOOL_METHODS["preview.wait"]).toBe(REQUEST_METHODS.waitForPreview);
  // A stale write is refused with the control the tab has now.
  expect(
    v.safeParse(CommandReceiptSchema, {
      kind: "rejected",
      commandId: "click",
      failure: {
        kind: "previewRefused",
        reason: "controlChanged",
        control: {
          epoch: "6",
          owner: { kind: "executor", instanceId: "primary", attemptId: "attempt" },
        },
      },
    }).success,
  ).toBe(true);
});

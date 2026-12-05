import { expect, test } from "bun:test";
import {
  DeviceInvitationSchema,
  DeviceSummarySchema,
  PendingApplicationSchema,
  ReachStateSchema,
} from "@kraka/protocol";
import * as v from "valibot";
import {
  applicantOf,
  deviceOf,
  inviteFrom,
  listedDevices,
  ownOf,
  reachOf,
} from "../src/platform/live/device-admin";

const identity = { id: "studio", publicKey: "A".repeat(87), keyVersion: 1 };

function reach(tailscale: Record<string, unknown>) {
  return v.parse(ReachStateSchema, {
    origins: [{ origin: "http://127.0.0.1:4100", via: "loopback" }],
    tailscale: {
      enabled: true,
      phase: "off",
      version: null,
      dnsName: null,
      origin: null,
      missing: [],
      checkedAt: null,
      ...tailscale,
    },
  });
}

test("a listed device keeps its name, platform, presence and a retired address", () => {
  const device = deviceOf(
    v.parse(DeviceSummarySchema, {
      deviceId: "phone",
      label: "Ada's iPhone",
      role: "paired",
      platform: "ios",
      browser: "safari",
      createdAt: 10,
      lastSeenAt: 20,
      keyId: "phone-key",
      keyState: { kind: "usable", expiresAt: 99 },
      renewalPending: false,
      online: false,
      current: false,
      pairedThrough: null,
      addressRetired: true,
    }),
  );
  expect(device).toEqual({
    id: "phone",
    name: "Ada's iPhone",
    platform: { system: "ios", app: "safari" },
    self: false,
    owner: false,
    online: false,
    lastSeenAt: 20,
    pairedAt: 10,
    needsPairing: true,
  });
});

test("an application carries the code the owner compares", () => {
  const applicant = applicantOf(
    v.parse(PendingApplicationSchema, {
      inviteId: "invite",
      requestId: "request",
      deviceId: "tablet",
      target: { kind: "environment", environmentId: "studio" },
      permissions: ["thread.view"],
      confirmationCode: "482913",
      label: "Chrome on Android",
      platform: "android",
      browser: "chrome",
      appliedAt: 5,
      expiresAt: 600_005,
      state: "waiting",
    }),
  );
  expect(applicant).toEqual({
    requestId: "request",
    inviteId: "invite",
    name: "Chrome on Android",
    platform: { system: "android", app: "chrome" },
    code: "482913",
    at: 5,
  });
});

test("the first missing Tailscale prerequisite becomes the one next step", () => {
  expect(reachOf(reach({ phase: "serving", origin: "https://box.tail.ts.net" }))).toMatchObject({
    state: "on",
    origin: "https://box.tail.ts.net",
  });
  expect(reachOf(reach({ enabled: false }))).toMatchObject({ state: "off", missing: null });
  expect(
    reachOf(
      reach({
        enabled: false,
        phase: "off",
        missing: [
          {
            prerequisite: "binary",
            detail: "Tailscale is not installed.",
            nextStep: "Install Tailscale.",
          },
        ],
      }),
    ),
  ).toMatchObject({
    state: "unavailable",
    missing: "install",
    url: "https://tailscale.com/download",
  });
  expect(
    reachOf(
      reach({
        phase: "unavailable",
        missing: [
          { prerequisite: "login", detail: "Logged out.", nextStep: "Run `tailscale up`." },
          { prerequisite: "https", detail: "Off.", nextStep: "Turn on HTTPS." },
        ],
      }),
    ),
  ).toMatchObject({ state: "unavailable", missing: "signIn", command: "tailscale up" });
  expect(
    reachOf(
      reach({
        phase: "refused",
        missing: [{ prerequisite: "noFunnel", detail: "Funnel is on.", nextStep: "Turn it off." }],
      }),
    ),
  ).toMatchObject({ state: "unavailable", missing: "other", detail: "Funnel is on." });
  expect(reachOf(reach({ phase: "ready" })).state).toBe("starting");
});

test("an invitation link uses the first address the daemon returns, never the page, and none when it returns none", () => {
  const invitation = v.parse(DeviceInvitationSchema, {
    inviteId: "invite",
    target: { kind: "environment", environmentId: "studio" },
    expiresAt: 1_000,
    identity,
    origins: [
      { origin: "https://box.tail.ts.net", via: "tailscale" },
      { origin: "http://127.0.0.1:4100", via: "loopback" },
    ],
  });
  const original = Object.getOwnPropertyDescriptor(globalThis, "location");
  Object.defineProperty(globalThis, "location", {
    value: { origin: "kraka-app://ui" },
    configurable: true,
    writable: true,
  });
  try {
    const tailnet = inviteFrom(invitation);
    expect(tailnet.reach).toBe("tailnet");
    expect(tailnet.link?.startsWith("https://box.tail.ts.net/#")).toBe(true);
    expect(tailnet.link).not.toContain("projectId");
    expect(tailnet.link).not.toContain("kraka-app");
    const loopback = inviteFrom({ ...invitation, origins: invitation.origins.slice(1) });
    expect(loopback.reach).toBe("loopback");
    expect(loopback.link?.startsWith("http://127.0.0.1:4100/#")).toBe(true);
    expect(inviteFrom({ ...invitation, origins: [] }).link).toBeNull();
  } finally {
    if (original === undefined) Reflect.deleteProperty(globalThis, "location");
    else Object.defineProperty(globalThis, "location", original);
  }
});

test("a revoked device is left out of the listed devices", () => {
  const summary = (deviceId: string, keyState: unknown) =>
    v.parse(DeviceSummarySchema, {
      deviceId,
      label: deviceId,
      role: "paired",
      platform: "ios",
      browser: "safari",
      createdAt: 10,
      lastSeenAt: 20,
      keyId: `${deviceId}-key`,
      keyState,
      renewalPending: false,
      online: false,
      current: false,
      pairedThrough: null,
      addressRetired: false,
    });
  expect(
    listedDevices([
      summary("kept", { kind: "usable", expiresAt: 99 }),
      summary("gone", { kind: "revoked", revokedAt: 50 }),
    ]).map((device) => device.id),
  ).toEqual(["kept"]);
});

test("this device's own row comes from its registration and says whether Kraka is told", () => {
  const state = {
    session: { generation: 1, phase: "opening" as const },
    environment: { id: "studio" as never },
    local: false,
    permissions: [],
    project: null,
    reconnecting: false,
    pairing: null,
  };
  expect(ownOf(state, null, true)).toBeNull();
  expect(
    ownOf(
      {
        ...state,
        device: { deviceId: "tablet", label: null, keyExpiresAt: 99, environmentWide: true },
      },
      { system: "ipad", app: "safari" },
      false,
    ),
  ).toEqual({
    name: "",
    platform: { system: "ipad", app: "safari" },
    pairedAt: null,
    keyExpiresAt: 99,
    renews: true,
    notifies: false,
  });
});

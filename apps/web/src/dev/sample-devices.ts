import { Refusal, cleanDeviceName, inviteLink, inviteOrigin } from "@kraka/interface-core";
import { Store } from "../lib/store";
import type {
  DeviceApplicant,
  DeviceEntry,
  DevicesClient,
  DevicesView,
  PairingClient,
  PairingView,
  TailscaleReach,
} from "../platform/contract";
import type { SampleFlags, SampleReach } from "./sample-flags";
import type { Timers } from "./sample-thread";

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;
const tailnet = "https://kraka-box.tail4e2a.ts.net";
const identity = {
  id: "env_01JD4W8Q2X3Y5Z7A9B1C3E5G7H",
  publicKey: "BHr4c2Vh0mE9kq1sJx7Lw3Yp8Nf5Tz6Ud2Ga0Ri4Vb1Xc9Oe3Mn7Kl5Pq2Sw8Jy",
  keyVersion: 1,
};

function reachOf(reach: SampleReach): TailscaleReach {
  const quiet = { missing: null, command: null, url: null, origin: null, detail: null } as const;
  switch (reach) {
    case "on":
      return { ...quiet, state: "on", origin: tailnet };
    case "starting":
      return { ...quiet, state: "starting" };
    case "install":
      return {
        ...quiet,
        state: "unavailable",
        missing: "install",
        url: "https://tailscale.com/download",
      };
    case "signIn":
      return { ...quiet, state: "unavailable", missing: "signIn", command: "tailscale up" };
    case "certificates":
      return {
        ...quiet,
        state: "unavailable",
        missing: "certificates",
        url: "https://login.tailscale.com/admin/dns",
      };
    case "unavailable":
      return {
        ...quiet,
        state: "unavailable",
        missing: "other",
        detail: "Funnel is on for this machine; turn it off to serve privately.",
      };
    case "off":
      return { ...quiet, state: "off" };
  }
}

function seedDevices(now: number, owner: boolean): DeviceEntry[] {
  return [
    {
      id: "dev_owner",
      name: "Chrome on Mac",
      platform: { system: "mac", app: "chrome" },
      self: owner,
      owner: true,
      online: true,
      lastSeenAt: now,
      pairedAt: now - 40 * day,
      needsPairing: false,
    },
    {
      id: "dev_iphone",
      name: "Ada's iPhone",
      platform: { system: "iphone", app: "safari" },
      self: false,
      owner: false,
      online: true,
      lastSeenAt: now - 2 * minute,
      pairedAt: now - 12 * day,
      needsPairing: false,
    },
    {
      id: "dev_ipad",
      name: "Safari on iPad",
      platform: { system: "ipad", app: "safari" },
      self: !owner,
      owner: false,
      online: !owner,
      lastSeenAt: now - 3 * hour,
      pairedAt: now - 9 * day,
      needsPairing: false,
    },
    {
      id: "dev_linux",
      name: "Firefox on Linux",
      platform: { system: "linux", app: "firefox" },
      self: false,
      owner: false,
      online: false,
      lastSeenAt: now - 2 * day,
      pairedAt: now - 30 * day,
      needsPairing: true,
    },
  ];
}

const applicants: readonly Omit<DeviceApplicant, "inviteId" | "at">[] = [
  {
    requestId: "req_android",
    name: "Chrome on Android",
    platform: { system: "android", app: "chrome" },
    code: "482913",
  },
  {
    requestId: "req_windows",
    name: "Edge on Windows",
    platform: { system: "windows", app: "edge" },
    code: "305718",
  },
];

export function sampleDevices(flags: SampleFlags, timers: Timers): DevicesClient {
  const now = Date.now();
  const page =
    (globalThis as { location?: { origin: string } }).location?.origin ?? "http://127.0.0.1:4100";
  let serial = 0;
  const linkFor = (inviteId: string, reach: TailscaleReach) => {
    const origin = inviteOrigin(page, reach.state === "on" ? reach.origin : null);
    return { link: inviteLink(origin.origin, identity, inviteId, null), reach: origin.kind };
  };
  const startingReach = reachOf(flags.reach);
  const firstInvite =
    flags.devices === "quiet"
      ? []
      : [
          {
            id: "inv_sample_1",
            ...linkFor("inv_sample_1", startingReach),
            expiresAt: now + 9 * minute + 20_000,
          },
        ];
  const waiting =
    flags.devices === "applicant"
      ? applicants.slice(0, 1)
      : flags.devices === "applicants"
        ? applicants
        : [];
  const state = new Store<DevicesView>({
    ready: true,
    devices: seedDevices(now, flags.owner),
    applicants: waiting.map((held, index) => ({
      ...held,
      inviteId: "inv_sample_1",
      at: now - (index + 1) * 20_000,
    })),
    invites: firstInvite,
    reach: flags.owner ? startingReach : null,
    fullAccess: flags.owner ? true : null,
    own: flags.owner
      ? null
      : {
          name: "Safari on iPad",
          platform: { system: "ipad", app: "safari" },
          pairedAt: now - 9 * day,
          keyExpiresAt: now + 21 * day,
          renews: true,
          notifies: true,
        },
    idle: flags.owner ? { minutes: 15 } : null,
  });
  const patch = (change: (view: DevicesView) => DevicesView) => {
    state.set(change(state.get()));
  };
  const later = (ms: number) =>
    new Promise<void>((resolve) => {
      timers.set(resolve, ms);
    });
  const owner = () => {
    if (!flags.owner) throw new Refusal("err.access.permission_denied");
  };
  return {
    state,
    watch: () => () => undefined,
    invite: async () => {
      owner();
      await later(250);
      serial += 1;
      const id = `inv_sample_${String(serial + 1)}`;
      const invite = {
        id,
        ...linkFor(id, state.get().reach ?? startingReach),
        expiresAt: Date.now() + 10 * minute,
      };
      patch((view) => ({ ...view, invites: [invite] }));
      if (flags.devices === "arriving" || flags.devices === "quiet") {
        timers.set(() => {
          const [first] = applicants;
          if (first === undefined || state.get().invites.every((held) => held.id !== id)) return;
          patch((view) => ({
            ...view,
            applicants: [{ ...first, inviteId: id, at: Date.now() }],
          }));
        }, 6_000);
      }
      return invite;
    },
    cancelInvite: async (inviteId) => {
      owner();
      patch((view) => ({
        ...view,
        invites: view.invites.filter((held) => held.id !== inviteId),
        applicants: view.applicants.filter((held) => held.inviteId !== inviteId),
      }));
    },
    allow: async (requestId) => {
      owner();
      await later(400);
      const found = state.get().applicants.find((held) => held.requestId === requestId);
      if (found === undefined) throw new Refusal("err.generic.expired");
      patch((view) => ({
        ...view,
        applicants: view.applicants.filter((held) => held.requestId !== requestId),
        invites: view.invites.filter((held) => held.id !== found.inviteId),
        devices: [
          ...view.devices,
          {
            id: `dev_${requestId}`,
            name: found.name ?? "Device",
            platform: found.platform,
            self: false,
            owner: false,
            online: true,
            lastSeenAt: Date.now(),
            pairedAt: Date.now(),
            needsPairing: false,
          },
        ],
      }));
    },
    decline: async (requestId) => {
      owner();
      await later(250);
      patch((view) => ({
        ...view,
        applicants: view.applicants.filter((held) => held.requestId !== requestId),
      }));
    },
    rename: async (deviceId, name) => {
      const clean = cleanDeviceName(name);
      if (clean === null) throw new Refusal("err.proto.invalid_params", { path: "name" });
      patch((view) => ({
        ...view,
        devices: view.devices.map((held) =>
          held.id === deviceId ? { ...held, name: clean } : held,
        ),
      }));
    },
    revoke: async (deviceId) => {
      owner();
      await later(300);
      patch((view) => ({ ...view, devices: view.devices.filter((held) => held.id !== deviceId) }));
    },
    setReach: async (on) => {
      owner();
      patch((view) => ({ ...view, reach: reachOf(on ? "starting" : "off") }));
      await later(on ? 1_200 : 300);
      const reach = reachOf(on ? "on" : "off");
      patch((view) => ({
        ...view,
        reach,
        invites: view.invites.map((held) => ({ ...held, ...linkFor(held.id, reach) })),
      }));
    },
    setFullAccess: async (on) => {
      owner();
      patch((view) => ({ ...view, fullAccess: on }));
    },
    forgetSelf: async () => {
      await later(300);
      patch((view) => ({ ...view, own: null }));
    },
    setIdleExit: async (minutes) => {
      owner();
      patch((view) => ({ ...view, idle: view.idle === null ? null : { minutes } }));
    },
  };
}

export function samplePairing(flags: SampleFlags): PairingClient | undefined {
  const stage = flags.pairing;
  if (stage === null) return undefined;
  const base: PairingView = {
    stage: "identify",
    environmentId: identity.id,
    publicKey: identity.publicKey,
    invited: true,
    code: null,
    waiting: false,
    problem: null,
    trouble: null,
    platform: { system: "iphone", app: "safari" },
    start: null,
  };
  const views: Readonly<Record<NonNullable<SampleFlags["pairing"]>, PairingView>> = {
    identify: base,
    starting: { ...base, stage: null, invited: false, start: { phase: "starting", detail: null } },
    startFailed: {
      ...base,
      stage: null,
      invited: false,
      start: {
        phase: "failed",
        detail: "kraka: the state directory is not private (mode 0755 on ~/.kraka)",
      },
    },
    request: { ...base, stage: "request" },
    approve: { ...base, stage: "approve", code: "482913" },
    waiting: { ...base, stage: "approve", code: "482913", waiting: true },
    offline: { ...base, trouble: "offline", problem: "local.client.offline" },
    reconnecting: { ...base, stage: "approve", code: "482913", trouble: "reconnecting" },
    outdated: { ...base, trouble: "outdated", problem: "err.proto.unavailable" },
    identityChanged: {
      ...base,
      trouble: "identityChanged",
      problem: "local.client.identity_changed",
    },
    expired: { ...base, stage: "approve", trouble: "expired", problem: "err.generic.expired" },
    declined: { ...base, stage: "approve", trouble: "declined", problem: "err.generic.final" },
    revoked: {
      ...base,
      stage: "request",
      invited: false,
      trouble: "revoked",
      problem: "err.auth.device_revoked",
    },
    keyExpired: {
      ...base,
      stage: "request",
      invited: false,
      trouble: "keyExpired",
      problem: "err.auth.device_expired",
    },
    unknownDevice: {
      ...base,
      stage: "request",
      invited: false,
      trouble: "unknownDevice",
      problem: "local.client.needs_pairing",
    },
    other: { ...base, trouble: "other", problem: "err.generic.final" },
  };
  const state = new Store<PairingView>(views[stage]);
  return {
    state,
    offer: () => true,
    proceed: async () => {
      const current = state.get();
      if (current.stage === "identify") state.set(views.request);
      else if (current.stage === "request") state.set(views.waiting);
    },
    cancel: () => undefined,
    restart: async () => {
      state.set(views.identify);
    },
    retry: () => {
      state.set(views.identify);
    },
  };
}

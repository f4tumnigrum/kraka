import {
  type DevicePlatform,
  type ProjectAccess,
  cleanDeviceName,
  inviteLink,
  inviteOrigin,
  platformOf,
} from "@kraka/interface-core";
import {
  DEVICE_ADMIN_MINOR,
  DEVICE_FORGET_MINOR,
  type DeviceBrowser,
  DeviceIdSchema,
  type DeviceInvitation,
  type DevicePlatform as WirePlatform,
  type DeviceSummary,
  type PendingApplication,
  type ReachOrigin,
  type ReachState,
  type TailscaleMissing,
  sanitizeDeviceLabel,
} from "@kraka/protocol";
import * as v from "valibot";
import { Store } from "../../lib/store";
import type {
  DeviceApplicant,
  DeviceEntry,
  DeviceInvite,
  DevicesClient,
  DevicesView,
  OwnDevice,
  Readable,
  ReachMissing,
  TailscaleReach,
} from "../contract";
import type { EnvironmentLink, LinkState } from "./link";
import { minorOf, refusal, requestResult, sendableOf } from "./work-request";

const systems: Readonly<Record<WirePlatform, DevicePlatform["system"]>> = {
  macos: "mac",
  windows: "windows",
  linux: "linux",
  ios: "ios",
  android: "android",
  chromeos: "chromeos",
  unknown: "other",
};

const apps: Readonly<Record<DeviceBrowser, DevicePlatform["app"]>> = {
  safari: "safari",
  chrome: "chrome",
  firefox: "firefox",
  edge: "edge",
  desktopApp: "desktop",
  commandLine: "terminal",
  unknown: "other",
};

export function platformFrom(platform: WirePlatform, browser: DeviceBrowser): DevicePlatform {
  return { system: systems[platform], app: apps[browser] };
}

export function deviceOf(summary: DeviceSummary): DeviceEntry {
  return {
    id: summary.deviceId,
    name: summary.label,
    platform: platformFrom(summary.platform, summary.browser),
    self: summary.current,
    owner: summary.role === "owner",
    online: summary.online,
    lastSeenAt: summary.lastSeenAt,
    pairedAt: summary.createdAt,
    needsPairing: summary.addressRetired,
  };
}

export function applicantOf(application: PendingApplication): DeviceApplicant {
  return {
    requestId: application.requestId,
    inviteId: application.inviteId,
    name: application.label,
    platform: platformFrom(application.platform, application.browser),
    code: application.confirmationCode,
    at: application.appliedAt,
  };
}

const prerequisites: Readonly<Record<TailscaleMissing["prerequisite"], ReachMissing>> = {
  binary: "install",
  daemon: "start",
  login: "signIn",
  magicDns: "certificates",
  https: "certificates",
  servePermission: "permission",
  freePort: "other",
  noFunnel: "other",
};

function commandIn(step: string): string | null {
  const found = /`([^`]+)`/.exec(step)?.[1] ?? (/^(sudo )?tailscale /.test(step) ? step : null);
  return found ?? null;
}

export function reachOf(reach: ReachState): TailscaleReach {
  const tailscale = reach.tailscale;
  const [first] = tailscale.missing;
  const missing = first === undefined ? null : prerequisites[first.prerequisite];
  const quiet = {
    missing,
    command: first === undefined ? null : commandIn(first.nextStep),
    url: missing === "install" ? "https://tailscale.com/download" : null,
    origin: tailscale.origin,
    detail: first?.detail ?? null,
  };
  if (tailscale.phase === "serving") return { ...quiet, state: "on" };
  if (!tailscale.enabled)
    return {
      ...quiet,
      state: tailscale.phase === "unavailable" || missing === "install" ? "unavailable" : "off",
    };
  return { ...quiet, state: tailscale.phase === "ready" ? "starting" : "unavailable" };
}

const reachKinds: Readonly<Record<ReachOrigin["via"], DeviceInvite["reach"]>> = {
  tailscale: "tailnet",
  loopback: "loopback",
  configured: "network",
};

export function inviteFrom(invitation: DeviceInvitation): DeviceInvite {
  const [chosen] = invitation.origins;
  return {
    id: invitation.inviteId,
    link:
      chosen === undefined
        ? null
        : inviteLink(
            chosen.origin,
            invitation.identity,
            invitation.inviteId,
            invitation.target.kind === "project" ? invitation.target.projectId : null,
          ),
    reach: chosen === undefined ? "loopback" : reachKinds[chosen.via],
    expiresAt: invitation.expiresAt,
  };
}

export function listedDevices(devices: readonly DeviceSummary[]): readonly DeviceEntry[] {
  return devices.filter((summary) => summary.keyState.kind !== "revoked").map(deviceOf);
}

function webOrigin(origin: string): boolean {
  return /^https?:\/\//.test(origin);
}

const empty: DevicesView = {
  ready: false,
  devices: [],
  applicants: [],
  invites: [],
  reach: null,
  fullAccess: null,
  own: null,
  idle: null,
};

function hostFacts() {
  const facts = (
    globalThis as {
      navigator?: { userAgent: string; platform: string; maxTouchPoints?: number };
    }
  ).navigator;
  return {
    userAgent: facts?.userAgent ?? "",
    platform: facts?.platform ?? "",
    touchPoints: facts?.maxTouchPoints ?? 0,
  };
}

export function ownOf(
  state: LinkState,
  platform: DevicePlatform | null,
  notifies: boolean,
): OwnDevice | null {
  const device = state.device ?? null;
  if (device === null) return null;
  return {
    name: device.label ?? "",
    platform,
    pairedAt: null,
    keyExpiresAt: device.keyExpiresAt,
    renews: true,
    notifies,
  };
}

export function deviceAdmin(
  link: EnvironmentLink,
  access: Readable<ProjectAccess>,
  firstProject: () => string | null,
  page: () => string = () =>
    (globalThis as { location?: { origin: string } }).location?.origin ?? "http://127.0.0.1",
): DevicesClient {
  const state = new Store<DevicesView>(empty);
  const made = new Map<string, DeviceInvite>();
  const pending = new Map<string, PendingApplication>();
  let key: string | null = null;
  let watchers = 0;
  let polling: ReturnType<typeof setInterval> | null = null;

  const patch = (change: Partial<DevicesView>): void => {
    state.set({ ...state.get(), ...change });
  };
  const fresh = (): boolean => {
    const session = sendableOf(link);
    return session !== null && minorOf(session) >= DEVICE_ADMIN_MINOR;
  };
  const owner = (): boolean => access.get().administer;
  const platform = platformOf(hostFacts());
  const leaves = (): boolean => {
    const session = sendableOf(link);
    return session !== null && minorOf(session) >= DEVICE_FORGET_MINOR;
  };
  const environmentTarget = () => {
    const id = link.state.get().environment?.id;
    if (id === undefined) throw refusal("local.client.offline");
    return { kind: "environment" as const, environmentId: id };
  };

  const readDevices = (current: string): void => {
    requestResult(link, "device.list", {}, "devicesListed").then(
      (result) => {
        if (key === current) patch({ devices: listedDevices(result.devices), ready: true });
      },
      () => undefined,
    );
  };
  const readPending = (current: string): void => {
    requestResult(link, "device.pairing.listPending", {}, "pendingListed").then(
      (result) => {
        if (key !== current) return;
        pending.clear();
        for (const application of result.applications)
          if (application.state === "waiting") pending.set(application.requestId, application);
        const open = new Set<string>(result.invites.map((invite) => invite.inviteId));
        for (const id of [...made.keys()]) if (!open.has(id)) made.delete(id);
        patch({
          applicants: [...pending.values()].map(applicantOf),
          invites: result.invites.map(
            (invite) =>
              made.get(invite.inviteId) ?? {
                id: invite.inviteId,
                link: null,
                reach: "loopback",
                expiresAt: invite.expiresAt,
              },
          ),
        });
      },
      () => undefined,
    );
  };
  const readReach = (current: string): void => {
    requestResult(link, "reach.read", {}, "reachRead").then(
      (result) => {
        if (key === current) patch({ reach: reachOf(result.reach) });
      },
      () => undefined,
    );
  };
  const readIdle = (current: string): void => {
    requestResult(link, "host.readLifecycle", {}, "lifecycleRead").then(
      (result) => {
        if (key !== current) return;
        const { runsAs, idleExitMinutes } = result.lifecycle;
        patch({ idle: runsAs === "background" ? { minutes: idleExitMinutes } : null });
      },
      () => undefined,
    );
  };
  const readFullAccess = (current: string): void => {
    requestResult(link, "project.access", {}, "projectAccess").then(
      (result) => {
        if (key === current) patch({ fullAccess: result.access.pairedDevicesFullAccess });
      },
      () => undefined,
    );
  };
  const pollApplications = (): void => {
    const current = key;
    if (current === null || fresh()) return;
    for (const invite of made.values()) {
      const projectId = new URLSearchParams(invite.link?.split("#")[1] ?? "").get("projectId");
      if (projectId === null) continue;
      requestResult(
        link,
        "device.pairing.listApplications",
        {
          target: { kind: "project", projectId: projectId as never },
          after: null,
          inviteId: invite.id as never,
        },
        "applicationsListed",
      ).then(
        (result) => {
          if (key !== current) return;
          patch({
            applicants: result.applications.map((application) => ({
              requestId: application.requestId,
              inviteId: application.inviteId,
              name: null,
              platform: null,
              code: application.confirmationCode,
              at: Date.now(),
            })),
          });
        },
        () => undefined,
      );
    }
  };

  const sync = (): void => {
    const session = sendableOf(link);
    if (session === null || !owner()) {
      key = null;
      state.set({
        ...empty,
        ready: session !== null,
        own: owner() ? null : ownOf(link.state.get(), platform, session !== null && leaves()),
      });
      return;
    }
    const next = String(session.generation);
    if (next === key) return;
    key = next;
    readFullAccess(next);
    if (!fresh()) {
      patch({ ready: true });
      return;
    }
    readDevices(next);
    readPending(next);
    readReach(next);
    readIdle(next);
  };
  link.state.subscribe(sync);
  access.subscribe(() => {
    key = null;
    sync();
  });
  link.notices((message) => {
    if (key === null) return;
    if (message.kind === "device.listChanged") readDevices(key);
    if (message.kind === "device.pairingChanged") readPending(key);
    if (message.kind === "reach.changed") readReach(key);
  });
  sync();

  const deviceId = (id: string) => {
    const parsed = v.safeParse(DeviceIdSchema, id);
    if (!parsed.success) throw refusal("err.proto.invalid_params", { path: "deviceId" });
    return parsed.output;
  };
  const after = (): void => {
    if (key !== null) readPending(key);
  };

  return {
    state,
    watch: () => {
      watchers += 1;
      if (polling === null) polling = setInterval(pollApplications, 2_000);
      return () => {
        watchers -= 1;
        if (watchers === 0 && polling !== null) {
          clearInterval(polling);
          polling = null;
        }
      };
    },
    invite: async () => {
      const projectId = firstProject();
      const identity = link.state.get().identity;
      if (fresh() || projectId === null || identity == null) {
        if (!fresh()) throw refusal("err.proto.unavailable");
        const result = await requestResult(link, "device.invite", {}, "deviceInvited");
        const invite = inviteFrom(result.invitation);
        made.set(invite.id, invite);
        patch({
          invites: [invite, ...state.get().invites.filter((held) => held.id !== invite.id)],
        });
        return invite;
      }
      const result = await requestResult(
        link,
        "device.pairing.invite",
        { projectId: projectId as never },
        "pairingInvited",
      );
      const reach = state.get().reach;
      const origin = inviteOrigin(page(), reach?.state === "on" ? reach.origin : null);
      const invite: DeviceInvite = {
        id: result.inviteId,
        link: webOrigin(origin.origin)
          ? inviteLink(origin.origin, identity, result.inviteId, projectId)
          : null,
        reach: origin.kind,
        expiresAt: result.expiresAt,
      };
      made.set(invite.id, invite);
      patch({ invites: [invite] });
      return invite;
    },
    cancelInvite: async (inviteId) => {
      await requestResult(
        link,
        "device.pairing.cancel",
        { inviteId: inviteId as never },
        "inviteCancelled",
      );
      made.delete(inviteId);
      patch({ invites: state.get().invites.filter((held) => held.id !== inviteId) });
      after();
    },
    allow: async (requestId) => {
      const application = pending.get(requestId);
      const shown = state.get().applicants.find((held) => held.requestId === requestId);
      if (shown === undefined) throw refusal("err.generic.expired");
      await requestResult(
        link,
        "device.pairing.approve",
        {
          requestId: shown.requestId as never,
          confirmationCode: shown.code as never,
          permissions: application?.permissions ?? (link.state.get().pairing?.permissions as never),
        },
        "actionAccepted",
      );
      patch({ applicants: state.get().applicants.filter((held) => held.requestId !== requestId) });
      after();
    },
    decline: async (requestId) => {
      const shown = state.get().applicants.find((held) => held.requestId === requestId);
      if (shown === undefined) return;
      if (fresh())
        await requestResult(
          link,
          "device.pairing.reject",
          { requestId: requestId as never },
          "applicationRejected",
        );
      else
        await requestResult(
          link,
          "device.pairing.cancel",
          { inviteId: shown.inviteId as never },
          "inviteCancelled",
        );
      patch({ applicants: state.get().applicants.filter((held) => held.requestId !== requestId) });
      after();
    },
    rename: async (id, name) => {
      const label = sanitizeDeviceLabel(cleanDeviceName(name) ?? "");
      if (label === null) throw refusal("err.proto.invalid_params", { path: "label" });
      if (!fresh()) throw refusal("err.proto.unavailable");
      const result = await requestResult(
        link,
        "device.rename",
        { deviceId: deviceId(id), label: label as never },
        "deviceRenamed",
      );
      patch({
        devices: state
          .get()
          .devices.flatMap((held) => (held.id === id ? listedDevices([result.device]) : [held])),
      });
    },
    revoke: async (id) => {
      if (!fresh()) throw refusal("err.proto.unavailable");
      await requestResult(link, "device.revoke", { deviceId: deviceId(id) }, "actionAccepted");
      patch({ devices: state.get().devices.filter((held) => held.id !== id) });
    },
    setReach: async (on) => {
      if (!fresh()) throw refusal("err.proto.unavailable");
      const result = await requestResult(link, "reach.setTailscale", { enabled: on }, "reachRead");
      patch({ reach: reachOf(result.reach) });
    },
    setFullAccess: async (on) => {
      const target = environmentTarget();
      const read = await requestResult(
        link,
        "settings.read",
        { field: "pairedDevicesFullAccess", target, checkout: null },
        "settingRead",
      );
      await requestResult(
        link,
        "settings.write",
        {
          field: "pairedDevicesFullAccess",
          target,
          checkout: null,
          baseVersion: read.readback.fieldVersion,
          change: { kind: "set", value: on },
        },
        "settingSaved",
      );
      patch({ fullAccess: on });
    },
    forgetSelf: async () => {
      const forget = link.forgetDevice;
      if (forget === undefined) throw refusal("err.proto.unavailable");
      const self = link.state.get().device ?? null;
      if (self !== null && leaves())
        await requestResult(
          link,
          "device.forget",
          { deviceId: deviceId(self.deviceId) },
          "actionAccepted",
        );
      if (!(await forget())) throw refusal("local.web.storage_unavailable");
    },
    setIdleExit: async (minutes) => {
      if (!fresh()) throw refusal("err.proto.unavailable");
      const result = await requestResult(
        link,
        "host.setLifecycle",
        { idleExitMinutes: minutes },
        "lifecycleRead",
      );
      patch({
        idle:
          result.lifecycle.runsAs === "background"
            ? { minutes: result.lifecycle.idleExitMinutes }
            : null,
      });
    },
  };
}

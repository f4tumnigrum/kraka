import * as v from "valibot";
import { AuthorizationTargetSchema, DeviceKeySchema, PermissionSetSchema } from "./access";
import { canonicalJson } from "./canonical-json";
import { confirmationCode, unixMilliseconds } from "./common-fields";
import {
  DeviceIdSchema,
  DeviceKeyIdSchema,
  EnvironmentIdSchema,
  PairingInviteIdSchema,
  PairingRequestIdSchema,
} from "./ids";
import { EnvironmentIdentitySchema } from "./routes";

export const DEVICE_ADMIN_MINOR = 16;

export const DEVICE_FORGET_MINOR = 17;

export const MACHINE_LABEL_MINOR = 22;

export const LINKED_ORIGINS_MINOR = 23;

export const DEVICE_LIMITS = {
  labelChars: 64,
  proposedLabelChars: 256,
  renewWithinMs: 604_800_000,
  seenEveryMs: 300_000,
  idleExitMinutes: { least: 1, most: 1440, standard: 15 },
} as const;

// biome-ignore lint/suspicious/noControlCharactersInRegex: a label must refuse control and direction characters
const unsafeLabelText = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/;

export const DeviceLabelSchema = v.pipe(
  v.string(),
  v.minLength(1),
  v.maxLength(DEVICE_LIMITS.labelChars),
  v.regex(new RegExp(`^(?=\\S)(?!.*\\s$)[^${unsafeLabelText.source.slice(1, -1)}]*$`)),
  v.description(
    "A device label has no control, direction or invisible characters and no surrounding space.",
  ),
);

export function sanitizeDeviceLabel(raw: string): string | null {
  const cleaned = Array.from(
    raw.normalize("NFC").replace(new RegExp(unsafeLabelText.source, "g"), " "),
  )
    .slice(0, DEVICE_LIMITS.proposedLabelChars)
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  const bounded = Array.from(cleaned).slice(0, DEVICE_LIMITS.labelChars).join("").trim();
  return bounded && v.is(DeviceLabelSchema, bounded) ? bounded : null;
}

export const MachineLabelSchema = v.pipe(
  v.string(),
  v.minLength(1),
  v.maxLength(DEVICE_LIMITS.labelChars),
  v.regex(new RegExp(`^(?=\\S)(?!.*\\s$)[^/\\\\${unsafeLabelText.source.slice(1, -1)}]*$`)),
  v.description(
    "The name the host's computer goes by, such as its macOS computer name. It has no path separators and is at most 64 characters.",
  ),
);

export function sanitizeMachineLabel(raw: string): string | null {
  const cleaned = sanitizeDeviceLabel(raw);
  return cleaned && v.is(MachineLabelSchema, cleaned) ? cleaned : null;
}

export const LinkedOriginSchema = v.pipe(
  v.string(),
  v.maxLength(300),
  v.regex(/^https:\/\/[^/?#\s@]+$/),
  v.description(
    "The HTTPS origin of a page served by another environment. A device paired from that page is bound to it: a browser session sent from that origin must authenticate as one of the devices bound to it.",
  ),
);

export const DevicePlatformSchema = v.picklist([
  "macos",
  "windows",
  "linux",
  "ios",
  "android",
  "chromeos",
  "unknown",
]);
export type DevicePlatform = v.InferOutput<typeof DevicePlatformSchema>;

export const DeviceBrowserSchema = v.picklist([
  "safari",
  "chrome",
  "firefox",
  "edge",
  "desktopApp",
  "commandLine",
  "unknown",
]);
export type DeviceBrowser = v.InferOutput<typeof DeviceBrowserSchema>;

export const ReachOriginSchema = v.strictObject({
  origin: v.pipe(v.string(), v.maxLength(300), v.regex(/^https?:\/\/[^/?#\s]+$/)),
  via: v.picklist(["tailscale", "loopback", "configured"]),
});
export type ReachOrigin = v.InferOutput<typeof ReachOriginSchema>;

export const DeviceSummarySchema = v.pipe(
  v.strictObject({
    deviceId: DeviceIdSchema,
    label: DeviceLabelSchema,
    role: v.picklist(["owner", "paired"]),
    platform: DevicePlatformSchema,
    browser: DeviceBrowserSchema,
    createdAt: unixMilliseconds,
    lastSeenAt: v.nullable(unixMilliseconds),
    keyId: DeviceKeyIdSchema,
    keyState: DeviceKeySchema.entries.state,
    renewalPending: v.boolean(),
    online: v.boolean(),
    current: v.boolean(),
    pairedThrough: v.nullable(ReachOriginSchema.entries.origin),
    addressRetired: v.boolean(),
    pageOrigin: v.optional(LinkedOriginSchema),
  }),
  v.description(
    "Owner devices were registered at the host; paired devices were approved by an owner. addressRetired marks a device paired through a Tailscale address this environment no longer publishes: it must pair again at a current address, and the owner may revoke the old entry. From protocol minor 23, pageOrigin names the page of another environment the device was paired from; the device is usable only from that page.",
  ),
);
export type DeviceSummary = v.InferOutput<typeof DeviceSummarySchema>;

export const PendingApplicationSchema = v.pipe(
  v.strictObject({
    inviteId: PairingInviteIdSchema,
    requestId: PairingRequestIdSchema,
    deviceId: DeviceIdSchema,
    target: AuthorizationTargetSchema,
    permissions: PermissionSetSchema,
    confirmationCode,
    label: DeviceLabelSchema,
    platform: DevicePlatformSchema,
    browser: DeviceBrowserSchema,
    appliedAt: unixMilliseconds,
    expiresAt: unixMilliseconds,
    state: v.picklist(["waiting", "approved"]),
    pageOrigin: v.optional(LinkedOriginSchema),
  }),
  v.description(
    "The applicant's screen shows the same confirmation code. The owner compares the two and types or picks the code; a client never fills it in from this listing on the owner's behalf without showing it. From protocol minor 23, pageOrigin names the page of another environment the application came from; show it to the owner before approval.",
  ),
);
export type PendingApplication = v.InferOutput<typeof PendingApplicationSchema>;

export const DeviceInvitationSchema = v.pipe(
  v.strictObject({
    inviteId: PairingInviteIdSchema,
    target: AuthorizationTargetSchema,
    expiresAt: unixMilliseconds,
    identity: EnvironmentIdentitySchema,
    origins: v.array(ReachOriginSchema),
  }),
  v.description(
    "Everything a client needs to show a pairing code. Build the address with pairingLink for one of origins, Tailscale first when it is published. The invite admits one device, lasts ten minutes and may be cancelled.",
  ),
);
export type DeviceInvitation = v.InferOutput<typeof DeviceInvitationSchema>;

export function pairingLink(origin: string, invitation: DeviceInvitation): string {
  const fields: [string, string][] = [
    ["environmentId", invitation.identity.id],
    ["publicKey", invitation.identity.publicKey],
    ["keyVersion", String(invitation.identity.keyVersion)],
    ...(invitation.target.kind === "project"
      ? ([["projectId", invitation.target.projectId]] as [string, string][])
      : []),
    ["inviteId", invitation.inviteId],
  ];
  return `${origin.replace(/\/$/, "")}/#${fields
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join("&")}`;
}

export const TailscalePrerequisiteSchema = v.picklist([
  "binary",
  "daemon",
  "login",
  "magicDns",
  "https",
  "servePermission",
  "freePort",
  "noFunnel",
]);

export const TailscaleMissingSchema = v.strictObject({
  prerequisite: TailscalePrerequisiteSchema,
  detail: v.pipe(v.string(), v.maxLength(300)),
  nextStep: v.pipe(v.string(), v.maxLength(300)),
});
export type TailscaleMissing = v.InferOutput<typeof TailscaleMissingSchema>;

export const TailscaleStateSchema = v.pipe(
  v.strictObject({
    enabled: v.boolean(),
    phase: v.picklist(["off", "unavailable", "ready", "serving", "refused", "failed"]),
    version: v.nullable(v.pipe(v.string(), v.maxLength(64))),
    dnsName: v.nullable(v.pipe(v.string(), v.maxLength(253))),
    origin: v.nullable(ReachOriginSchema.entries.origin),
    missing: v.array(TailscaleMissingSchema),
    checkedAt: v.nullable(unixMilliseconds),
  }),
  v.description(
    "enabled is the owner's switch. ready means every prerequisite is met and nothing is published; serving means Tailscale Serve publishes origin to this tailnet only. Each missing item names the prerequisite, what was found and what the person can do.",
  ),
);
export type TailscaleState = v.InferOutput<typeof TailscaleStateSchema>;

export const ReachStateSchema = v.strictObject({
  origins: v.array(ReachOriginSchema),
  tailscale: TailscaleStateSchema,
});
export type ReachState = v.InferOutput<typeof ReachStateSchema>;

export const LifecycleSettingsSchema = v.pipe(
  v.strictObject({
    runsAs: v.picklist(["service", "background", "foreground", "desktop"]),
    idleExitMinutes: v.nullable(
      v.pipe(
        v.number(),
        v.safeInteger(),
        v.minValue(DEVICE_LIMITS.idleExitMinutes.least),
        v.maxValue(DEVICE_LIMITS.idleExitMinutes.most),
      ),
    ),
  }),
  v.description(
    "idleExitMinutes applies to a daemon started on demand (runsAs background). It exits after that many minutes with no client, no running round, no scheduled task and Tailscale reach off. null keeps it running.",
  ),
);
export type LifecycleSettings = v.InferOutput<typeof LifecycleSettingsSchema>;

export const KeyRenewalProofSchema = v.strictObject({
  kind: v.literal("device.renewKey"),
  environmentId: EnvironmentIdSchema,
  deviceId: DeviceIdSchema,
  oldKeyId: DeviceKeyIdSchema,
  keyId: DeviceKeyIdSchema,
  publicKey: DeviceKeySchema.entries.publicKey,
});
export type KeyRenewalProof = v.InferOutput<typeof KeyRenewalProofSchema>;

export function keyRenewalProofText(proof: KeyRenewalProof): string {
  return canonicalJson(v.parse(KeyRenewalProofSchema, proof));
}

export function shouldRenewDeviceKey(expiresAt: number, now: number): boolean {
  return now < expiresAt && expiresAt - now <= DEVICE_LIMITS.renewWithinMs;
}

export const DeviceListChangedSchema = v.pipe(
  v.strictObject({ kind: v.literal("device.listChanged") }),
  v.description(
    "Sent from protocol minor 16 to owner sessions after a device was added, renamed, revoked, renewed its key or was seen for the first time. Read device.list again.",
  ),
);

export const DevicePairingChangedSchema = v.pipe(
  v.strictObject({
    kind: v.literal("device.pairingChanged"),
    inviteId: PairingInviteIdSchema,
    requestId: v.nullable(PairingRequestIdSchema),
    change: v.picklist(["applied", "approved", "rejected", "completed", "cancelled", "invited"]),
  }),
  v.description(
    "Sent from protocol minor 16 to owner sessions when an application arrives, is approved or rejected, completes, or an invite is created or cancelled. Read device.pairing.listPending again; the notice carries no confirmation code.",
  ),
);

export const ReachChangedSchema = v.pipe(
  v.strictObject({ kind: v.literal("reach.changed") }),
  v.description(
    "Sent from protocol minor 16 to owner sessions when the reachable origins or the Tailscale state changed. Read reach.read again.",
  ),
);

export const deviceAdminSchemas = {
  DeviceLabel: DeviceLabelSchema,
  MachineLabel: MachineLabelSchema,
  LinkedOrigin: LinkedOriginSchema,
  DevicePlatform: DevicePlatformSchema,
  DeviceBrowser: DeviceBrowserSchema,
  DeviceSummary: DeviceSummarySchema,
  PendingApplication: PendingApplicationSchema,
  DeviceInvitation: DeviceInvitationSchema,
  ReachOrigin: ReachOriginSchema,
  TailscalePrerequisite: TailscalePrerequisiteSchema,
  TailscaleMissing: TailscaleMissingSchema,
  TailscaleState: TailscaleStateSchema,
  ReachState: ReachStateSchema,
  LifecycleSettings: LifecycleSettingsSchema,
  KeyRenewalProof: KeyRenewalProofSchema,
  DeviceListChanged: DeviceListChangedSchema,
  DevicePairingChanged: DevicePairingChangedSchema,
  ReachChanged: ReachChangedSchema,
} as const;

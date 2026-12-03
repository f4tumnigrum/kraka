import * as v from "valibot";
import { DeviceKeySchema, P256SignatureSchema, PermissionSetSchema } from "../access";
import { AccessPageRequestSchema, UnusedInviteSchema } from "../access-management";
import { confirmationCode, pageNext, unixMilliseconds } from "../common-fields";
import { PairingPendingSchema } from "../device-pairing";
import {
  DeviceInvitationSchema,
  DeviceLabelSchema,
  DeviceSummarySchema,
  LifecycleSettingsSchema,
  PendingApplicationSchema,
  ReachStateSchema,
} from "../device-admin";
import {
  DeviceIdSchema,
  DeviceKeyIdSchema,
  PairingInviteIdSchema,
  PairingRequestIdSchema,
  ProjectIdSchema,
} from "../ids";
import { type RequestMethodDefinition, defineRequestMethod } from "./define";

export const deviceMethods = {
  listInvites: defineRequestMethod(
    "device.pairing.listInvites",
    "access.give",
    "authorizationTarget",
    AccessPageRequestSchema,
  ),
  listApplications: defineRequestMethod(
    "device.pairing.listApplications",
    "access.give",
    "authorizationTarget",
    v.strictObject({ ...AccessPageRequestSchema.entries, inviteId: PairingInviteIdSchema }),
  ),
  cancelInvite: defineRequestMethod(
    "device.pairing.cancel",
    "access.give",
    "authorizationTarget",
    v.strictObject({ inviteId: PairingInviteIdSchema }),
  ),
  inviteDevice: defineRequestMethod(
    "device.pairing.invite",
    "access.give",
    "project",
    v.strictObject({ projectId: ProjectIdSchema }),
  ),
  approveDevicePairing: defineRequestMethod(
    "device.pairing.approve",
    "access.give",
    "project",
    v.strictObject({
      requestId: PairingRequestIdSchema,
      confirmationCode,
      permissions: PermissionSetSchema,
    }),
  ),
  revokeDevice: defineRequestMethod(
    "device.revoke",
    "access.give",
    "environment",
    v.pipe(
      v.strictObject({ deviceId: DeviceIdSchema, deviceKeyId: v.optional(DeviceKeyIdSchema) }),
      v.description(
        "From protocol minor 16 deviceKeyId may be left out: the environment revokes the device's current key and any successor.",
      ),
    ),
  ),
  listDevices: defineRequestMethod("device.list", "access.give", "environment", v.strictObject({})),
  renameDevice: defineRequestMethod(
    "device.rename",
    "access.give",
    "environment",
    v.strictObject({ deviceId: DeviceIdSchema, label: DeviceLabelSchema }),
  ),
  rejectDevicePairing: defineRequestMethod(
    "device.pairing.reject",
    "access.give",
    "environment",
    v.strictObject({ requestId: PairingRequestIdSchema }),
  ),
  listPendingPairings: defineRequestMethod(
    "device.pairing.listPending",
    "access.give",
    "environment",
    v.strictObject({}),
  ),
  inviteEnvironmentDevice: defineRequestMethod(
    "device.invite",
    "access.give",
    "environment",
    v.strictObject({}),
  ),
  renewDeviceKey: defineRequestMethod(
    "device.renewKey",
    "thread.view",
    "environment",
    v.pipe(
      v.strictObject({
        keyId: DeviceKeyIdSchema,
        publicKey: DeviceKeySchema.entries.publicKey,
        proof: P256SignatureSchema,
      }),
      v.description(
        "Signed by the device's current key; proof is the new key's signature over keyRenewalProofText. Any device may renew its own usable key within the last seven days of its life. The old key keeps working until the new key first signs a session.",
      ),
    ),
  ),
  forgetOwnDevice: defineRequestMethod(
    "device.forget",
    "thread.view",
    "environment",
    v.pipe(
      v.strictObject({ deviceId: DeviceIdSchema }),
      v.description(
        "From protocol minor 17. A device removes itself: deviceId must be the signing device, any other id is refused with missingPermission. The environment revokes the device's key and any successor, removes its grants, closes its sessions after this receipt and tells owner devices through device.listChanged. The last owner device is refused with invalidState so the environment always keeps an owner.",
      ),
    ),
  ),
  readReach: defineRequestMethod("reach.read", "access.give", "environment", v.strictObject({})),
  setTailscaleReach: defineRequestMethod(
    "reach.setTailscale",
    "access.give",
    "environment",
    v.strictObject({ enabled: v.boolean() }),
  ),
  readLifecycle: defineRequestMethod(
    "host.readLifecycle",
    "access.give",
    "environment",
    v.strictObject({}),
  ),
  setLifecycle: defineRequestMethod(
    "host.setLifecycle",
    "access.give",
    "environment",
    v.strictObject({ idleExitMinutes: LifecycleSettingsSchema.entries.idleExitMinutes }),
  ),
} as const satisfies Readonly<Record<string, RequestMethodDefinition>>;

export const deviceRequestResults = [
  v.strictObject({
    kind: v.literal("invitesListed"),
    invites: v.array(UnusedInviteSchema),
    next: pageNext,
  }),
  v.strictObject({
    kind: v.literal("applicationsListed"),
    applications: v.array(PairingPendingSchema),
    next: pageNext,
  }),
  v.strictObject({ kind: v.literal("inviteCancelled"), inviteId: PairingInviteIdSchema }),
  v.strictObject({
    kind: v.literal("pairingInvited"),
    inviteId: PairingInviteIdSchema,
    expiresAt: unixMilliseconds,
  }),
  v.strictObject({ kind: v.literal("devicesListed"), devices: v.array(DeviceSummarySchema) }),
  v.strictObject({ kind: v.literal("deviceRenamed"), device: DeviceSummarySchema }),
  v.strictObject({ kind: v.literal("applicationRejected"), requestId: PairingRequestIdSchema }),
  v.strictObject({
    kind: v.literal("pendingListed"),
    applications: v.array(PendingApplicationSchema),
    invites: v.array(UnusedInviteSchema),
  }),
  v.strictObject({ kind: v.literal("deviceInvited"), invitation: DeviceInvitationSchema }),
  v.strictObject({ kind: v.literal("keyRenewed"), deviceKey: DeviceKeySchema }),
  v.strictObject({ kind: v.literal("reachRead"), reach: ReachStateSchema }),
  v.strictObject({ kind: v.literal("lifecycleRead"), lifecycle: LifecycleSettingsSchema }),
] as const;

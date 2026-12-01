import * as v from "valibot";
import { PermissionSetSchema } from "../access";
import { AccessPageRequestSchema, UnusedInviteSchema } from "../access-management";
import { confirmationCode, pageNext, unixMilliseconds } from "../common-fields";
import { PairingPendingSchema } from "../device-pairing";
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
    v.strictObject({ deviceId: DeviceIdSchema, deviceKeyId: DeviceKeyIdSchema }),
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
] as const;

import * as v from "valibot";
import {
  AuthorizationTargetSchema,
  DEFAULT_DEVICE_PERMISSIONS,
  DeviceKeySchema,
  DevicePrincipalSchema,
  P256PublicKeySchema,
  P256SignatureSchema,
  PermissionSetSchema,
} from "./access";
import { confirmationCode, positiveCounter } from "./common-fields";
import { ConnectionChallengeSchema, ProtocolVersionSchema } from "./handshake";
import {
  ConnectionChallengeIdSchema,
  DeviceIdSchema,
  DeviceKeyIdSchema,
  EnvironmentIdSchema,
  PairingClaimIdSchema,
  PairingInviteIdSchema,
  PairingRequestIdSchema,
} from "./ids";

export const PairingRequestSchema = v.pipe(
  v.strictObject({
    kind: v.literal("pairing.request"),
    environmentId: EnvironmentIdSchema,
    inviteId: PairingInviteIdSchema,
    requestId: PairingRequestIdSchema,
    deviceId: DeviceIdSchema,
    publicKey: P256PublicKeySchema,
    target: AuthorizationTargetSchema,
    requestedPermissions: v.optional(PermissionSetSchema, () => [...DEFAULT_DEVICE_PERMISSIONS]),
    label: v.optional(v.pipe(v.string(), v.maxLength(256))),
  }),
  v.description(
    "The default request asks for the nine default permissions. The owner reviews the target and permission list before approval. label is the name the applicant proposes for itself; the environment trims it to a safe device label and the owner may rename it. An environment-wide invite grants only the working permissions it offers.",
  ),
);

export type PairingRequest = v.InferOutput<typeof PairingRequestSchema>;

export const PairingPendingSchema = v.strictObject({
  kind: v.literal("pairing.pending"),
  inviteId: PairingInviteIdSchema,
  environmentId: EnvironmentIdSchema,
  deviceId: DeviceIdSchema,
  publicKey: P256PublicKeySchema,
  target: AuthorizationTargetSchema,
  permissions: PermissionSetSchema,
  requestId: PairingRequestIdSchema,
  confirmationCode,
});

export type PairingPending = v.InferOutput<typeof PairingPendingSchema>;

export const PairingChallengeSchema = v.strictObject({
  kind: v.literal("pairing.challenge"),
  requestId: PairingRequestIdSchema,
  claimId: PairingClaimIdSchema,
  challengeId: ConnectionChallengeIdSchema,
  challenge: ConnectionChallengeSchema,
});

export type PairingChallenge = v.InferOutput<typeof PairingChallengeSchema>;

export const PairingExchangeSchema = v.strictObject({
  kind: v.literal("pairing.exchange"),
  protocolVersion: ProtocolVersionSchema,
  environmentId: EnvironmentIdSchema,
  inviteId: PairingInviteIdSchema,
  requestId: PairingRequestIdSchema,
  claimId: PairingClaimIdSchema,
  deviceId: DeviceIdSchema,
  deviceKeyId: DeviceKeyIdSchema,
  challengeId: ConnectionChallengeIdSchema,
  challenge: ConnectionChallengeSchema,
  sequence: positiveCounter,
  publicKey: P256PublicKeySchema,
  method: v.literal("pairing.exchange"),
  signature: P256SignatureSchema,
});

export type PairingExchange = v.InferOutput<typeof PairingExchangeSchema>;

export const PairingCompletedSchema = v.strictObject({
  kind: v.literal("pairing.completed"),
  requestId: PairingRequestIdSchema,
  principal: DevicePrincipalSchema,
  deviceKey: DeviceKeySchema,
  permissions: PermissionSetSchema,
});

export const PairingRejectedSchema = v.strictObject({
  kind: v.literal("pairing.rejected"),
  requestId: PairingRequestIdSchema,
  reason: v.picklist(["expired", "notSelected", "invalidProof", "cancelled", "alreadyExchanged"]),
});

export const DevicePairingResultSchema = v.variant("kind", [
  PairingCompletedSchema,
  PairingRejectedSchema,
]);

export type DevicePairingResult = v.InferOutput<typeof DevicePairingResultSchema>;

export const devicePairingSchemas = {
  PairingRequest: PairingRequestSchema,
  PairingPending: PairingPendingSchema,
  PairingChallenge: PairingChallengeSchema,
  PairingExchange: PairingExchangeSchema,
  DevicePairingResult: DevicePairingResultSchema,
} as const;

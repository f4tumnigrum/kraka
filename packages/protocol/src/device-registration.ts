import * as v from "valibot";
import {
  DevicePrincipalSchema,
  DeviceKeySchema,
  PermissionSetSchema,
  P256PublicKeySchema,
  AuthorizationTargetSchema,
} from "./access";
import {
  DeviceIdSchema,
  DeviceKeyIdSchema,
  PairingRequestIdSchema,
  PairingInviteIdSchema,
  PairingClaimIdSchema,
} from "./ids";
import { EnvironmentIdentitySchema } from "./routes";

export const RegistrationTargetSchema = v.pipe(
  v.variant("kind", [AuthorizationTargetSchema.options[0], AuthorizationTargetSchema.options[1]]),
  v.description(
    "The scope the device was invited to: one project, or the whole environment for an environment-wide invite. Registrations stored before environment-wide invites name a project.",
  ),
);
export type RegistrationTarget = v.InferOutput<typeof RegistrationTargetSchema>;

const registration = {
  identity: EnvironmentIdentitySchema,
  deviceId: DeviceIdSchema,
  keyId: DeviceKeyIdSchema,
  publicKey: P256PublicKeySchema,
  target: RegistrationTargetSchema,
};
export const DeviceRegistrationSchema = v.variant("kind", [
  v.strictObject({
    ...registration,
    kind: v.literal("pendingExchange"),
    inviteId: PairingInviteIdSchema,
    requestId: PairingRequestIdSchema,
    requestedPermissions: PermissionSetSchema,
    claimId: v.nullable(PairingClaimIdSchema),
  }),
  v.strictObject({
    ...registration,
    kind: v.literal("registered"),
    principal: DevicePrincipalSchema,
    deviceKey: DeviceKeySchema,
    permissions: PermissionSetSchema,
  }),
]);
export type DeviceRegistration = v.InferOutput<typeof DeviceRegistrationSchema>;
export type PendingRegistration = Extract<DeviceRegistration, { kind: "pendingExchange" }>;
export type RegisteredDevice = Extract<DeviceRegistration, { kind: "registered" }>;

export function registrationProject(target: RegistrationTarget) {
  return target.kind === "project" ? target.projectId : null;
}

export const deviceRegistrationSchemas = {
  DeviceRegistration: DeviceRegistrationSchema,
  RegistrationTarget: RegistrationTargetSchema,
} as const;

import * as v from "valibot";
import { ActivePrincipalSchema, P256SignatureSchema, SessionRejectionReasonSchema } from "./access";
import { positiveCounter, unixMilliseconds } from "./common-fields";
import { ExecutorCapabilitiesSchema } from "./executor-capabilities";
import {
  ConnectionChallengeIdSchema,
  ConnectionIdSchema,
  DeviceIdSchema,
  DeviceKeyIdSchema,
  EnvironmentIdSchema,
  EnvironmentSessionIdSchema,
  ExecutorKeyIdSchema,
  ObjectVersionSchema,
  PrincipalIdSchema,
} from "./ids";
import { MachineLabelSchema } from "./device-admin";
import { EnvironmentSchema } from "./objects";
import { EnvironmentDescriptionSchema, ReleaseVersionSchema, UpgradeViewSchema } from "./upgrades";
import { TransportLimitsSchema } from "./wire/transport-limits";

export const ConnectionChallengeSchema = v.pipe(
  v.string(),
  v.minLength(43),
  v.maxLength(43),
  v.regex(/^[A-Za-z0-9_-]+$/),
  v.description("32 random bytes encoded as unpadded base64url."),
);

export const ProtocolVersionSchema = v.strictObject({
  major: v.pipe(v.number(), v.safeInteger(), v.minValue(0), v.maxValue(65_535)),
  minor: v.pipe(v.number(), v.safeInteger(), v.minValue(0), v.maxValue(65_535)),
});

export type ProtocolVersion = v.InferOutput<typeof ProtocolVersionSchema>;

export const PROTOCOL_FEATURES = [
  "strictSchemas",
  "signedRequests",
  "objectReplacementSync",
  "perStreamFlowControl",
  "binaryContentChunks",
  "privateSecretSubmission",
  "queueEditing",
  "timelineItems",
  "directoryDiff",
  "attachmentTransfers",
  "startFromCheckout",
  "forgeConflictHistory",
  "scheduledTasks",
  "liveContent",
] as const;

export const ProtocolFeatureSchema = v.picklist(PROTOCOL_FEATURES);

export const ProtocolFeatureSetSchema = v.pipe(
  v.array(ProtocolFeatureSchema),
  v.maxLength(PROTOCOL_FEATURES.length),
);

export const RequestSignerSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("device"), deviceId: DeviceIdSchema, keyId: DeviceKeyIdSchema }),
  v.strictObject({
    kind: v.literal("executor"),
    principalId: PrincipalIdSchema,
    keyId: ExecutorKeyIdSchema,
  }),
]);

export const ClientAuthenticationSchema = v.pipe(
  v.strictObject({
    kind: v.literal("client.authenticate"),
    protocolVersion: ProtocolVersionSchema,
    environmentId: EnvironmentIdSchema,
    connectionId: ConnectionIdSchema,
    challengeId: ConnectionChallengeIdSchema,
    challenge: ConnectionChallengeSchema,
    clientNonce: ConnectionChallengeSchema,
    signer: RequestSignerSchema,
    sequence: positiveCounter,
    features: ProtocolFeatureSetSchema,
    method: v.literal("session.authenticate"),
    signature: P256SignatureSchema,
  }),
  v.description(
    "Signs the UTF-8 canonical JSON of every field except signature. The server must verify the challenge and client nonce on this connection.",
  ),
);

export type ClientAuthentication = v.InferOutput<typeof ClientAuthenticationSchema>;

export const SessionAuthorizedSchema = v.strictObject({
  kind: v.literal("session.authorized"),
  environmentId: EnvironmentIdSchema,
  connectionId: ConnectionIdSchema,
  environmentSessionId: EnvironmentSessionIdSchema,
  principal: ActivePrincipalSchema,
  signer: RequestSignerSchema,
  authorizedAt: unixMilliseconds,
  protocolVersion: ProtocolVersionSchema,
  features: ProtocolFeatureSetSchema,
});

export type SessionAuthorized = v.InferOutput<typeof SessionAuthorizedSchema>;

export const SessionConfigurationSchema = v.strictObject({
  kind: v.literal("session.configuration"),
  upgrade: v.optional(UpgradeViewSchema),
  description: v.optional(EnvironmentDescriptionSchema),
  connectionId: ConnectionIdSchema,
  environmentSessionId: EnvironmentSessionIdSchema,
  environment: EnvironmentSchema,
  version: ObjectVersionSchema,
  transportLimits: TransportLimitsSchema,
  executors: v.pipe(
    v.array(ExecutorCapabilitiesSchema),
    v.description(
      "Empty: a capability snapshot does not fit the control frame limit. From protocol minor 12 read executor.list and read it again after executor.listChanged.",
    ),
  ),
  daemonVersion: v.optional(
    v.pipe(
      ReleaseVersionSchema,
      v.description(
        "From protocol minor 11. The release version of the daemon serving the session.",
      ),
    ),
  ),
  machineLabel: v.optional(
    v.pipe(
      MachineLabelSchema,
      v.description(
        "From protocol minor 22. The name of the computer the environment runs on, for telling machines apart. A client may show its own name for the machine instead.",
      ),
    ),
  ),
});

export type SessionConfiguration = v.InferOutput<typeof SessionConfigurationSchema>;

export const SessionRejectedSchema = v.strictObject({
  kind: v.literal("session.rejected"),
  reason: SessionRejectionReasonSchema,
});

export type SessionRejected = v.InferOutput<typeof SessionRejectedSchema>;

export const SETTING_GENERATION_MINOR = 2;

export const ATTACHMENT_TRANSFERS_MINOR = 3;

export const handshakeSchemas = {
  ConnectionChallenge: ConnectionChallengeSchema,
  ProtocolVersion: ProtocolVersionSchema,
  ProtocolFeatureSet: ProtocolFeatureSetSchema,
  ClientAuthentication: ClientAuthenticationSchema,
  SessionAuthorized: SessionAuthorizedSchema,
  SessionConfiguration: SessionConfigurationSchema,
  SessionRejected: SessionRejectedSchema,
} as const;

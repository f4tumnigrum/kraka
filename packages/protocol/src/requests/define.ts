import * as v from "valibot";
import { P256SignatureSchema, type PermissionItem } from "../access";
import { positiveCounter } from "../common-fields";
import {
  ConnectionChallengeSchema,
  ProtocolVersionSchema,
  RequestSignerSchema,
} from "../handshake";
import {
  CommandIdSchema,
  ConnectionChallengeIdSchema,
  ConnectionIdSchema,
  EnvironmentIdSchema,
} from "../ids";

export const MethodTargetSchema = v.picklist([
  "environment",
  "project",
  "thread",
  "authorizationTarget",
  "workspace",
  "subscription",
  "attachment",
]);

export type MethodTarget = v.InferOutput<typeof MethodTargetSchema>;

export type RequestMethodDefinition = {
  readonly method: string;
  readonly permission: PermissionItem;
  readonly additionalPermissions?: readonly PermissionItem[];
  readonly target: MethodTarget;
  readonly schema: v.GenericSchema;
};

/** The caller resolves the signed target first; a combined effect must have every listed right on it. */
export function hasMethodPermissions(
  method: RequestMethodDefinition,
  granted: ReadonlySet<PermissionItem>,
): boolean {
  return (
    granted.has(method.permission) &&
    (method.additionalPermissions ?? []).every((right) => granted.has(right))
  );
}

export function defineRequestMethod<
  const TMethod extends string,
  const TPermission extends PermissionItem,
  const TTarget extends MethodTarget,
  TPayload extends v.GenericSchema,
>(
  method: TMethod,
  permission: TPermission,
  target: TTarget,
  payload: TPayload,
  additionalPermissions: readonly PermissionItem[] = [],
) {
  const schema = v.pipe(
    v.strictObject({
      kind: v.literal("signedRequest"),
      protocolVersion: ProtocolVersionSchema,
      environmentId: EnvironmentIdSchema,
      connectionId: ConnectionIdSchema,
      challengeId: ConnectionChallengeIdSchema,
      challenge: ConnectionChallengeSchema,
      signer: RequestSignerSchema,
      sequence: positiveCounter,
      commandId: CommandIdSchema,
      method: v.literal(method),
      payload,
      signature: P256SignatureSchema,
    }),
    v.description(
      `Requires ${[permission, ...additionalPermissions].join(" and ")} on ${target}. Sign the UTF-8 JCS canonical JSON of every field except signature with ECDSA P-256 and SHA-256. Reconnect with a fresh challenge and sequence and retain the command ID.`,
    ),
  );
  return { method, permission, additionalPermissions, target, schema } as const;
}

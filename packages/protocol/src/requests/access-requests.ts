import * as v from "valibot";
import { ActivePrincipalSchema, PermissionGrantSchema } from "../access";
import { AccessChangeSchema, AccessPageRequestSchema } from "../access-management";
import { pageNext, unixMilliseconds } from "../common-fields";
import { RequestSignerSchema } from "../handshake";
import { AccessGrantIdSchema, ConnectionIdSchema, EnvironmentSessionIdSchema } from "../ids";
import { type RequestMethodDefinition, defineRequestMethod } from "./define";

export const accessMethods = {
  listGrants: defineRequestMethod(
    "access.listGrants",
    "access.give",
    "authorizationTarget",
    AccessPageRequestSchema,
  ),
  listAccessChanges: defineRequestMethod(
    "access.listChanges",
    "access.give",
    "authorizationTarget",
    AccessPageRequestSchema,
  ),
  grantAccess: defineRequestMethod(
    "access.grant",
    "access.give",
    "authorizationTarget",
    v.omit(PermissionGrantSchema, ["grantedBy", "id"]),
  ),
  revokeAccess: defineRequestMethod(
    "access.revoke",
    "access.give",
    "authorizationTarget",
    v.strictObject({ grantId: AccessGrantIdSchema }),
  ),
  listSessions: defineRequestMethod(
    "access.listSessions",
    "access.give",
    "environment",
    v.strictObject({}),
  ),
} as const satisfies Readonly<Record<string, RequestMethodDefinition>>;

export const accessRequestResults = [
  v.strictObject({
    kind: v.literal("grantsListed"),
    grants: v.array(PermissionGrantSchema),
    next: pageNext,
  }),
  v.strictObject({
    kind: v.literal("accessChangesListed"),
    changes: v.array(AccessChangeSchema),
    next: pageNext,
  }),
  v.strictObject({ kind: v.literal("accessChanged"), grantId: AccessGrantIdSchema }),
  v.strictObject({
    kind: v.literal("sessionsListed"),
    sessions: v.array(
      v.strictObject({
        sessionId: EnvironmentSessionIdSchema,
        connectionId: ConnectionIdSchema,
        principal: ActivePrincipalSchema,
        signer: RequestSignerSchema,
        authorizedAt: unixMilliseconds,
      }),
    ),
  }),
] as const;

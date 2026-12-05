import * as v from "valibot";
import {
  canonicalHttpOrigin,
  EnvironmentIdentitySchema,
  exactLinkedOrigin,
  migrateRouteCatalog,
  PairingInviteIdSchema,
  ProjectIdSchema,
  type EnvironmentId,
  type EnvironmentIdentity,
  type OriginParser,
  type PairingInviteId,
  type ProjectId,
  type RouteCatalog,
  type RouteCatalogRead,
  type RouteId,
  type SessionConfiguration,
} from "@kraka/protocol";
import { sameEnvironmentIdentity, type SessionSnapshot } from "./session";

export type InviteLink = {
  origin: string;
  identity: EnvironmentIdentity;
  projectId: ProjectId | null;
  inviteId: PairingInviteId;
};

const fieldOrder = ["environmentId", "publicKey", "keyVersion", "projectId", "inviteId"] as const;
type Field = (typeof fieldOrder)[number];

function fragmentOf(fields: Partial<Record<Field, string>>) {
  return fieldOrder
    .flatMap((key) => {
      const value = fields[key];
      return value === undefined ? [] : [`${key}=${encodeURIComponent(value)}`];
    })
    .join("&");
}

export function readInviteLink(link: string, parser: OriginParser): InviteLink | null {
  const at = link.indexOf("#");
  if (at < 0) return null;
  const origin = canonicalHttpOrigin(link.slice(0, at), parser);
  if (!origin) return null;
  const fragment = link.slice(at + 1);
  const fields: Partial<Record<Field, string>> = {};
  for (const part of fragment.split("&")) {
    const split = part.indexOf("=");
    const key = part.slice(0, split);
    if (split < 0 || !(fieldOrder as readonly string[]).includes(key) || key in fields) return null;
    try {
      fields[key as Field] = decodeURIComponent(part.slice(split + 1));
    } catch {
      return null;
    }
  }
  if (fragmentOf(fields) !== fragment || !/^[1-9]\d{0,8}$/.test(fields.keyVersion ?? ""))
    return null;
  const identity = v.safeParse(EnvironmentIdentitySchema, {
    id: fields.environmentId,
    publicKey: fields.publicKey,
    keyVersion: Number(fields.keyVersion),
  });
  const projectId = v.safeParse(v.nullable(ProjectIdSchema), fields.projectId ?? null);
  const inviteId = v.safeParse(PairingInviteIdSchema, fields.inviteId);
  return identity.success && projectId.success && inviteId.success
    ? { origin, identity: identity.output, projectId: projectId.output, inviteId: inviteId.output }
    : null;
}

export function linkedPageOrigin(pageOrigin: string, parser: OriginParser): string | null {
  return exactLinkedOrigin(canonicalHttpOrigin(pageOrigin, parser) ?? "", parser);
}

export function isLinkedInvite(pageOrigin: string, invite: InviteLink, parser: OriginParser) {
  const page = linkedPageOrigin(pageOrigin, parser);
  const target = exactLinkedOrigin(invite.origin, parser);
  return !!page && !!target && page !== target;
}

export type LinkedPinInput = {
  invite: InviteLink;
  verifiedIdentity: EnvironmentIdentity;
  routeId: RouteId;
  confirmed: true;
};

export function planLinkedPin(
  pageOrigin: string,
  catalog: RouteCatalog,
  input: LinkedPinInput,
  parser: OriginParser,
): { kind: "conflict" | "alreadyPinned" } | { kind: "commit"; catalog: RouteCatalog } {
  const endpoint = exactLinkedOrigin(input.invite.origin, parser);
  if (
    input.confirmed !== true ||
    !endpoint ||
    !isLinkedInvite(pageOrigin, input.invite, parser) ||
    !sameEnvironmentIdentity(input.invite.identity, input.verifiedIdentity)
  )
    return { kind: "conflict" };
  const environmentId = input.verifiedIdentity.id;
  const entry = catalog.environments.find((row) => row.environmentId === environmentId);
  if (
    entry?.pinnedIdentity &&
    !sameEnvironmentIdentity(entry.pinnedIdentity, input.verifiedIdentity)
  )
    return { kind: "conflict" };
  const holder = catalog.environments.find((row) =>
    row.routes.some((route) => route.id === input.routeId),
  );
  const held = holder?.routes.find((route) => route.id === input.routeId);
  if (held && (holder !== entry || held.endpoint !== endpoint)) return { kind: "conflict" };
  const existing = entry?.routes.find(
    (route) => canonicalHttpOrigin(route.endpoint, parser) === endpoint,
  );
  if (entry?.pinnedIdentity && existing) return { kind: "alreadyPinned" };
  const route = existing ?? {
    id: input.routeId,
    environmentId,
    kind: new parser(endpoint).hostname.endsWith(".ts.net")
      ? ("userMesh" as const)
      : ("lan" as const),
    endpoint,
    lastObservedSecureContext: true,
    status: { kind: "untested" as const },
  };
  const pinned = {
    environmentId,
    preferredRouteId: entry?.preferredRouteId ?? route.id,
    routes: existing ? (entry?.routes ?? []) : [...(entry?.routes ?? []), route],
    pinnedIdentity: input.verifiedIdentity,
  };
  const next = migrateRouteCatalog({
    ...catalog,
    environments: entry
      ? catalog.environments.map((row) => (row === entry ? pinned : row))
      : [...catalog.environments, pinned],
  });
  return next.kind === "ready" ? { kind: "commit", catalog: next.catalog } : { kind: "conflict" };
}

export type LinkedSelection =
  | { kind: "selected"; environmentId: EnvironmentId; routeId: RouteId; endpoint: string }
  | {
      kind: "unavailable";
      reason:
        | "insecureContext"
        | "invalidCatalog"
        | "unsupportedFormat"
        | "pairingRequired"
        | "identityConflict"
        | "noLinkedRoute";
    };

export function selectLinkedRoute(
  input: {
    pageOrigin: string;
    secureContext: boolean;
    subtleAvailable: boolean;
    expectedIdentity: EnvironmentIdentity;
    catalog: RouteCatalogRead;
  },
  parser: OriginParser,
): LinkedSelection {
  const page = linkedPageOrigin(input.pageOrigin, parser);
  if (!page || !input.secureContext || !input.subtleAvailable)
    return { kind: "unavailable", reason: "insecureContext" };
  if (input.catalog.kind !== "ready") return { kind: "unavailable", reason: input.catalog.kind };
  const entry = input.catalog.catalog.environments.find(
    (row) => row.environmentId === input.expectedIdentity.id,
  );
  if (!entry?.pinnedIdentity) return { kind: "unavailable", reason: "pairingRequired" };
  if (!sameEnvironmentIdentity(entry.pinnedIdentity, input.expectedIdentity))
    return { kind: "unavailable", reason: "identityConflict" };
  const rows = entry.routes.filter((route) => {
    const endpoint = exactLinkedOrigin(canonicalHttpOrigin(route.endpoint, parser) ?? "", parser);
    return endpoint !== null && endpoint !== page;
  });
  const route = rows.find((row) => row.id === entry.preferredRouteId) ?? rows[0];
  return route
    ? {
        kind: "selected",
        environmentId: entry.environmentId,
        routeId: route.id,
        endpoint: canonicalHttpOrigin(route.endpoint, parser) ?? route.endpoint,
      }
    : { kind: "unavailable", reason: "noLinkedRoute" };
}

export function machineLabelOf(
  configuration: Pick<SessionConfiguration, "machineLabel"> | null | undefined,
): string | null {
  return configuration?.machineLabel ?? null;
}

export function sessionMachineLabel(snapshot: SessionSnapshot): string | null {
  return snapshot.phase === "sendable" ? machineLabelOf(snapshot.configuration) : null;
}

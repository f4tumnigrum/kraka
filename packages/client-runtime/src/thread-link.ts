import {
  EnvironmentIdSchema,
  REQUEST_METHODS,
  ThreadIdSchema,
  hasMethodPermissions,
  type EnvironmentId,
  type PermissionItem,
  type RouteCatalogRead,
  type SyncCursor,
  type ThreadId,
} from "@kraka/protocol";
import * as v from "valibot";
import type { SessionSnapshot } from "./session";

function encodeSegment(value: string) {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

export type ThreadLinkTarget = { environmentId: EnvironmentId; threadId: ThreadId };

export function formatThreadLink({ environmentId, threadId }: ThreadLinkTarget) {
  return `kraka://thread/${encodeSegment(environmentId)}/${encodeSegment(threadId)}`;
}

function decodeTarget(environmentSegment: string | undefined, threadSegment: string | undefined) {
  if (!environmentSegment || !threadSegment) throw Error("Invalid thread link");
  try {
    return {
      environmentId: v.parse(EnvironmentIdSchema, decodeURIComponent(environmentSegment)),
      threadId: v.parse(ThreadIdSchema, decodeURIComponent(threadSegment)),
    };
  } catch {
    throw Error("Invalid thread link");
  }
}

export function parseThreadLink(raw: string): ThreadLinkTarget {
  const match = /^kraka:\/\/thread\/([^/?#]+)\/([^/?#]+)$/u.exec(raw);
  if (!match) throw Error("Invalid thread link");
  return decodeTarget(match[1], match[2]);
}

const companionOrigin =
  /^https:\/\/(?:[a-zA-Z0-9.-]+|\[[0-9a-fA-F:.]+\])(?::(?:[1-9]\d{0,3}|[1-5]\d{4}|6[0-4]\d{3}|65[0-4]\d{2}|655[0-2]\d|6553[0-5]))?$/;

export function formatThreadCompanionLink({
  origin,
  environmentId,
  threadId,
}: ThreadLinkTarget & {
  origin: string;
}) {
  const trusted = origin.endsWith("/") ? origin.slice(0, -1) : origin;
  if (!companionOrigin.test(trusted)) throw Error("Invalid thread link origin");
  return `${trusted}/#thread/${encodeSegment(environmentId)}/${encodeSegment(threadId)}`;
}

export function parseThreadFragment(fragment: string): ThreadLinkTarget {
  const match = /^#thread\/([^/?#]+)\/([^/?#]+)$/u.exec(fragment);
  if (!match) throw Error("Invalid thread link");
  return decodeTarget(match[1], match[2]);
}

export function parseThreadCompanionLink(raw: string): ThreadLinkTarget & { origin: string } {
  const split = raw.indexOf("/#");
  const origin = split < 0 ? "" : raw.slice(0, split);
  if (!companionOrigin.test(origin)) throw Error("Invalid thread link");
  return { origin, ...parseThreadFragment(raw.slice(split + 1)) };
}

export type ThreadLinkAuthorization = {
  receipt: "accepted" | { rejected: string } | null;
  permissions: readonly PermissionItem[];
  installed: SyncCursor | null;
  cached: SyncCursor | null;
};

export type ThreadLinkOutcome =
  | { kind: "malformed" }
  | ({ kind: "unknownEnvironment" } & ThreadLinkTarget)
  | ({ kind: "identityMismatch"; actualEnvironmentId: EnvironmentId | null } & ThreadLinkTarget)
  | ({ kind: "inaccessible"; reason: string } & ThreadLinkTarget)
  | ({ kind: "offline"; cached: SyncCursor | null } & ThreadLinkTarget)
  | ({ kind: "opened"; head: SyncCursor; canSend: boolean } & ThreadLinkTarget);

function linkTarget(target: string | ThreadLinkTarget): ThreadLinkTarget | null {
  if (typeof target !== "string") return target;
  try {
    return target.startsWith("#")
      ? parseThreadFragment(target)
      : target.startsWith("kraka:")
        ? parseThreadLink(target)
        : parseThreadCompanionLink(target);
  } catch {
    return null;
  }
}

export function resolveThreadLink(input: {
  target: string | ThreadLinkTarget;
  catalog: RouteCatalogRead;
  session: SessionSnapshot | null;
  authorization: ThreadLinkAuthorization | null;
}): ThreadLinkOutcome {
  const target = linkTarget(input.target);
  if (!target) return { kind: "malformed" };
  const { session, authorization } = input;
  const entry =
    input.catalog.kind === "ready"
      ? input.catalog.catalog.environments.find((row) => row.environmentId === target.environmentId)
      : undefined;
  if (!entry?.pinnedIdentity || entry.routes.length === 0)
    return { kind: "unknownEnvironment", ...target };
  const mismatch = (actualEnvironmentId: EnvironmentId | null): ThreadLinkOutcome => ({
    kind: "identityMismatch",
    actualEnvironmentId,
    ...target,
  });
  const offline: ThreadLinkOutcome = {
    kind: "offline",
    cached: authorization?.cached ?? null,
    ...target,
  };
  if (!session) return offline;
  if (session.phase === "failed") {
    const { failure } = session;
    if (failure.stage === "preDial") {
      if (failure.reason === "identityConflict") return mismatch(null);
      if (failure.reason === "pairingRequired") return { kind: "unknownEnvironment", ...target };
      return offline;
    }
    if (failure.stage === "route") {
      if (
        "reason" in failure &&
        typeof failure.reason === "object" &&
        failure.reason.kind === "wrongEnvironment"
      )
        return mismatch(failure.reason.actualEnvironmentId);
      const detail = failure.diagnostic?.detail;
      if (detail?.stage === "environmentIdentity") return mismatch(null);
    }
    return offline;
  }
  if (session.phase === "unpaired") return { kind: "unknownEnvironment", ...target };
  if (!("identity" in session)) return offline;
  if (session.identity.id !== target.environmentId) return mismatch(session.identity.id);
  if (session.phase !== "sendable" || !authorization) return offline;
  if (authorization.receipt && authorization.receipt !== "accepted")
    return { kind: "inaccessible", reason: authorization.receipt.rejected, ...target };
  const head = authorization.installed;
  if (
    authorization.receipt !== "accepted" ||
    !head ||
    head.environmentId !== target.environmentId ||
    head.scope.kind !== "thread" ||
    head.scope.threadId !== target.threadId
  )
    return offline;
  const granted = new Set(authorization.permissions);
  if (!granted.has(REQUEST_METHODS.openThreadSubscription.permission))
    return { kind: "inaccessible", reason: "forbidden", ...target };
  return {
    kind: "opened",
    head,
    canSend: hasMethodPermissions(REQUEST_METHODS.sendInput, granted),
    ...target,
  };
}
